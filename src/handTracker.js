/**
 * Local 100%-offline MediaPipe Hands tracker powered by /mediapipe/hands/.
 * Tuned specifically for fast arcade swipes:
 * - Uses 640x480 high-FPS webcam feed to minimize motion blur & inference latency
 * - Uses local full model (modelComplexity: 1) with tolerant thresholds for fast motion
 * - Tracks hands by spatial proximity (immune to Left/Right handedness flips)
 * - Short grace persistence (~140ms) bridges 1-3 motion-blurred frames seamlessly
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

export class HandTracker {
  constructor(videoEl) {
    this.video = videoEl;
    this.hands = null;
    this.stream = null;
    this.isReady = false;
    this.isSending = false;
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

    // 640x480 @ 30-60fps drastically cuts motion blur & doubles MediaPipe speed
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 60 },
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
        // modelComplexity 1 = hand_landmark_full.tflite (much stronger in fast motion & dim light)
        modelComplexity: 1,
        minDetectionConfidence: 0.35,
        minTrackingConfidence: 0.3,
      });

      hands.onResults((results) => {
        this.rawResults = results;
        this.resultsVersion += 1;
      });

      // Warm up & initialize local WASM + model right away (with safety timeout)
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

      // Run one initial frame so first detection has zero hitch
      if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
        await Promise.race([
          hands.send({ image: this.video }),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      }

      this.hands = hands;
    }

    this.isReady = true;
    onStatus?.("MediaPipe siap!");
  }

  /**
   * Triggers non-blocking MediaPipe inference on new video frames and returns
   * mirrored, proximity-matched, adaptively smoothed canvas-space hands.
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

    // Schedule inference without stalling the 60fps canvas loop
    if (!this.isSending && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      this.isSending = true;
      this.hands
        .send({ image: this.video })
        .catch(() => {})
        .finally(() => {
          this.isSending = false;
        });
    }

    // Only recompute tracking state when a new MediaPipe result arrives,
    // otherwise interpolate smoothly during grace frames.
    if (this.resultsVersion !== this.lastProcessedVersion && this.rawResults) {
      this.lastProcessedVersion = this.resultsVersion;
      this._processNewResults(canvasWidth, canvasHeight, nowMs);
    }

    const GRACE_MS = 140;
    const output = [];

    for (const [id, track] of this.trackedHands.entries()) {
      const age = nowMs - track.lastSeen;
      if (age > GRACE_MS) {
        this.trackedHands.delete(id);
        continue;
      }

      // Brief damped coasting if hand blurs for 1-3 frames mid-swipe
      let tipX = track.x;
      let tipY = track.y;
      if (age > 24 && age <= GRACE_MS) {
        const dtSec = Math.min(0.06, age / 1000);
        tipX = Math.max(0, Math.min(canvasWidth, track.x + track.vx * dtSec * 0.55));
        tipY = Math.max(0, Math.min(canvasHeight, track.y + track.vy * dtSec * 0.55));
      }

      output.push({
        id,
        tip: { x: tipX, y: tipY },
        landmarks: track.landmarks,
        isCoasting: age > 24,
      });
    }

    this.latestHands = output;
    return output;
  }

  _processNewResults(canvasWidth, canvasHeight, nowMs) {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    const videoAspect = vw / vh;
    const canvasAspect = canvasWidth / canvasHeight;

    let scaleX = 1;
    let scaleY = 1;
    let offsetX = 0;
    let offsetY = 0;

    if (canvasAspect > videoAspect) {
      const renderedHeight = canvasWidth / videoAspect;
      scaleX = canvasWidth;
      scaleY = renderedHeight;
      offsetY = (canvasHeight - renderedHeight) / 2;
    } else {
      const renderedWidth = canvasHeight * videoAspect;
      scaleX = renderedWidth;
      scaleY = canvasHeight;
      offsetX = (canvasWidth - renderedWidth) / 2;
    }

    const mapPoint = (lm) => ({
      x: offsetX + (1 - lm.x) * scaleX,
      y: offsetY + lm.y * scaleY,
    });

    const rawHands = this.rawResults.multiHandLandmarks || [];
    const detections = rawHands.map((lms) => {
      const mapped = lms.map(mapPoint);
      return {
        tip: mapped[8], // Index fingertip
        landmarks: mapped,
      };
    });

    // Proximity-based greedy matching so blade IDs never reset when Left/Right flips
    const unmatchedTrackIds = new Set(this.trackedHands.keys());
    const maxMatchDist = Math.max(canvasWidth, canvasHeight) * 0.35;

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
        const prev = this.trackedHands.get(bestId);
        const dtSec = Math.max(0.012, (nowMs - prev.lastSeen) / 1000);
        const dist = Math.hypot(det.tip.x - prev.x, det.tip.y - prev.y);
        // Adaptive smoothing: ultra-responsive on swipes, calm when still
        const alpha = Math.min(0.92, Math.max(0.38, dist / 52));
        const nx = prev.x + (det.tip.x - prev.x) * alpha;
        const ny = prev.y + (det.tip.y - prev.y) * alpha;
        const vx = Math.max(-2400, Math.min(2400, (nx - prev.x) / dtSec));
        const vy = Math.max(-2400, Math.min(2400, (ny - prev.y) / dtSec));

        this.trackedHands.set(bestId, {
          x: nx,
          y: ny,
          vx,
          vy,
          landmarks: det.landmarks,
          lastSeen: nowMs,
        });
      } else {
        const newId = `blade-${this.nextTrackId++}`;
        this.trackedHands.set(newId, {
          x: det.tip.x,
          y: det.tip.y,
          vx: 0,
          vy: 0,
          landmarks: det.landmarks,
          lastSeen: nowMs,
        });
      }
    }
  }

  stop() {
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
