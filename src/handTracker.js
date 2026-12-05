/**
 * Fingertip-Locked Hybrid MediaPipe Hands Tracker for rth. Fruits Ninja:
 * - Always anchors the blade strictly to the index fingertip (landmark 8).
 * - Runs MediaPipe lite model on a 480x360 offscreen canvas for crisp, fast
 *   finger detection even during rapid swings.
 * - Measures real inference latency and applies velocity lead compensation
 *   so the cursor stays ON the live fingertip instead of lagging over the palm.
 * - If extreme motion blur drops MediaPipe for 1-5 frames (~160ms), bridges
 *   using local hand-window motion + exact saved fingertip offset (tip - palm),
 *   NEVER jumping onto the forearm, wrist, or body.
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

const MP_W = 480;
const MP_H = 360;
const MOTION_W = 96;
const MOTION_H = 72;

export class HandTracker {
  constructor(videoEl) {
    this.video = videoEl;
    this.hands = null;
    this.stream = null;
    this.isReady = false;
    this.isSending = false;
    this.lastVideoTime = -1;
    this.lastMotionVideoTime = -1;

    this.sendStartMs = 0;
    this.avgLatencyMs = 24;

    this.rawResults = null;
    this.resultsVersion = 0;
    this.lastProcessedVersion = -1;

    this.trackedHands = new Map();
    this.nextTrackId = 1;
    this.latestHands = [];
    this.motionBoostActive = false;

    // 480x360 canvas balances crisp fingertip detail with high MediaPipe FPS
    this.mpCanvas = document.createElement("canvas");
    this.mpCanvas.width = MP_W;
    this.mpCanvas.height = MP_H;
    this.mpCtx = this.mpCanvas.getContext("2d", { willReadFrequently: false });

    // 96x72 grayscale buffer for focused local-window motion bridging (<0.3ms)
    this.motionCanvas = document.createElement("canvas");
    this.motionCanvas.width = MOTION_W;
    this.motionCanvas.height = MOTION_H;
    this.motionCtx = this.motionCanvas.getContext("2d", {
      willReadFrequently: true,
    });
    this.prevLuma = null;
    this.currLuma = null;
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
        modelComplexity: 0,
        minDetectionConfidence: 0.25,
        minTrackingConfidence: 0.2,
      });

      hands.onResults((results) => {
        if (this.sendStartMs > 0) {
          const sample = Math.max(8, Math.min(80, performance.now() - this.sendStartMs));
          this.avgLatencyMs = this.avgLatencyMs * 0.8 + sample * 0.2;
        }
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
        this.mpCtx.drawImage(this.video, 0, 0, MP_W, MP_H);
        await Promise.race([
          hands.send({ image: this.mpCanvas }),
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
      }

      this.hands = hands;
    }

    this.prevLuma = null;
    this.currLuma = null;
    this.isReady = true;
    onStatus?.("MediaPipe siap!");
  }

  _getCoordinateTransforms(canvasWidth, canvasHeight) {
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

    const normToCanvas = (nx, ny) => ({
      x: offsetX + (1 - nx) * scaleX,
      y: offsetY + ny * scaleY,
    });

    const canvasToNorm = (cx, cy) => ({
      nx: 1 - (cx - offsetX) / scaleX,
      ny: (cy - offsetY) / scaleY,
    });

    return { normToCanvas, canvasToNorm };
  }

  _updateLumaBuffer() {
    this.motionCtx.drawImage(this.video, 0, 0, MOTION_W, MOTION_H);
    const frame = this.motionCtx.getImageData(0, 0, MOTION_W, MOTION_H).data;
    const pixelCount = MOTION_W * MOTION_H;
    const nextLuma = new Uint8Array(pixelCount);

    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      nextLuma[i] = (frame[p] * 3 + frame[p + 1] * 4 + frame[p + 2]) >> 3;
    }

    this.prevLuma = this.currLuma;
    this.currLuma = nextLuma;
  }

  /**
   * Searches ONLY within a local window around a tracked hand's predicted
   * fingertip & palm to find the exact leading fingertip edge during 1-5
   * motion-blurred frames — completely ignoring the forearm, torso, and head.
   */
  _trackLocalFingertipMotion(track, predTipX, predTipY, canvasWidth, canvasHeight, transforms) {
    if (!this.prevLuma || !this.currLuma) return null;

    // Center search around predicted fingertip + half-way toward palm
    const searchCenterX = predTipX - track.tipOffsetX * 0.25;
    const searchCenterY = predTipY - track.tipOffsetY * 0.25;
    const { nx: cnx, ny: cny } = transforms.canvasToNorm(searchCenterX, searchCenterY);

    const centerCol = Math.round(cnx * MOTION_W);
    const centerRow = Math.round(cny * MOTION_H);

    // Search radius scales slightly with speed, capped tightly to the hand zone
    const speed = Math.hypot(track.vx, track.vy);
    const radiusCols = Math.min(22, Math.max(10, Math.round(10 + speed / 260)));
    const radiusRows = Math.min(18, Math.max(8, Math.round(8 + speed / 320)));

    const minCol = Math.max(0, centerCol - radiusCols);
    const maxCol = Math.min(MOTION_W - 1, centerCol + radiusCols);
    const minRow = Math.max(0, centerRow - radiusRows);
    const maxRow = Math.min(MOTION_H - 1, centerRow + radiusRows);

    const DIFF_THRESHOLD = 24;
    let sumX = 0;
    let sumY = 0;
    let totalWeight = 0;
    let activePixels = 0;

    // Direction unit vector pointing from palm toward index fingertip
    const offLen = Math.hypot(track.tipOffsetX, track.tipOffsetY) || 1;
    const dirX = track.tipOffsetX / offLen;
    const dirY = track.tipOffsetY / offLen;

    // Also track the furthest leading motion pixels along the fingertip direction
    let extremeScore = -Infinity;
    let extSumX = 0;
    let extSumY = 0;
    let extWeight = 0;
    const candidates = [];

    for (let r = minRow; r <= maxRow; r++) {
      const rowOffset = r * MOTION_W;
      for (let c = minCol; c <= maxCol; c++) {
        const idx = rowOffset + c;
        const diff = Math.abs(this.currLuma[idx] - this.prevLuma[idx]);
        if (diff > DIFF_THRESHOLD) {
          const w = diff - DIFF_THRESHOLD;
          const pt = transforms.normToCanvas((c + 0.5) / MOTION_W, (r + 0.5) / MOTION_H);
          activePixels++;
          totalWeight += w;
          sumX += pt.x * w;
          sumY += pt.y * w;

          // Score each moving pixel by how far it extends toward the fingertip direction
          const proj = (pt.x - predTipX) * dirX + (pt.y - predTipY) * dirY;
          if (proj > extremeScore) extremeScore = proj;
          candidates.push({ x: pt.x, y: pt.y, w, proj });
        }
      }
    }

    if (activePixels < 6 || totalWeight <= 0) return null;

    // Average the top band of pixels at the fingertip extremity (within 24px of tip edge)
    const tipBandCutoff = extremeScore - Math.max(18, track.handSize * 0.25);
    for (const p of candidates) {
      if (p.proj >= tipBandCutoff) {
        extSumX += p.x * p.w;
        extSumY += p.y * p.w;
        extWeight += p.w;
      }
    }

    // Method A: Palm centroid + saved fingertip offset
    const centroidX = sumX / totalWeight;
    const centroidY = sumY / totalWeight;
    const offsetEstX = centroidX + track.tipOffsetX * 0.72;
    const offsetEstY = centroidY + track.tipOffsetY * 0.72;

    // Method B: Leading extremity in exact fingertip direction
    const tipEdgeX = extWeight > 0 ? extSumX / extWeight : offsetEstX;
    const tipEdgeY = extWeight > 0 ? extSumY / extWeight : offsetEstY;

    // Blend leading-edge tip + offset estimate + velocity prediction
    const rawX = tipEdgeX * 0.55 + offsetEstX * 0.45;
    const rawY = tipEdgeY * 0.55 + offsetEstY * 0.45;

    // Guard against stray forearm/background jumps: stay within hand-sized radius of prediction
    const maxDev = Math.max(70, track.handSize * 0.85);
    const dx = rawX - predTipX;
    const dy = rawY - predTipY;
    const dev = Math.hypot(dx, dy);
    const clampedX = dev > maxDev ? predTipX + (dx / dev) * maxDev : rawX;
    const clampedY = dev > maxDev ? predTipY + (dy / dev) * maxDev : rawY;

    return {
      x: Math.max(0, Math.min(canvasWidth, clampedX)),
      y: Math.max(0, Math.min(canvasHeight, clampedY)),
    };
  }

  /**
   * Returns mirrored canvas-space hand data with the blade tip locked strictly
   * to the live index fingertip during both slow precision and rapid slashes.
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

    const transforms = this._getCoordinateTransforms(canvasWidth, canvasHeight);
    let hasFreshMotionFrame = false;

    if (this.video.currentTime !== this.lastMotionVideoTime) {
      this.lastMotionVideoTime = this.video.currentTime;
      this._updateLumaBuffer();
      hasFreshMotionFrame = true;
    }

    // Schedule non-blocking MediaPipe inference on 480x360 canvas
    if (!this.isSending && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      this.isSending = true;
      this.sendStartMs = performance.now();
      this.mpCtx.drawImage(this.video, 0, 0, MP_W, MP_H);
      this.hands
        .send({ image: this.mpCanvas })
        .catch(() => {})
        .finally(() => {
          this.isSending = false;
        });
    }

    if (this.resultsVersion !== this.lastProcessedVersion && this.rawResults) {
      this.lastProcessedVersion = this.resultsVersion;
      this._processMediaPipeResults(canvasWidth, canvasHeight, transforms.normToCanvas, nowMs);
    }

    // Bridge ONLY existing MediaPipe-verified hands when fast motion blurs 1-5 frames
    const GRACE_MS = 165;
    const MP_STALE_MS = 55;
    this.motionBoostActive = false;
    const output = [];

    for (const [id, track] of this.trackedHands.entries()) {
      const mpAge = nowMs - track.lastMediaPipeSeen;
      if (mpAge > GRACE_MS) {
        this.trackedHands.delete(id);
        continue;
      }

      let renderX = track.x;
      let renderY = track.y;
      let source = "mediapipe";

      if (mpAge <= MP_STALE_MS) {
        // ACTIVE MEDIAPIPE LOCK:
        // Compensate for real camera+WASM inference latency so the dot stays
        // right on the live fingertip instead of trailing behind over the palm!
        const speed = Math.hypot(track.vx, track.vy);
        const leadFactor = Math.min(1, Math.max(0, (speed - 140) / 420));
        const leadSec = Math.min(0.042, ((this.avgLatencyMs + mpAge * 0.5) / 1000) * 0.72) * leadFactor;
        renderX = Math.max(0, Math.min(canvasWidth, track.x + track.vx * leadSec));
        renderY = Math.max(0, Math.min(canvasHeight, track.y + track.vy * leadSec));
      } else {
        // BRIEF BLUR BRIDGE (55ms .. 165ms):
        // Keep the dot anchored strictly to the index fingertip using velocity
        // prediction + local hand-window fingertip tracking (never arm/body!).
        source = "fast_lock";
        this.motionBoostActive = true;

        const dtSinceUpdate = Math.min(0.05, Math.max(0.004, (nowMs - track.lastUpdateMs) / 1000));
        const damping = Math.pow(0.88, mpAge / 30);
        const predX = Math.max(0, Math.min(canvasWidth, track.x + track.vx * dtSinceUpdate * damping));
        const predY = Math.max(0, Math.min(canvasHeight, track.y + track.vy * dtSinceUpdate * damping));

        if (hasFreshMotionFrame) {
          const localTip = this._trackLocalFingertipMotion(
            track,
            predX,
            predY,
            canvasWidth,
            canvasHeight,
            transforms
          );
          if (localTip) {
            const nx = predX * 0.35 + localTip.x * 0.65;
            const ny = predY * 0.35 + localTip.y * 0.65;
            const vx = Math.max(-3400, Math.min(3400, (nx - track.x) / dtSinceUpdate));
            const vy = Math.max(-3400, Math.min(3400, (ny - track.y) / dtSinceUpdate));
            track.x = nx;
            track.y = ny;
            track.vx = track.vx * 0.45 + vx * 0.55;
            track.vy = track.vy * 0.45 + vy * 0.55;
            track.lastUpdateMs = nowMs;
            renderX = nx;
            renderY = ny;
          } else {
            track.x = predX;
            track.y = predY;
            track.lastUpdateMs = nowMs;
            renderX = predX;
            renderY = predY;
          }
        } else {
          renderX = predX;
          renderY = predY;
        }
      }

      // Shift landmarks slightly by latency lead delta so skeleton & dot stay 100% aligned
      let alignedLandmarks = null;
      if (track.landmarks && mpAge <= MP_STALE_MS) {
        const dx = renderX - track.rawTipX;
        const dy = renderY - track.rawTipY;
        alignedLandmarks = track.landmarks.map((pt) => ({
          x: pt.x + dx,
          y: pt.y + dy,
        }));
      }

      output.push({
        id,
        tip: { x: renderX, y: renderY },
        landmarks: alignedLandmarks,
        source,
      });
    }

    this.latestHands = output;
    return output;
  }

  _processMediaPipeResults(canvasWidth, canvasHeight, normToCanvas, nowMs) {
    const rawHands = this.rawResults.multiHandLandmarks || [];
    if (rawHands.length === 0) return;

    const detections = rawHands.map((lms) => {
      const mapped = lms.map((lm) => normToCanvas(lm.x, lm.y));
      const tip = mapped[8]; // Index fingertip
      // Palm center from wrist(0), index MCP(5), middle MCP(9), pinky MCP(17)
      const palmX = (mapped[0].x + mapped[5].x + mapped[9].x + mapped[17].x) * 0.25;
      const palmY = (mapped[0].y + mapped[5].y + mapped[9].y + mapped[17].y) * 0.25;
      const tipOffsetX = tip.x - palmX;
      const tipOffsetY = tip.y - palmY;
      const handSize = Math.max(45, Math.hypot(tipOffsetX, tipOffsetY) * 1.4);

      return {
        tip,
        landmarks: mapped,
        tipOffsetX,
        tipOffsetY,
        handSize,
      };
    });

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
        const dtSec = Math.max(0.012, (nowMs - prev.lastMediaPipeSeen) / 1000);
        const dist = Math.hypot(det.tip.x - prev.x, det.tip.y - prev.y);

        // One-Euro style responsiveness:
        // Slow (<12px): gentle smoothing to remove webcam jitter.
        // Fast (>32px): alpha = 1.0 (ZERO smoothing lag — locked dead-on to fingertip!)
        const alpha = dist > 32 ? 1.0 : Math.min(1.0, Math.max(0.4, dist / 32));
        const nx = prev.x + (det.tip.x - prev.x) * alpha;
        const ny = prev.y + (det.tip.y - prev.y) * alpha;

        const rawVx = Math.max(-3600, Math.min(3600, (det.tip.x - prev.rawTipX) / dtSec));
        const rawVy = Math.max(-3600, Math.min(3600, (det.tip.y - prev.rawTipY) / dtSec));
        // Smooth velocity estimate lightly for clean latency lead without overshoot
        const vx = prev.vx * 0.35 + rawVx * 0.65;
        const vy = prev.vy * 0.35 + rawVy * 0.65;

        this.trackedHands.set(bestId, {
          x: nx,
          y: ny,
          rawTipX: det.tip.x,
          rawTipY: det.tip.y,
          vx,
          vy,
          tipOffsetX: prev.tipOffsetX * 0.4 + det.tipOffsetX * 0.6,
          tipOffsetY: prev.tipOffsetY * 0.4 + det.tipOffsetY * 0.6,
          handSize: prev.handSize * 0.5 + det.handSize * 0.5,
          landmarks: det.landmarks,
          lastMediaPipeSeen: nowMs,
          lastUpdateMs: nowMs,
        });
      } else {
        const newId = `blade-${this.nextTrackId++}`;
        this.trackedHands.set(newId, {
          x: det.tip.x,
          y: det.tip.y,
          rawTipX: det.tip.x,
          rawTipY: det.tip.y,
          vx: 0,
          vy: 0,
          tipOffsetX: det.tipOffsetX,
          tipOffsetY: det.tipOffsetY,
          handSize: det.handSize,
          landmarks: det.landmarks,
          lastMediaPipeSeen: nowMs,
          lastUpdateMs: nowMs,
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
    this.prevLuma = null;
    this.currLuma = null;
    this.motionBoostActive = false;
    this.trackedHands.clear();
    this.latestHands = [];
  }
}
