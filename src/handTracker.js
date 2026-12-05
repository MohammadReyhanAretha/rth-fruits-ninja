/**
 * Ultra-fast direct-GPU MediaPipe Hands tracker tuned for rapid Fruit Ninja slashes:
 * 1) maxNumHands: 1 -> skips the heavy full-frame Palm Detector once locked,
 *    nearly DOUBLING tracking FPS so fast swings stay inside the ROI naturally.
 * 2) Direct <video> GPU upload + requestVideoFrameCallback pump -> minimum latency,
 *    zero canvas copies, zero getImageData() GPU stalls.
 * 3) Tolerant fast-motion thresholds (minTrackingConfidence: 0.12) to keep tracking
 *    through moderate motion blur.
 * 4) One-Euro Filter directly on landmark[8] (index fingertip): rock-solid at rest,
 *    zero lag at high speed.
 * 5) Pure Kinematic Fingertip Coasting: if an ultra-fast whip temporarily blurs
 *    MediaPipe for 1-6 frames, smoothly continues along the fingertip's real momentum
 *    arc with friction (up to 220ms) — never jumping to the arm/body and never
 *    drifting when moving slowly.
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

class OneEuroFilter {
  constructor(minCutoff = 2.6, beta = 0.055, dCutoff = 1.0) {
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

  reset(x, tMs) {
    this.xPrev = x;
    this.dxPrev = 0;
    this.tPrev = tMs;
  }

  filter(x, tMs) {
    if (this.xPrev === null || this.tPrev === null) {
      this.reset(x, tMs);
      return x;
    }

    const dt = Math.max(0.004, Math.min(0.1, (tMs - this.tPrev) / 1000));
    this.tPrev = tMs;

    const dx = (x - this.xPrev) / dt;
    const aD = this._alpha(this.dCutoff, dt);
    const dxHat = this.dxPrev + aD * (dx - this.dxPrev);
    this.dxPrev = dxHat;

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

    this.track = null;
    this.bladeCounter = 1;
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
        // 1 hand skips full-frame palm detection once locked => ~2x higher tracking FPS!
        maxNumHands: 1,
        modelComplexity: 0,
        minDetectionConfidence: 0.2,
        minTrackingConfidence: 0.12,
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
   * Returns exact mirrored canvas-space index fingertip coordinates (landmark 8),
   * with smooth kinematic momentum coasting during brief fast-swipe motion blur.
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

    // Fallback frame trigger when requestVideoFrameCallback is unavailable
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

    let freshDetection = false;
    if (this.resultsVersion !== this.lastProcessedVersion && this.rawResults) {
      this.lastProcessedVersion = this.resultsVersion;
      const normToCanvas = this._getNormToCanvas(canvasWidth, canvasHeight);
      freshDetection = this._processResults(normToCanvas, nowMs);
    }

    if (!this.track) {
      this.latestHands = [];
      return this.latestHands;
    }

    const t = this.track;
    const mpAge = nowMs - t.lastMediaPipeSeen;
    const speed = Math.hypot(t.vx, t.vy);

    // Hold briefly when calm (75ms), coast through whip-blur when moving fast (up to 220ms)
    const maxCoastMs = speed > 280 ? 220 : 75;
    if (mpAge > maxCoastMs) {
      this.track = null;
      this.latestHands = [];
      return this.latestHands;
    }

    let updated = freshDetection;

    // Pure kinematic momentum coasting ONLY when MediaPipe drops mid-fast-swipe
    if (!freshDetection && mpAge > 38 && speed > 280) {
      const dt = Math.min(0.035, Math.max(0.004, (nowMs - t.lastStepMs) / 1000));
      const friction = Math.exp(-5.2 * dt);
      t.vx *= friction;
      t.vy *= friction;
      const nextX = Math.max(0, Math.min(canvasWidth, t.x + t.vx * dt));
      const nextY = Math.max(0, Math.min(canvasHeight, t.y + t.vy * dt));

      const moved = Math.hypot(nextX - t.x, nextY - t.y);
      t.x = nextX;
      t.y = nextY;
      t.lastStepMs = nowMs;
      // Translate skeleton along with fingertip coasting so visual stays cohesive
      if (t.landmarks && moved > 0.5) {
        const dx = nextX - t.landmarks[8].x;
        const dy = nextY - t.landmarks[8].y;
        t.landmarks = t.landmarks.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      }
      if (moved >= 1.5) {
        updated = true;
      }
    }

    this.latestHands = [
      {
        id: t.id,
        tip: { x: t.x, y: t.y },
        landmarks: mpAge <= 90 ? t.landmarks : null,
        updated,
      },
    ];
    return this.latestHands;
  }

  _processResults(normToCanvas, nowMs) {
    const rawHands = this.rawResults.multiHandLandmarks || [];
    if (rawHands.length === 0) return false;

    const mapped = rawHands[0].map((lm) => normToCanvas(lm.x, lm.y));
    const tip = mapped[8]; // Exact index fingertip

    if (!this.track) {
      const filterX = new OneEuroFilter(2.6, 0.055, 1.0);
      const filterY = new OneEuroFilter(2.6, 0.055, 1.0);
      filterX.reset(tip.x, nowMs);
      filterY.reset(tip.y, nowMs);

      this.track = {
        id: `blade-${this.bladeCounter++}`,
        x: tip.x,
        y: tip.y,
        rawX: tip.x,
        rawY: tip.y,
        vx: 0,
        vy: 0,
        filterX,
        filterY,
        landmarks: mapped,
        lastMediaPipeSeen: nowMs,
        lastStepMs: nowMs,
      };
      return true;
    }

    const t = this.track;
    const dtSec = Math.max(0.01, (nowMs - t.lastMediaPipeSeen) / 1000);
    const rawVx = Math.max(-3400, Math.min(3400, (tip.x - t.rawX) / dtSec));
    const rawVy = Math.max(-3400, Math.min(3400, (tip.y - t.rawY) / dtSec));

    // If re-acquiring after brief blur coasting, reset filter cleanly to avoid rubber-banding
    if (nowMs - t.lastMediaPipeSeen > 55) {
      t.filterX.reset(tip.x, nowMs);
      t.filterY.reset(tip.y, nowMs);
      t.x = tip.x;
      t.y = tip.y;
    } else {
      t.x = t.filterX.filter(tip.x, nowMs);
      t.y = t.filterY.filter(tip.y, nowMs);
    }

    t.rawX = tip.x;
    t.rawY = tip.y;
    t.vx = t.vx * 0.3 + rawVx * 0.7;
    t.vy = t.vy * 0.3 + rawVy * 0.7;
    t.landmarks = mapped;
    t.lastMediaPipeSeen = nowMs;
    t.lastStepMs = nowMs;
    return true;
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
    this.track = null;
    this.latestHands = [];
  }
}
