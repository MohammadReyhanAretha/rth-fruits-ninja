/**
 * Visual juice effects: wall splatters, flying droplets, bomb sparks,
 * slash flashes, and floating combo/score callouts.
 */

export class ParticleSystem {
  constructor() {
    this.splatters = [];
    this.droplets = [];
    this.sparks = [];
    this.flashes = [];
    this.texts = [];
  }

  clear() {
    this.splatters.length = 0;
    this.droplets.length = 0;
    this.sparks.length = 0;
    this.flashes.length = 0;
    this.texts.length = 0;
  }

  spawnFruitJuice(x, y, color, cutAngle, isBonus = false) {
    // 1. Background wall splatter decal
    const blobs = [];
    const blobCount = isBonus ? 11 : 7;
    for (let i = 0; i < blobCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = Math.random() * 44;
      blobs.push({
        dx: Math.cos(a) * dist,
        dy: Math.sin(a) * dist,
        r: 7 + Math.random() * 20,
      });
    }
    this.splatters.push({
      x,
      y,
      color,
      blobs,
      alpha: 0.42,
      life: 5.5,
      maxLife: 5.5,
    });
    if (this.splatters.length > 26) {
      this.splatters.shift();
    }

    // 2. Burst droplets flying outward
    const dropCount = isBonus ? 28 : 18;
    for (let i = 0; i < dropCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 130 + Math.random() * 420;
      this.droplets.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 120,
        r: 3 + Math.random() * 6,
        color,
        life: 0.55 + Math.random() * 0.45,
        maxLife: 1.0,
      });
    }

    // 3. Bright katana slice flash line
    this.flashes.push({
      x,
      y,
      angle: cutAngle,
      length: isBonus ? 210 : 150,
      color: isBonus ? "#ffe66d" : "#ffffff",
      life: 0.22,
      maxLife: 0.22,
    });
  }

  spawnFuseSpark(x, y) {
    const a = Math.random() * Math.PI * 2;
    const speed = 50 + Math.random() * 110;
    this.sparks.push({
      x,
      y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed - 40,
      r: 2 + Math.random() * 2.5,
      color: Math.random() > 0.4 ? "#ffdd57" : "#ff6b2b",
      life: 0.2 + Math.random() * 0.2,
      maxLife: 0.4,
    });
  }

  spawnBombExplosion(x, y) {
    for (let i = 0; i < 65; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 160 + Math.random() * 720;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        r: 4 + Math.random() * 8,
        color: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#ffcf40" : "#ff3b1f",
        life: 0.65 + Math.random() * 0.45,
        maxLife: 1.1,
      });
    }
  }

  spawnText(x, y, text, { color = "#ffdf6b", size = 30, subtext = "" } = {}) {
    this.texts.push({
      x,
      y,
      text,
      subtext,
      color,
      size,
      vy: -70,
      life: 1.15,
      maxLife: 1.15,
    });
  }

  update(dt, gravity) {
    for (let i = this.splatters.length - 1; i >= 0; i--) {
      const s = this.splatters[i];
      s.life -= dt;
      if (s.life <= 0) this.splatters.splice(i, 1);
    }

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += gravity * 0.85 * dt;
      d.life -= dt;
      if (d.life <= 0) this.droplets.splice(i, 1);
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += gravity * 0.35 * dt;
      p.life -= dt;
      if (p.life <= 0) this.sparks.splice(i, 1);
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      if (f.life <= 0) this.flashes.splice(i, 1);
    }

    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.y += t.vy * dt;
      t.vy *= 0.96;
      t.life -= dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }
  }

  drawSplatters(ctx) {
    for (const s of this.splatters) {
      const fade = Math.min(1, s.life / 1.5);
      ctx.save();
      ctx.globalAlpha = s.alpha * fade;
      ctx.fillStyle = s.color;
      for (const b of s.blobs) {
        ctx.beginPath();
        ctx.arc(s.x + b.dx, s.y + b.dy, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawForeground(ctx) {
    // Droplets
    for (const d of this.droplets) {
      const ratio = Math.max(0, d.life / d.maxLife);
      ctx.save();
      ctx.globalAlpha = Math.min(1, ratio * 1.4);
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r * (0.4 + ratio * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Sparks
    for (const p of this.sparks) {
      const ratio = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = ratio;
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * ratio, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Slash flashes
    for (const f of this.flashes) {
      const ratio = Math.max(0, f.life / f.maxLife);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.globalAlpha = ratio;
      ctx.strokeStyle = f.color;
      ctx.shadowColor = "#fff6a8";
      ctx.shadowBlur = 18;
      ctx.lineWidth = 7 * ratio;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-f.length * 0.5, 0);
      ctx.lineTo(f.length * 0.5, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Floating score / combo text
    for (const t of this.texts) {
      const ratio = Math.max(0, t.life / t.maxLife);
      const pop = ratio > 0.82 ? 1 + (1 - ratio) * 2.2 : 1;
      ctx.save();
      ctx.globalAlpha = Math.min(1, ratio * 1.8);
      ctx.translate(t.x, t.y);
      ctx.scale(pop, pop);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 ${t.size}px "Shojumaru", "Plus Jakarta Sans", sans-serif`;
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(30, 12, 4, 0.9)";
      ctx.strokeText(t.text, 0, 0);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, 0, 0);

      if (t.subtext) {
        ctx.font = `800 ${Math.max(15, Math.round(t.size * 0.52))}px "Plus Jakarta Sans", sans-serif`;
        ctx.lineWidth = 4;
        ctx.strokeText(t.subtext, 0, t.size * 0.85);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(t.subtext, 0, t.size * 0.85);
      }
      ctx.restore();
    }
  }
}
