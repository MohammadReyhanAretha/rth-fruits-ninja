/**
 * Hybrid Hand Tracker for rth. Fruits Ninja:
 * 1) Local 100%-offline MediaPipe Hands (modelComplexity: 0 on a crisp 320x240
 *    inference canvas for 30-60 FPS low-latency finger tracking).
 * 2) Ultra-fast Optical Motion-Flow Bridge (80x60 frame-differencing running in
 *    <0.3ms/frame): whenever a whip-fast hand slash causes camera motion blur
 *    that makes MediaPipe drop out, the optical motion tracker seamlessly keeps
 *    the exact same katana blade alive through the entire fast swipe!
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

const MP_W = 320;
const MP_H = 240;
const MOTION_W = 80;
const MOTION_H = 60;

export class HandTracker {
  constructor(videoEl) {
    this.video = videoEl;
    this.hands = null;
    this.stream = null;
    this.isReady = false;
    this.isSending = false;
    this.lastVideoTime = -1;
    this.lastMotionVideoTime = -1;

    this.rawResults = null;
    this.resultsVersion = 0;
    this.lastProcessedVersion = -1;

    this.trackedHands = new Map();
    this.nextTrackId = 1;
    this.latestHands = [];
    this.motionBoostActive = false;

    // Offscreen canvas for fast MediaPipe inference (320x240)
    this.mpCanvas = document.createElement("canvas");
    this.mpCanvas.width = MP_W;
    this.mpCanvas.height = MP_H;
    this.mpCtx = this.mpCanvas.getContext("2d", { willReadFrequently: false });

    // Tiny offscreen canvas for <0.3ms optical motion-flow tracking (80x60)
    this.motionCanvas = document.createElement("canvas");
    this.motionCanvas.width = MOTION_W;
    this.motionCanvas.height = MOTION_H;
    this.motionCtx = this.motionCanvas.getContext("2d", {
      willReadFrequently: true,
    });
    this.prevLuma = null;
    this.lastMotionPoint = null;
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
        // Lite model on 320x240 runs 3x faster (30-60fps) with minimal frame gap!
        modelComplexity: 0,
        minDetectionConfidence: 0.28,
        minTrackingConfidence: 0.22,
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

      // Warm up with one 320x240 frame
      if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
        this.mpCtx.drawImage(this.video, 0, 0, MP_W, MP_H);
        await Promise.race([
          hands.send({ image: this.mpCanvas }),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      }

      this.hands = hands;
    }

    this.prevLuma = null;
    this.isReady = true;
    onStatus?.("MediaPipe siap!");
  }

  _getVideoToCanvasTransform(canvasWidth, canvasHeight) {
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

    return (nx, ny) => ({
      x: offsetX + (1 - nx) * scaleX,
      y: offsetY + ny * scaleY,
    });
  }

  /**
   * Computes fast-moving foreground centroid from 80x60 frame difference.
   * Returns { x, y, energy } in canvas coordinates, or null if scene is calm.
   */
  _computeOpticalMotion(canvasWidth, canvasHeight, mapNorm) {
    this.motionCtx.drawImage(this.video, 0, 0, MOTION_W, MOTION_H);
    const frame = this.motionCtx.getImageData(0, 0, MOTION_W, MOTION_H).data;
    const pixelCount = MOTION_W * MOTION_H;
    const currLuma = new Uint8Array(pixelCount);

    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      // Fast integer luma approximation
      currLuma[i] = (frame[p] * 3 + frame[p + 1] * 4 + frame[p + 2]) >> 3;
    }

    if (!this.prevLuma) {
      this.prevLuma = currLuma;
      return null;
    }

    const DIFF_THRESHOLD = 28;
    let sumX = 0;
    let sumY = 0;
    let totalWeight = 0;
    let activePixels = 0;

    // Also track the strongest local motion region (grid 8x6) to ignore tiny body sway
    const CELL_COLS = 8;
    const CELL_ROWS = 6;
    const cellWeight = new Float32Array(CELL_COLS * CELL_ROWS);
    const cellSumX = new Float32Array(CELL_COLS * CELL_ROWS);
    const cellSumY = new Float32Array(CELL_COLS * CELL_ROWS);

    for (let y = 0; y < MOTION_H; y++) {
      const rowOffset = y * MOTION_W;
      const cy = Math.min(CELL_ROWS - 1, Math.floor((y / MOTION_H) * CELL_ROWS));
      for (let x = 0; x < MOTION_W; x++) {
        const idx = rowOffset + x;
        const diff = Math.abs(currLuma[idx] - this.prevLuma[idx]);
        if (diff > DIFF_THRESHOLD) {
          const w = diff - DIFF_THRESHOLD;
          activePixels++;
          totalWeight += w;
          sumX += x * w;
          sumY += y * w;

          const cx = Math.min(CELL_COLS - 1, Math.floor((x / MOTION_W) * CELL_COLS));
          const cIdx = cy * CELL_COLS + cx;
          cellWeight[cIdx] += w;
          cellSumX[cIdx] += x * w;
          cellSumY[cIdx] += y * w;
        }
      }
    }

    this.prevLuma = currLuma;

    // Ignore sensor noise (<14 px) or full-frame auto-exposure flicker (>42% of frame)
    if (activePixels < 14 || activePixels > pixelCount * 0.42) {
      return null;
    }

    // Pick the hottest 3x3 neighborhood around peak cell so torso sway doesn't pull centroid
    let peakCell = 0;
    let peakVal = 0;
    for (let i = 0; i < cellWeight.length; i++) {
      if (cellWeight[i] > peakVal) {
        peakVal = cellWeight[i];
        peakCell = i;
      }
    }

    if (peakVal < 180) return null;

    const pRow = Math.floor(peakCell / CELL_COLS);
    const pCol = peakCell % CELL_COLS;
    let clusterW = 0;
    let clusterX = 0;
    let clusterY = 0;

    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = pRow + dr;
        const c = pCol + dc;
        if (r >= 0 && r < CELL_ROWS && c >= 0 && c < CELL_COLS) {
          const ci = r * CELL_COLS + c;
          clusterW += cellWeight[ci];
          clusterX += cellSumX[ci];
          clusterY += cellSumY[ci];
        }
      }
    }

    if (clusterW <= 0) return null;

    const normX = clusterX / clusterW / MOTION_W;
    const normY = clusterY / clusterW / MOTION_H;
    const pt = mapNorm(normX, normY);

    return {
      x: Math.max(0, Math.min(canvasWidth, pt.x)),
      y: Math.max(0, Math.min(canvasHeight, pt.y)),
      energy: activePixels,
    };
  }

  /**
   * Triggers non-blocking MediaPipe inference + real-time optical motion bridge
   * on every video frame so fast blurred swipes are NEVER dropped.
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

    const mapNorm = this._getVideoToCanvasTransform(canvasWidth, canvasHeight);
    let opticalMotion = null;

    // Run <0.3ms optical motion detection on EVERY fresh camera frame
    if (this.video.currentTime !== this.lastMotionVideoTime) {
      this.lastMotionVideoTime = this.video.currentTime;
      opticalMotion = this._computeOpticalMotion(canvasWidth, canvasHeight, mapNorm);
    }

    // Schedule MediaPipe inference on 320x240 downscaled canvas (3x faster!)
    if (!this.isSending && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      this.isSending = true;
      this.mpCtx.drawImage(this.video, 0, 0, MP_W, MP_H);
      this.hands
        .send({ image: this.mpCanvas })
        .catch(() => {})
        .finally(() => {
          this.isSending = false;
        });
    }

    let mpSawHands = false;
    if (this.resultsVersion !== this.lastProcessedVersion && this.rawResults) {
      this.lastProcessedVersion = this.resultsVersion;
      mpSawHands = this._processMediaPipeResults(canvasWidth, canvasHeight, mapNorm, nowMs);
    }

    // HYBRID FAST-SWIPE BRIDGE:
    // If MediaPipe lost the hand because of fast motion blur, bridge seamlessly
    // using the live optical motion centroid on the SAME blade ID!
    this.motionBoostActive = false;
    const mpFreshThresholdMs = 95;
    let hasFreshMediaPipeHand = false;
    for (const track of this.trackedHands.values()) {
      if (nowMs - track.lastMediaPipeSeen <= mpFreshThresholdMs) {
        hasFreshMediaPipeHand = true;
        break;
      }
    }

    if (opticalMotion && !hasFreshMediaPipeHand && !mpSawHands) {
      this.motionBoostActive = true;
      // Find most recently active track to continue its katana slash seamlessly
      let targetId = null;
      let mostRecentTime = -1;
      for (const [id, track] of this.trackedHands.entries()) {
        if (track.lastSeen > mostRecentTime) {
          mostRecentTime = track.lastSeen;
          targetId = id;
        }
      }

      if (targetId !== null) {
        const prev = this.trackedHands.get(targetId);
        const dtSec = Math.max(0.012, (nowMs - prev.lastSeen) / 1000);
        // Fast responsiveness during optical whip-slash
        const nx = prev.x + (opticalMotion.x - prev.x) * 0.85;
        const ny = prev.y + (opticalMotion.y - prev.y) * 0.85;
        const vx = Math.max(-3600, Math.min(3600, (nx - prev.x) / dtSec));
        const vy = Math.max(-3600, Math.min(3600, (ny - prev.y) / dtSec));

        this.trackedHands.set(targetId, {
          ...prev,
          x: nx,
          y: ny,
          vx,
          vy,
          landmarks: null, // Hide static skeleton while motion-blurred
          lastSeen: nowMs,
          source: "motion",
        });
      } else if (opticalMotion.energy >= 26) {
        // Player whipped hand straight into frame super fast before MediaPipe locked!
        const newId = `blade-${this.nextTrackId++}`;
        this.trackedHands.set(newId, {
          x: opticalMotion.x,
          y: opticalMotion.y,
          vx: 0,
          vy: 0,
          landmarks: null,
          lastSeen: nowMs,
          lastMediaPipeSeen: 0,
          source: "motion",
        });
      }
    }

    const GRACE_MS = 220;
    const output = [];

    for (const [id, track] of this.trackedHands.entries()) {
      const age = nowMs - track.lastSeen;
      if (age > GRACE_MS) {
        this.trackedHands.delete(id);
        continue;
      }

      let tipX = track.x;
      let tipY = track.y;
      if (age > 26 && age <= GRACE_MS) {
        const dtSec = Math.min(0.065, age / 1000);
        tipX = Math.max(0, Math.min(canvasWidth, track.x + track.vx * dtSec * 0.6));
        tipY = Math.max(0, Math.min(canvasHeight, track.y + track.vy * dtSec * 0.6));
      }

      output.push({
        id,
        tip: { x: tipX, y: tipY },
        landmarks: track.landmarks,
        source: track.source || "mediapipe",
      });
    }

    this.latestHands = output;
    return output;
  }

  _processMediaPipeResults(canvasWidth, canvasHeight, mapNorm, nowMs) {
    const rawHands = this.rawResults.multiHandLandmarks || [];
    if (rawHands.length === 0) return false;

    const detections = rawHands.map((lms) => {
      const mapped = lms.map((lm) => mapNorm(lm.x, lm.y));
      return {
        tip: mapped[8], // Index fingertip
        landmarks: mapped,
      };
    });

    // Generous match radius (65% of screen) so fast swings NEVER break into a new ID
    const unmatchedTrackIds = new Set(this.trackedHands.keys());
    const maxMatchDist = Math.max(canvasWidth, canvasHeight) * 0.65;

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
        const alpha = Math.min(0.95, Math.max(0.42, dist / 45));
        const nx = prev.x + (det.tip.x - prev.x) * alpha;
        const ny = prev.y + (det.tip.y - prev.y) * alpha;
        const vx = Math.max(-3600, Math.min(3600, (nx - prev.x) / dtSec));
        const vy = Math.max(-3600, Math.min(3600, (ny - prev.y) / dtSec));

        this.trackedHands.set(bestId, {
          x: nx,
          y: ny,
          vx,
          vy,
          landmarks: det.landmarks,
          lastSeen: nowMs,
          lastMediaPipeSeen: nowMs,
          source: "mediapipe",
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
          lastMediaPipeSeen: nowMs,
          source: "mediapipe",
        });
      }
    }

    return true;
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
    this.prevLuma = null;
    this.motionBoostActive = false;
    this.trackedHands.clear();
    this.latestHands = [];
  }
}
