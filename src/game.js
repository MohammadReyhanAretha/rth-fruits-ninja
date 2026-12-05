import { ThrowObject, SlicedHalf, pickRandomFruitType } from "./fruits.js";
import { ParticleSystem } from "./particles.js";

const BEST_SCORE_KEY = "ninja_fruits_classic_best_v1";

/**
 * Shortest distance squared from point (cx, cy) to segment (x1, y1)-(x2, y2).
 */
function distSqPointToSegment(cx, cy, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = cx - x1;
    const ey = cy - y1;
    return ex * ex + ey * ey;
  }
  let t = ((cx - x1) * dx + (cy - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const px = x1 + t * dx;
  const py = y1 + t * dy;
  const ex = cx - px;
  const ey = cy - py;
  return ex * ex + ey * ey;
}

export class NinjaFruitsGame {
  constructor({ canvas, video, sound, handTracker, callbacks }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.video = video;
    this.sound = sound;
    this.handTracker = handTracker;
    this.callbacks = callbacks;

    this.particles = new ParticleSystem();

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    // State: "menu" | "playing" | "paused" | "bomb_exploding" | "gameover"
    this.state = "menu";
    this.inputMode = "camera"; // "camera" | "mouse"
    this.bgMode = "camera"; // "camera" | "dim" | "dojo"

    // Gameplay metrics
    this.score = 0;
    this.bestScore = Number(localStorage.getItem(BEST_SCORE_KEY) || 0);
    this.lives = 3;
    this.maxLives = 3;
    this.wave = 1;
    this.elapsedTime = 0;
    this.slicedCount = 0;
    this.bestCombo = 0;

    // Entities
    this.objects = [];
    this.halves = [];
    this.spawnTimer = 0.7;

    // Blade trails keyed by bladeId ("mouse" or hand id)
    this.trails = new Map();
    this.lastHands = [];

    // Combo tracking per blade
    this.comboState = new Map();

    // Mouse / Multi-touch input state
    this.activePointers = new Set();

    // Screen FX
    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this.redFlashAlpha = 0;
    this.whiteFlashAlpha = 0;
    this.bombExplosionTimer = 0;
    this.bombExplosionOrigin = null;
    this.missIndicators = [];

    // Cached offscreen dojo wood pattern
    this.woodCanvas = null;

    // Loop bookkeeping
    this.rafId = null;
    this.lastFrameTime = performance.now();

    this.resize();
    this._bindEvents();
  }

  _bindEvents() {
    window.addEventListener("resize", () => this.resize());

    const getPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    this.canvas.addEventListener("pointerdown", (e) => {
      this.sound.init();
      this.activePointers.add(e.pointerId);
      const pos = getPos(e);
      if (this.inputMode === "mouse") {
        this._pushBladePoint(`ptr-${e.pointerId}`, pos.x, pos.y, performance.now());
      }
    });

    window.addEventListener("pointermove", (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      const pos = getPos(e);
      if (this.inputMode === "mouse") {
        this._pushBladePoint(`ptr-${e.pointerId}`, pos.x, pos.y, performance.now());
      }
    });

    const release = (e) => {
      this.activePointers.delete(e.pointerId);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._buildWoodBackdrop();
  }

  _buildWoodBackdrop() {
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.floor(this.width));
    off.height = Math.max(1, Math.floor(this.height));
    const octx = off.getContext("2d");

    // Warm dark cedar base
    const baseGrad = octx.createRadialGradient(
      off.width * 0.5,
      off.height * 0.42,
      off.width * 0.08,
      off.width * 0.5,
      off.height * 0.5,
      Math.max(off.width, off.height) * 0.78
    );
    baseGrad.addColorStop(0, "#5e3419");
    baseGrad.addColorStop(0.52, "#391e0e");
    baseGrad.addColorStop(1, "#180c05");
    octx.fillStyle = baseGrad;
    octx.fillRect(0, 0, off.width, off.height);

    // Horizontal dojo wood planks
    const plankCount = 8;
    const plankH = off.height / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const y = i * plankH;
      octx.fillStyle = i % 2 === 0 ? "rgba(255, 195, 130, 0.03)" : "rgba(0, 0, 0, 0.08)";
      octx.fillRect(0, y, off.width, plankH);

      // Subtle woodgrain lines
      octx.strokeStyle = "rgba(20, 8, 2, 0.25)";
      octx.lineWidth = 2;
      octx.beginPath();
      octx.moveTo(0, y);
      octx.lineTo(off.width, y);
      octx.stroke();

      octx.strokeStyle = "rgba(255, 215, 160, 0.045)";
      octx.lineWidth = 1;
      for (let g = 1; g <= 4; g++) {
        const gy = y + (plankH * g) / 5;
        octx.beginPath();
        octx.moveTo(0, gy);
        octx.bezierCurveTo(
          off.width * 0.33,
          gy + Math.sin(i + g) * 6,
          off.width * 0.66,
          gy - Math.cos(i + g) * 6,
          off.width,
          gy
        );
        octx.stroke();
      }
    }

    this.woodCanvas = off;
  }

  startLoop() {
    if (this.rafId) return;
    this.lastFrameTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      this.update(dt, now);
      this.render(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  startGame(inputMode = this.inputMode) {
    this.inputMode = inputMode;
    this.bgMode = inputMode === "camera" ? "camera" : "dojo";
    this.state = "playing";

    this.score = 0;
    this.lives = this.maxLives;
    this.wave = 1;
    this.elapsedTime = 0;
    this.slicedCount = 0;
    this.bestCombo = 0;

    this.objects.length = 0;
    this.halves.length = 0;
    this.trails.clear();
    this.comboState.clear();
    this.missIndicators.length = 0;
    this.particles.clear();

    this.spawnTimer = 0.75;
    this.shakeTime = 0;
    this.redFlashAlpha = 0;
    this.whiteFlashAlpha = 0;
    this.bombExplosionTimer = 0;

    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
    this.callbacks.onBgModeChange?.(this.bgMode);
  }

  pause() {
    if (this.state === "playing") {
      this.state = "paused";
      this.callbacks.onPauseChange?.(true);
    }
  }

  resume() {
    if (this.state === "paused") {
      this.state = "playing";
      this.lastFrameTime = performance.now();
      this.callbacks.onPauseChange?.(false);
    }
  }

  returnToMenu() {
    this.state = "menu";
    this.objects.length = 0;
    this.halves.length = 0;
    this.particles.clear();
    this.trails.clear();
  }

  cycleBgMode() {
    if (this.inputMode === "mouse") {
      this.bgMode = "dojo";
      return this.bgMode;
    }
    const order = ["camera", "dim", "dojo"];
    const next = order[(order.indexOf(this.bgMode) + 1) % order.length];
    this.bgMode = next;
    return this.bgMode;
  }

  getHudSnapshot() {
    return {
      score: this.score,
      bestScore: this.bestScore,
      lives: this.lives,
      maxLives: this.maxLives,
      wave: this.wave,
      slicedCount: this.slicedCount,
      bestCombo: this.bestCombo,
    };
  }

  _pushBladePoint(bladeId, x, y, nowMs) {
    let trail = this.trails.get(bladeId);
    if (!trail) {
      trail = [];
      this.trails.set(bladeId, trail);
    }

    const prev = trail.length > 0 ? trail[trail.length - 1] : null;
    let speed = 0;
    if (prev) {
      const dtSec = Math.max(0.004, (nowMs - prev.time) / 1000);
      const dist = Math.hypot(x - prev.x, y - prev.y);
      speed = dist / dtSec;

      if (speed > 1250 && this.state === "playing") {
        this.sound.playWhoosh(Math.min(1, (speed - 1100) / 1800));
      }

      const maxJump = Math.max(this.width, this.height) * 0.78;
      if (this.state === "playing" && dist < maxJump && (dist > 4 || speed > 180)) {
        this._checkSliceSegment(bladeId, prev.x, prev.y, x, y, nowMs);
      }
    }

    trail.push({ x, y, time: nowMs, speed });
    if (trail.length > 22) {
      trail.shift();
    }
  }

  _checkSliceSegment(bladeId, x1, y1, x2, y2, nowMs) {
    const cutAngle = Math.atan2(y2 - y1, x2 - x1);

    for (const obj of this.objects) {
      if (obj.sliced) continue;

      // Generous hit area for fruits, fair tighter area for bombs
      const hitRadius = obj.isBomb ? obj.radius * 0.82 : obj.radius * 1.2;
      const dSq = distSqPointToSegment(obj.x, obj.y, x1, y1, x2, y2);

      if (dSq <= hitRadius * hitRadius) {
        obj.sliced = true;

        if (obj.isBomb) {
          this._triggerBombExplosion(obj);
          return;
        }

        this._sliceFruit(obj, cutAngle, bladeId, nowMs);
      }
    }
  }

  _sliceFruit(obj, cutAngle, bladeId, nowMs) {
    const type = obj.type;
    this.slicedCount += 1;

    // Critical hit chance (6% on regular fruits)
    const isCritical = !type.isBonus && Math.random() < 0.06;
    const basePoints = type.points;
    const gained = isCritical ? basePoints + 10 : basePoints;

    this.score += gained;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
    }

    // Spawn 2 halves flying apart perpendicular to cut line
    const perpX = -Math.sin(cutAngle);
    const perpY = Math.cos(cutAngle);
    const sepSpeed = 140 + Math.random() * 65;

    for (const side of [-1, 1]) {
      this.halves.push(
        new SlicedHalf({
          x: obj.x + perpX * side * 8,
          y: obj.y + perpY * side * 8,
          vx: obj.vx + perpX * side * sepSpeed,
          vy: obj.vy + perpY * side * sepSpeed - 70,
          rotation: cutAngle,
          angularVelocity: side * (3.2 + Math.random() * 2.4),
          type,
          side,
          scale: obj.scale || 1,
        })
      );
    }

    // Visual & audio juice
    this.particles.spawnFruitJuice(obj.x, obj.y, type.juiceColor, cutAngle, Boolean(type.isBonus || isCritical));

    if (isCritical) {
      this.sound.playCritical();
      this._triggerShake(0.22, 10);
      this.particles.spawnText(obj.x, obj.y - 20, "KRITIKAL!", {
        color: "#67e8f9",
        size: 36,
        subtext: `+${gained} POIN`,
      });
    } else if (type.isBonus) {
      this.sound.playSlice(true);
      this.sound.playCombo(4);
      this._triggerShake(0.18, 8);
      this.particles.spawnText(obj.x, obj.y - 18, "BUAH NAGA!", {
        color: "#ffe66d",
        size: 32,
        subtext: "+5 BONUS",
      });
    } else {
      this.sound.playSlice(false);
    }

    // Track combo window (260ms)
    let combo = this.comboState.get(bladeId);
    if (!combo || nowMs - combo.lastTime > 260) {
      combo = { count: 1, lastTime: nowMs, x: obj.x, y: obj.y };
    } else {
      combo.count += 1;
      combo.lastTime = nowMs;
      combo.x = (combo.x + obj.x) * 0.5;
      combo.y = (combo.y + obj.y) * 0.5;
    }
    this.comboState.set(bladeId, combo);

    this.callbacks.onHudUpdate?.(this.getHudSnapshot(), true);
  }

  _flushCombos(nowMs) {
    for (const [bladeId, combo] of this.comboState.entries()) {
      if (nowMs - combo.lastTime > 260) {
        if (combo.count >= 3) {
          const bonus = combo.count;
          this.score += bonus;
          if (combo.count > this.bestCombo) {
            this.bestCombo = combo.count;
          }
          if (this.score > this.bestScore) {
            this.bestScore = this.score;
            localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
          }

          const cx = Math.max(130, Math.min(this.width - 130, combo.x));
          const cy = Math.max(120, Math.min(this.height - 120, combo.y));

          const label =
            combo.count >= 5
              ? `${combo.count}x NINJA BLITZ!`
              : `${combo.count} BUAH COMBO!`;

          this.particles.spawnText(cx, cy, label, {
            color: "#ffe14d",
            size: combo.count >= 5 ? 40 : 34,
            subtext: `BONUS +${bonus}`,
          });
          this.sound.playCombo(combo.count);
          this._triggerShake(0.24, 9);
          this.callbacks.onHudUpdate?.(this.getHudSnapshot(), true);
        }
        this.comboState.delete(bladeId);
      }
    }
  }

  _triggerBombExplosion(bomb) {
    this.state = "bomb_exploding";
    this.bombExplosionTimer = 0.85;
    this.bombExplosionOrigin = { x: bomb.x, y: bomb.y };
    this.whiteFlashAlpha = 1;
    this._triggerShake(0.75, 22);
    this.particles.spawnBombExplosion(bomb.x, bomb.y);
    this.sound.playBombExplode();
  }

  _triggerShake(duration, intensity) {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  _spawnWave() {
    // Progressive difficulty by elapsed time
    this.wave = 1 + Math.floor(this.elapsedTime / 14);
    const minCount = this.wave === 1 ? 1 : Math.min(3, 1 + Math.floor(this.wave / 3));
    const maxCount = Math.min(6, 2 + Math.floor(this.wave * 0.75));
    const count = minCount + Math.floor(Math.random() * (maxCount - minCount + 1));

    // Classic mode bomb chance scales gently from wave 2 onward
    const bombChance = this.wave < 2 ? 0 : Math.min(0.22, 0.08 + (this.wave - 2) * 0.025);
    let bombsInWave = 0;
    const maxBombsInWave = this.wave >= 5 ? 2 : 1;

    const gravity = this._getGravity();
    const minDim = Math.min(this.width, this.height);
    const fruitScale = Math.max(0.72, Math.min(1.08, minDim / 720));

    for (let i = 0; i < count; i++) {
      const isBomb =
        bombsInWave < maxBombsInWave &&
        !(i === 0 && count === 1) &&
        Math.random() < bombChance;
      if (isBomb) bombsInWave++;

      const margin = Math.max(58, this.width * 0.12);
      const startX = margin + Math.random() * (this.width - margin * 2);
      const startY = this.height + 55 + Math.random() * 50;

      // Target peak height between 15% and 40% from the top of the viewport
      const peakY = this.height * (0.14 + Math.random() * 0.26);
      const riseHeight = Math.max(220, startY - peakY);
      const vy = -Math.sqrt(2 * gravity * riseHeight);

      // Aim softly toward screen center so fruits stay sliceable
      const centerBias = (this.width * 0.5 - startX) * (0.35 + Math.random() * 0.45);
      const vx = centerBias + (Math.random() - 0.5) * Math.min(140, this.width * 0.2);

      this.objects.push(
        new ThrowObject({
          x: startX,
          y: startY,
          vx,
          vy,
          type: isBomb ? null : pickRandomFruitType(),
          isBomb,
          scale: fruitScale,
        })
      );

      this.sound.playToss(isBomb);
    }

    // Time until next volley
    const baseDelay = Math.max(1.15, 2.35 - this.wave * 0.11);
    this.spawnTimer = baseDelay + Math.random() * 0.55;
    this.callbacks.onHudUpdate?.(this.getHudSnapshot(), false);
  }

  _getGravity() {
    // Scales smoothly with viewport height for consistent hang time
    return Math.max(680, Math.min(1120, this.height * 1.12));
  }

  _finishGame(reason) {
    this.state = "gameover";
    this.sound.playGameOver();
    this.callbacks.onGameOver?.({
      reason,
      score: this.score,
      bestScore: this.bestScore,
      slicedCount: this.slicedCount,
      bestCombo: this.bestCombo,
      isNewRecord: this.score > 0 && this.score >= this.bestScore,
    });
  }

  update(dt, nowMs) {
    // Always run MediaPipe tracking when camera is active so hand preview feels alive
    if (this.inputMode === "camera" && this.handTracker.isReady) {
      const hands = this.handTracker.detect(this.width, this.height, nowMs);
      this.lastHands = hands;
      if (this.state === "playing") {
        for (const hand of hands) {
          this._pushBladePoint(hand.id, hand.tip.x, hand.tip.y, nowMs);
        }
      }
      this.callbacks.onTrackingUpdate?.(hands.length, this.handTracker.motionBoostActive);
    }

    // Expire old blade trail points
    for (const [id, trail] of this.trails.entries()) {
      while (trail.length > 0 && nowMs - trail[0].time > 165) {
        trail.shift();
      }
      if (trail.length === 0) {
        this.trails.delete(id);
      }
    }

    // Screen shake & flashes decay
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
    if (this.redFlashAlpha > 0) {
      this.redFlashAlpha = Math.max(0, this.redFlashAlpha - dt * 1.6);
    }
    if (this.whiteFlashAlpha > 0) {
      this.whiteFlashAlpha = Math.max(0, this.whiteFlashAlpha - dt * 1.35);
    }

    // Miss indicators fade
    for (let i = this.missIndicators.length - 1; i >= 0; i--) {
      this.missIndicators[i].life -= dt;
      if (this.missIndicators[i].life <= 0) {
        this.missIndicators.splice(i, 1);
      }
    }

    const gravity = this._getGravity();

    if (this.state === "bomb_exploding") {
      this.particles.update(dt, gravity);
      this.bombExplosionTimer -= dt;
      if (this.bombExplosionTimer <= 0) {
        this._finishGame("TERKENA BOM!");
      }
      return;
    }

    if (this.state !== "playing") {
      return;
    }

    this.elapsedTime += dt;
    this._flushCombos(nowMs);

    // Spawn waves
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this._spawnWave();
    }

    // Update thrown fruits & bombs
    for (let i = this.objects.length - 1; i >= 0; i--) {
      const obj = this.objects[i];
      obj.update(dt, gravity, this.height);

      // Emit live sparks from bomb fuses
      if (obj.isBomb && !obj.sliced && Math.random() < 0.55) {
        const fuse = obj.getFuseTipWorldPos();
        this.particles.spawnFuseSpark(fuse.x, fuse.y);
      }

      if (obj.sliced) {
        this.objects.splice(i, 1);
        continue;
      }

      // Check missed fruit falling off bottom
      if (obj.vy > 0 && obj.y > this.height + obj.radius + 36) {
        if (!obj.isBomb && obj.enteredScreen && !obj.missed) {
          obj.missed = true;
          this.lives = Math.max(0, this.lives - 1);
          this.redFlashAlpha = 0.45;
          this._triggerShake(0.22, 9);
          this.sound.playMiss();

          this.missIndicators.push({
            x: Math.max(50, Math.min(this.width - 50, obj.x)),
            life: 1.0,
            maxLife: 1.0,
          });

          this.callbacks.onHudUpdate?.(this.getHudSnapshot(), false);

          if (this.lives <= 0) {
            this.objects.splice(i, 1);
            this._finishGame("3 BUAH TERLEWAT!");
            return;
          }
        }
        this.objects.splice(i, 1);
      }
    }

    // Update sliced halves
    for (let i = this.halves.length - 1; i >= 0; i--) {
      const half = this.halves[i];
      half.update(dt, gravity);
      if (half.y > this.height + half.radius + 90) {
        this.halves.splice(i, 1);
      }
    }

    // Update particles
    this.particles.update(dt, gravity);
  }

  render(nowMs) {
    const ctx = this.ctx;
    ctx.save();

    // Apply screen shake offset
    if (this.shakeTime > 0) {
      const mag = this.shakeIntensity * (this.shakeTime / 0.35);
      const sx = (Math.random() - 0.5) * mag;
      const sy = (Math.random() - 0.5) * mag;
      ctx.translate(sx, sy);
    }

    // 1. Background (Dojo wood and/or mirrored webcam)
    this._drawBackground(ctx);

    // 2. Wall juice splatters behind fruits
    this.particles.drawSplatters(ctx);

    // 3. Sliced halves
    for (const half of this.halves) {
      half.draw(ctx);
    }

    // 4. Whole fruits & bombs
    for (const obj of this.objects) {
      obj.draw(ctx);
    }

    // 5. Foreground juice droplets, sparks, slash flashes, floating text
    this.particles.drawForeground(ctx);

    // 6. Subtle hand landmarks & fingertip aura (camera mode)
    if (this.inputMode === "camera" && this.lastHands.length > 0) {
      this._drawHandOverlay(ctx, nowMs);
    }

    // 7. Katana slash trails
    this._drawBladeTrails(ctx, nowMs);

    // 8. Missed fruit red X indicators at bottom edge
    this._drawMissIndicators(ctx);

    // 9. Bomb detonation starburst rays
    if (this.state === "bomb_exploding" && this.bombExplosionOrigin) {
      this._drawBombRays(ctx);
    }

    ctx.restore();

    // 10. Screen-space damage / explosion flashes
    if (this.redFlashAlpha > 0) {
      const grad = ctx.createRadialGradient(
        this.width * 0.5,
        this.height * 0.5,
        this.width * 0.25,
        this.width * 0.5,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.72
      );
      grad.addColorStop(0, "rgba(255, 0, 0, 0)");
      grad.addColorStop(1, `rgba(255, 24, 24, ${this.redFlashAlpha})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    if (this.whiteFlashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 245, 220, ${this.whiteFlashAlpha})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }

  _drawBackground(ctx) {
    // Always start with dojo wood canvas
    if (this.woodCanvas) {
      ctx.drawImage(this.woodCanvas, 0, 0, this.width, this.height);
    } else {
      ctx.fillStyle = "#261409";
      ctx.fillRect(0, 0, this.width, this.height);
    }

    const canDrawVideo =
      this.inputMode === "camera" &&
      this.bgMode !== "dojo" &&
      this.video.readyState >= 2 &&
      this.video.videoWidth > 0;

    if (canDrawVideo) {
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      const videoAspect = vw / vh;
      const canvasAspect = this.width / this.height;

      let dw = this.width;
      let dh = this.height;
      let dx = 0;
      let dy = 0;

      if (canvasAspect > videoAspect) {
        dh = this.width / videoAspect;
        dy = (this.height - dh) / 2;
      } else {
        dw = this.height * videoAspect;
        dx = (this.width - dw) / 2;
      }

      ctx.save();
      ctx.globalAlpha = this.bgMode === "dim" ? 0.38 : 0.88;
      // Mirror horizontally
      ctx.translate(this.width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(this.video, this.width - dx - dw, dy, dw, dh);
      ctx.restore();

      // Subtle warm cinematic dojo vignette so fruits always pop cleanly
      const vignette = ctx.createRadialGradient(
        this.width * 0.5,
        this.height * 0.5,
        Math.min(this.width, this.height) * 0.25,
        this.width * 0.5,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.72
      );
      vignette.addColorStop(0, "rgba(20, 10, 4, 0.06)");
      vignette.addColorStop(1, "rgba(18, 9, 4, 0.62)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }

  _drawHandOverlay(ctx, nowMs) {
    const pulse = 1 + Math.sin(nowMs * 0.012) * 0.14;

    for (const hand of this.lastHands) {
      const { tip, landmarks, source } = hand;
      const isFastLock = source === "fast_lock";

      ctx.save();

      if (landmarks) {
        // Subtle full-hand skeleton guide aligned with live fingertip
        ctx.strokeStyle = "rgba(255, 224, 130, 0.22)";
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        const chains = [
          [0, 1, 2, 3, 4],
          [0, 5, 6, 7, 8],
          [5, 9, 10, 11, 12],
          [9, 13, 14, 15, 16],
          [13, 17, 18, 19, 20],
          [0, 17],
        ];
        for (const chain of chains) {
          ctx.beginPath();
          ctx.moveTo(landmarks[chain[0]].x, landmarks[chain[0]].y);
          for (let i = 1; i < chain.length; i++) {
            ctx.lineTo(landmarks[chain[i]].x, landmarks[chain[i]].y);
          }
          ctx.stroke();
        }

        // Highlighted index finger line (5 -> 6 -> 7 -> 8)
        ctx.strokeStyle = "rgba(103, 232, 249, 0.62)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(landmarks[5].x, landmarks[5].y);
        ctx.lineTo(landmarks[6].x, landmarks[6].y);
        ctx.lineTo(landmarks[7].x, landmarks[7].y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
      }

      // Precision index-fingertip lock marker
      const orbRadius = (isFastLock ? 24 : 20) * pulse;
      const glow = ctx.createRadialGradient(tip.x, tip.y, 1.5, tip.x, tip.y, orbRadius);
      glow.addColorStop(0, "rgba(255, 255, 255, 0.98)");
      glow.addColorStop(
        0.38,
        isFastLock ? "rgba(255, 215, 70, 0.72)" : "rgba(103, 232, 249, 0.68)"
      );
      glow.addColorStop(1, "rgba(103, 232, 249, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, orbRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isFastLock ? "#ffe066" : "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 6.5 * pulse, 0, Math.PI * 2);
      ctx.stroke();

      // Exact center pin dot on the index fingertip
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawBladeTrails(ctx, nowMs) {
    for (const trail of this.trails.values()) {
      if (trail.length < 2) continue;

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (let i = 1; i < trail.length; i++) {
        const p0 = trail[i - 1];
        const p1 = trail[i];
        const progress = i / (trail.length - 1);
        const age = 1 - Math.min(1, (nowMs - p1.time) / 165);
        const alpha = progress * age;
        const speedBoost = Math.min(1.8, 0.7 + p1.speed / 1600);
        const width = Math.max(1.5, progress * 15 * speedBoost);

        // Outer neon cyan-gold blade aura
        ctx.strokeStyle = `rgba(56, 217, 255, ${alpha * 0.55})`;
        ctx.lineWidth = width * 1.9;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        // Inner razor-white steel core
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.95})`;
        ctx.lineWidth = width * 0.72;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  _drawMissIndicators(ctx) {
    for (const m of this.missIndicators) {
      const ratio = Math.max(0, m.life / m.maxLife);
      ctx.save();
      ctx.globalAlpha = ratio;
      ctx.translate(m.x, this.height - 46 - (1 - ratio) * 26);
      ctx.font = '900 36px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#3a0404";
      ctx.strokeText("✕", 0, 0);
      ctx.fillStyle = "#ff3b3b";
      ctx.fillText("✕", 0, 0);
      ctx.restore();
    }
  }

  _drawBombRays(ctx) {
    const { x, y } = this.bombExplosionOrigin;
    const progress = 1 - this.bombExplosionTimer / 0.85;
    const rayCount = 14;
    const maxLen = Math.max(this.width, this.height) * 1.3;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(progress * 0.4);
    for (let i = 0; i < rayCount; i++) {
      const a = (i / rayCount) * Math.PI * 2;
      ctx.fillStyle =
        i % 2 === 0
          ? `rgba(255, 240, 180, ${0.75 * (1 - progress * 0.5)})`
          : `rgba(255, 90, 20, ${0.55 * (1 - progress * 0.5)})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a - 0.08) * maxLen, Math.sin(a - 0.08) * maxLen);
      ctx.lineTo(Math.cos(a + 0.08) * maxLen, Math.sin(a + 0.08) * maxLen);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}
