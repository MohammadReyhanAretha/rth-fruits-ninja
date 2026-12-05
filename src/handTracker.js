/**
 * Ultra-low-latency direct-GPU MediaPipe Hands tracker for rth. Fruits Ninja.
 *
 * Key design choices for rock-solid, zero-lag index fingertip (landmark 8) tracking:
 * 1) Feeds <video> directly to MediaPipe WebGL — ZERO canvas copies and ZERO
 *    getImageData() GPU->CPU stalls.
 * 2) Uses requestVideoFrameCallback (when supported) to trigger inference the
 *    instant a new camera frame arrives, cutting pipeline delay in half.
 * 3) Uses lite model (modelComplexity: 0) on 640x480 @ 30-60fps for maximum
 *    tracking FPS so fast hand swings stay locked natively.
 * 4) Uses a One-Euro Filter directly on landmark[8] (index fingertip):
 *    rock-solid zero tremor when still, alpha -> 1.0 (zero lag) when moving fast.
 * 5) Never invents fake positions from arm/body motion — the cursor stays
 *    strictly on the real index fingertip at all speeds.
 */

let handsScriptPromise = null;

function loadLocalHandsScript() {
  if (typeof window.Hands === "function") {
    return Promise.resolve(window.Hands);
  }
  if (!handsScriptPromise) {
    handsScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/mediapipe/hands/hands.js";
      script.async = true;
      script.onload = () => {
        if (typeof window.Hands === "function") {
          resolve(window.Hands);
        } else {
          reject(new Error("Modul MediaPipe Hands gagal dimuat."));
        }
      };
      script.onerror = () =>
        reject(new Error("Gagal memuat /mediapipe/hands/hands.js."));
      document.head.appendChild(script);
    });
  }
  return handsScriptPromise;
}

/**
 * Classic 1€ (One-Euro) adaptive low-pass filter:
 * Eliminates jitter at rest while introducing near-zero lag during fast motion.
 */
class OneEuroFilter {
  constructor(minCutoff = 2.4, beta = 0.045, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  _alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(x, tMs) {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tMs;
      return x;
    }

    const dt = Math.max(0.004, Math.min(0.1, (tMs - this.tPrev) / 1000));
    this.tPrev = tMs;

    const dx = (x - this.xPrev) / dt;
    const aD = this._alpha(this.dCutoff, dt);
    const dxHat = this.dxPrev + aD * (dx - this.dxPrev);
    this.dxPrev = dxHat;

    // Higher speed => much higher cutoff => alpha approaches 1.0 (zero lag!)
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const aX = this._alpha(cutoff, dt);
    const xHat = this.xPrev + aX * (x - this.xPrev);
    this.xPrev = xHat;
    return xHat;
  }
}

export class HandTracker {
  constructor(videoEl) {
    this.video = videoEl;
    this.hands = null;
    this.stream = null;
    this.isReady = false;
    this.isSending = false;
    this.pumpActive = false;
    this.lastVideoTime = -1;

    this.rawResults = null;
    this.resultsVersion = 0;
    this.lastProcessedVersion = -1;

    this.trackedHands = new Map();
    this.nextTrackId = 1;
    this.latestHands = [];
  }

  async init(onStatus) {
    if (this.isReady && this.stream) return;

    onStatus?.("Meminta akses kamera...");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        "Browser tidak mendukung kamera (getUserMedia). Coba Mode Mouse."
      );
    }

    // Native 640x480 @ high FPS: crisp video, minimal motion blur, fastest GPU upload
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60, min: 24 },
        facingMode: "user",
      },
      audio: false,
    });

    this.video.srcObject = this.stream;
    await new Promise((resolve) => {
      if (this.video.readyState >= 2) {
        resolve();
      } else {
        this.video.onloadedmetadata = () => resolve();
      }
    });
    await this.video.play();

    if (!this.hands) {
      onStatus?.("Memuat model MediaPipe lokal...");
      const HandsCtor = await loadLocalHandsScript();

      const hands = new HandsCtor({
        locateFile: (file) => `/mediapipe/hands/${file}`,
      });

      hands.setOptions({
        maxNumHands: 2,
        // Lite model runs ~2.5-3x faster than full model => tracks fast swipes natively
        modelComplexity: 0,
        minDetectionConfidence: 0.3,
        minTrackingConfidence: 0.25,
      });

      hands.onResults((results) => {
        this.rawResults = results;
        this.resultsVersion += 1;
      });

      onStatus?.("Menginisialisasi deteksi tangan...");
      await Promise.race([
        hands.initialize(),
        new Promise((_, reject) =>
          setTimeout(
            () =>
              reject(
                new Error(
                  "Inisialisasi MediaPipe melebihi batas waktu. Coba refresh halaman."
                )
              ),
            12000
          )
        ),
      ]);

      // Warm up directly on the live <video> element (zero canvas copy)
      if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
        await Promise.race([
          hands.send({ image: this.video }),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      }

      this.hands = hands;
    }

    this.isReady = true;
    this._startCameraPump();
    onStatus?.("MediaPipe siap!");
  }

  /**
   * Dedicated camera-frame pump: dispatches each freshly decoded video frame
   * straight to MediaPipe on GPU the instant it arrives.
   */
  _startCameraPump() {
    if (this.pumpActive) return;
    this.pumpActive = true;

    const sendFrame = () => {
      if (!this.pumpActive || !this.isReady || !this.hands) return;
      if (
        !this.isSending &&
        this.video.readyState >= 2 &&
        this.video.videoWidth > 0 &&
        this.video.currentTime !== this.lastVideoTime
      ) {
        this.lastVideoTime = this.video.currentTime;
        this.isSending = true;
        this.hands
          .send({ image: this.video })
          .catch(() => {})
          .finally(() => {
            this.isSending = false;
          });
      }
    };

    if (typeof this.video.requestVideoFrameCallback === "function") {
      const onVideoFrame = () => {
        if (!this.pumpActive) return;
        sendFrame();
        this.video.requestVideoFrameCallback(onVideoFrame);
      };
      this.video.requestVideoFrameCallback(onVideoFrame);
    }
  }

  _getNormToCanvas(canvasWidth, canvasHeight) {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const videoAspect = vw / vh;
    const canvasAspect = canvasWidth / canvasHeight;

    let scaleX = canvasWidth;
    let scaleY = canvasHeight;
    let offsetX = 0;
    let offsetY = 0;

    if (canvasAspect > videoAspect) {
      scaleY = canvasWidth / videoAspect;
      offsetY = (canvasHeight - scaleY) / 2;
    } else {
      scaleX = canvasHeight * videoAspect;
      offsetX = (canvasWidth - scaleX) / 2;
    }

    return (nx, ny) => ({
      x: offsetX + (1 - nx) * scaleX,
      y: offsetY + ny * scaleY,
    });
  }

  /**
   * Returns exact mirrored canvas-space index fingertip coordinates (landmark 8).
   */
  detect(canvasWidth, canvasHeight, nowMs = performance.now()) {
    if (
      !this.isReady ||
      !this.hands ||
      this.video.readyState < 2 ||
      this.video.videoWidth === 0
    ) {
      return this.latestHands;
    }

    // Fallback frame trigger for browsers without requestVideoFrameCallback
    if (
      typeof this.video.requestVideoFrameCallback !== "function" &&
      !this.isSending &&
      this.video.currentTime !== this.lastVideoTime
    ) {
      this.lastVideoTime = this.video.currentTime;
      this.isSending = true;
      this.hands
        .send({ image: this.video })
        .catch(() => {})
        .finally(() => {
          this.isSending = false;
        });
    }

    if (this.resultsVersion !== this.lastProcessedVersion && this.rawResults) {
      this.lastProcessedVersion = this.resultsVersion;
      const normToCanvas = this._getNormToCanvas(canvasWidth, canvasHeight);
      this._processResults(canvasWidth, canvasHeight, normToCanvas, nowMs);
    }

    // Keep track alive very briefly (85ms ~ 2 frames) so single-frame blur doesn't
    // break the blade ID, without ever drifting away from the real fingertip.
    const HOLD_MS = 85;
    const output = [];

    for (const [id, track] of this.trackedHands.entries()) {
      const age = nowMs - track.lastSeen;
      if (age > HOLD_MS) {
        this.trackedHands.delete(id);
        continue;
      }

      output.push({
        id,
        tip: { x: track.x, y: track.y },
        landmarks: track.landmarks,
        updated: track.updatedThisFrame,
      });
      track.updatedThisFrame = false;
    }

    this.latestHands = output;
    return output;
  }

  _processResults(canvasWidth, canvasHeight, normToCanvas, nowMs) {
    const rawHands = this.rawResults.multiHandLandmarks || [];
    if (rawHands.length === 0) return;

    const detections = rawHands.map((lms) => {
      const mapped = lms.map((lm) => normToCanvas(lm.x, lm.y));
      return {
        tip: mapped[8], // Exact index fingertip
        landmarks: mapped,
      };
    });

    // Match by nearest spatial proximity (generous radius so fast swipes keep same ID)
    const unmatchedTrackIds = new Set(this.trackedHands.keys());
    const maxMatchDist = Math.max(canvasWidth, canvasHeight) * 0.72;

    for (const det of detections) {
      let bestId = null;
      let bestDist = maxMatchDist;

      for (const id of unmatchedTrackIds) {
        const t = this.trackedHands.get(id);
        const d = Math.hypot(det.tip.x - t.x, det.tip.y - t.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = id;
        }
      }

      if (bestId !== null) {
        unmatchedTrackIds.delete(bestId);
        const track = this.trackedHands.get(bestId);
        const fx = track.filterX.filter(det.tip.x, nowMs);
        const fy = track.filterY.filter(det.tip.y, nowMs);

        track.x = fx;
        track.y = fy;
        track.landmarks = det.landmarks;
        track.lastSeen = nowMs;
        track.updatedThisFrame = true;
      } else {
        const newId = `blade-${this.nextTrackId++}`;
        const filterX = new OneEuroFilter(2.4, 0.045, 1.0);
        const filterY = new OneEuroFilter(2.4, 0.045, 1.0);
        const fx = filterX.filter(det.tip.x, nowMs);
        const fy = filterY.filter(det.tip.y, nowMs);

        this.trackedHands.set(newId, {
          x: fx,
          y: fy,
          filterX,
          filterY,
          landmarks: det.landmarks,
          lastSeen: nowMs,
          updatedThisFrame: true,
        });
      }
    }
  }

  stop() {
    this.pumpActive = false;
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.isReady = false;
    this.isSending = false;
    this.rawResults = null;
    this.trackedHands.clear();
    this.latestHands = [];
  }
}
