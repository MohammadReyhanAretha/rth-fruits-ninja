/**
 * Fruit & Bomb entity definitions and high-craft procedural Canvas 2D renderers.
 * Each fruit renders whole or as accurately angled sliced halves with rich inner detail.
 */

export const FRUIT_TYPES = [
  {
    id: "watermelon",
    name: "Semangka",
    radius: 52,
    outerColor: "#1f7a38",
    stripeColor: "#0e441d",
    rindColor: "#e6f5d0",
    innerColor: "#ff3352",
    juiceColor: "#ff3352",
    points: 1,
    weight: 20,
  },
  {
    id: "orange",
    name: "Jeruk",
    radius: 40,
    outerColor: "#ff8c1a",
    rindColor: "#ffe0a3",
    innerColor: "#ffa726",
    juiceColor: "#ff9800",
    points: 1,
    weight: 22,
  },
  {
    id: "apple",
    name: "Apel",
    radius: 38,
    outerColor: "#e02424",
    rindColor: "#c81e1e",
    innerColor: "#fff4d6",
    juiceColor: "#ff5c5c",
    points: 1,
    weight: 22,
  },
  {
    id: "kiwi",
    name: "Kiwi",
    radius: 35,
    outerColor: "#8b5a2b",
    rindColor: "#6d441f",
    innerColor: "#76d136",
    juiceColor: "#8be83c",
    points: 1,
    weight: 18,
  },
  {
    id: "pineapple",
    name: "Nanas",
    radius: 46,
    outerColor: "#e3a008",
    rindColor: "#b47306",
    innerColor: "#ffe45e",
    juiceColor: "#ffd60a",
    points: 1,
    weight: 14,
  },
  {
    id: "strawberry",
    name: "Stroberi",
    radius: 33,
    outerColor: "#e6193c",
    rindColor: "#b80f2c",
    innerColor: "#ff758f",
    juiceColor: "#ff294d",
    points: 1,
    weight: 18,
  },
  {
    id: "dragonfruit",
    name: "Buah Naga Emas",
    radius: 44,
    outerColor: "#ff1f8f",
    rindColor: "#ffd633",
    innerColor: "#fff8fc",
    juiceColor: "#ff4db2",
    points: 5,
    isBonus: true,
    weight: 5,
  },
];

const TOTAL_WEIGHT = FRUIT_TYPES.reduce((sum, f) => sum + f.weight, 0);

export function pickRandomFruitType() {
  let r = Math.random() * TOTAL_WEIGHT;
  for (const fruit of FRUIT_TYPES) {
    r -= fruit.weight;
    if (r <= 0) return fruit;
  }
  return FRUIT_TYPES[0];
}

export class ThrowObject {
  constructor({ x, y, vx, vy, type, isBomb = false, scale = 1 }) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.isBomb = isBomb;
    this.type = isBomb ? null : type;
    this.scale = scale;
    this.radius = (isBomb ? 42 : type.radius) * scale;
    this.rotation = Math.random() * Math.PI * 2;
    this.angularVelocity = (Math.random() - 0.5) * 4.2;
    this.sliced = false;
    this.missed = false;
    this.enteredScreen = false;
    this.fusePhase = Math.random() * Math.PI * 2;
  }

  update(dt, gravity, canvasHeight) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.vy += gravity * dt;
    this.rotation += this.angularVelocity * dt;
    this.fusePhase += dt * 14;

    if (this.y < canvasHeight - this.radius * 0.4) {
      this.enteredScreen = true;
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);

    if (this.isBomb) {
      drawBomb(ctx, this.radius, this.fusePhase);
    } else {
      drawWholeFruit(ctx, this.type, this.radius);
    }

    ctx.restore();
  }

  getFuseTipWorldPos() {
    // Fuse sits at local (r * 0.55, -r * 1.15)
    const lx = this.radius * 0.55;
    const ly = -this.radius * 1.15;
    const cos = Math.cos(this.rotation);
    const sin = Math.sin(this.rotation);
    return {
      x: this.x + lx * cos - ly * sin,
      y: this.y + lx * sin + ly * cos,
    };
  }
}

export class SlicedHalf {
  constructor({ x, y, vx, vy, rotation, angularVelocity, type, side, scale = 1 }) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.rotation = rotation;
    this.angularVelocity = angularVelocity;
    this.type = type;
    this.radius = type.radius * scale;
    this.side = side; // -1 (top half) or +1 (bottom half)
    this.alpha = 1;
  }

  update(dt, gravity) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.vy += gravity * dt;
    this.rotation += this.angularVelocity * dt;
  }

  draw(ctx) {
    ctx.save();
    ctx.globalAlpha = this.alpha;
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);

    // Clip to upper or lower semicircle along the cut line
    ctx.beginPath();
    if (this.side < 0) {
      ctx.rect(-this.radius * 1.6, -this.radius * 1.6, this.radius * 3.2, this.radius * 1.6);
    } else {
      ctx.rect(-this.radius * 1.6, 0, this.radius * 3.2, this.radius * 1.6);
    }
    ctx.clip();

    drawSlicedFruitInterior(ctx, this.type, this.radius);

    // Crisp glistening cut edge
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-this.radius * 0.96, 0);
    ctx.lineTo(this.radius * 0.96, 0);
    ctx.stroke();

    ctx.restore();
  }
}

function drawWholeFruit(ctx, type, r) {
  // Subtle drop shadow for crisp depth over webcam
  ctx.save();
  ctx.shadowColor = type.isBonus
    ? "rgba(255, 214, 51, 0.75)"
    : "rgba(0, 0, 0, 0.45)";
  ctx.shadowBlur = type.isBonus ? 24 : 14;
  ctx.shadowOffsetY = type.isBonus ? 0 : 6;

  switch (type.id) {
    case "watermelon":
      drawWatermelonWhole(ctx, r);
      break;
    case "orange":
      drawOrangeWhole(ctx, r);
      break;
    case "apple":
      drawAppleWhole(ctx, r);
      break;
    case "kiwi":
      drawKiwiWhole(ctx, r);
      break;
    case "pineapple":
      drawPineappleWhole(ctx, r);
      break;
    case "strawberry":
      drawStrawberryWhole(ctx, r);
      break;
    case "dragonfruit":
      drawDragonfruitWhole(ctx, r);
      break;
    default:
      drawOrangeWhole(ctx, r);
  }
  ctx.restore();
}

function drawWatermelonWhole(ctx, r) {
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, "#3db85c");
  grad.addColorStop(0.65, "#1f7a38");
  grad.addColorStop(1, "#0d3d1a");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Dark stripes clipped to circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "#0b3617";
  ctx.lineWidth = r * 0.15;
  ctx.lineCap = "round";
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(i * r * 0.36, -r * 1.1);
    ctx.quadraticCurveTo(i * r * 0.52, 0, i * r * 0.36, r * 1.1);
    ctx.stroke();
  }
  ctx.restore();

  drawSpecularHighlight(ctx, r);
}

function drawOrangeWhole(ctx, r) {
  const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.32, r * 0.08, 0, 0, r);
  grad.addColorStop(0, "#ffc247");
  grad.addColorStop(0.55, "#ff8c1a");
  grad.addColorStop(1, "#c75100");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle citrus dimples
  ctx.fillStyle = "rgba(160, 60, 0, 0.2)";
  for (let i = 0; i < 12; i++) {
    const a = i * 1.9;
    const d = (i % 3) * r * 0.24 + r * 0.18;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Little green stem button & leaf
  ctx.fillStyle = "#2d8a3e";
  ctx.beginPath();
  ctx.ellipse(r * 0.22, -r * 0.94, r * 0.24, r * 0.11, -0.35, 0, Math.PI * 2);
  ctx.fill();

  drawSpecularHighlight(ctx, r);
}

function drawAppleWhole(ctx, r) {
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, "#ff6b6b");
  grad.addColorStop(0.45, "#e02424");
  grad.addColorStop(1, "#7f0d0d");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.82);
  ctx.bezierCurveTo(r * 0.95, -r * 1.12, r * 1.25, r * 0.3, 0, r * 0.96);
  ctx.bezierCurveTo(-r * 1.25, r * 0.3, -r * 0.95, -r * 1.12, 0, -r * 0.82);
  ctx.fill();

  // Stem
  ctx.strokeStyle = "#5c3317";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.78);
  ctx.quadraticCurveTo(r * 0.08, -r * 1.15, r * 0.2, -r * 1.22);
  ctx.stroke();

  // Leaf
  ctx.fillStyle = "#34c759";
  ctx.beginPath();
  ctx.ellipse(-r * 0.24, -r * 1.0, r * 0.24, r * 0.11, 0.45, 0, Math.PI * 2);
  ctx.fill();

  drawSpecularHighlight(ctx, r * 0.88);
}

function drawKiwiWhole(ctx, r) {
  const grad = ctx.createRadialGradient(-r * 0.28, -r * 0.28, r * 0.08, 0, 0, r);
  grad.addColorStop(0, "#b5834b");
  grad.addColorStop(0.65, "#8b5a2b");
  grad.addColorStop(1, "#4e3015");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.92, r * 1.04, 0, 0, Math.PI * 2);
  ctx.fill();

  // Fuzzy stipples
  ctx.fillStyle = "rgba(50, 28, 10, 0.35)";
  for (let i = 0; i < 16; i++) {
    const a = i * 2.399;
    const d = Math.sqrt(i / 16) * r * 0.78;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  drawSpecularHighlight(ctx, r * 0.8);
}

function drawPineappleWhole(ctx, r) {
  // Spiky green crown
  ctx.fillStyle = "#1f9d4c";
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(i * r * 0.14, -r * 0.78);
    ctx.lineTo(i * r * 0.28, -r * 1.42 + Math.abs(i) * r * 0.12);
    ctx.lineTo(i * r * 0.14 + r * 0.16, -r * 0.72);
    ctx.closePath();
    ctx.fill();
  }

  // Golden oval body
  const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
  grad.addColorStop(0, "#ffe45e");
  grad.addColorStop(0.6, "#e3a008");
  grad.addColorStop(1, "#945600");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.08, r * 0.78, r * 0.95, 0, 0, Math.PI * 2);
  ctx.fill();

  // Crosshatch lines
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, r * 0.08, r * 0.78, r * 0.95, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "rgba(130, 68, 0, 0.45)";
  ctx.lineWidth = 2;
  for (let i = -4; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 16 - 40, -r);
    ctx.lineTo(i * 16 + 40, r * 1.2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i * 16 + 40, -r);
    ctx.lineTo(i * 16 - 40, r * 1.2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawStrawberryWhole(ctx, r) {
  const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, "#ff5c7c");
  grad.addColorStop(0.55, "#e6193c");
  grad.addColorStop(1, "#8f071f");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, r * 1.02);
  ctx.bezierCurveTo(r * 1.1, r * 0.3, r * 0.95, -r * 0.92, 0, -r * 0.75);
  ctx.bezierCurveTo(-r * 0.95, -r * 0.92, -r * 1.1, r * 0.3, 0, r * 1.02);
  ctx.fill();

  // Seeds
  ctx.fillStyle = "#ffe58f";
  const seeds = [
    [-0.36, -0.2], [0, -0.25], [0.36, -0.2],
    [-0.45, 0.15], [-0.15, 0.18], [0.15, 0.18], [0.45, 0.15],
    [-0.22, 0.52], [0.22, 0.52], [0, 0.72],
  ];
  for (const [sx, sy] of seeds) {
    ctx.beginPath();
    ctx.ellipse(sx * r, sy * r, 2.2, 3.3, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Green calyx leaves
  ctx.fillStyle = "#2ecc71";
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.ellipse(i * r * 0.2, -r * 0.76, r * 0.2, r * 0.1, i * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawDragonfruitWhole(ctx, r) {
  // Golden outer glow ring
  const aura = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 1.35);
  aura.addColorStop(0, "rgba(255, 224, 102, 0.55)");
  aura.addColorStop(1, "rgba(255, 31, 143, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.35, 0, Math.PI * 2);
  ctx.fill();

  // Flame scales
  ctx.fillStyle = "#ffd633";
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(r * 0.7, -r * 0.18);
    ctx.lineTo(r * 1.18, 0);
    ctx.lineTo(r * 0.7, r * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
  grad.addColorStop(0, "#ff7ac3");
  grad.addColorStop(0.55, "#ff1f8f");
  grad.addColorStop(1, "#99004d");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
  ctx.fill();

  // Star emblem
  ctx.fillStyle = "#fff4a3";
  ctx.font = `800 ${Math.round(r * 0.55)}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("+5", 0, 2);
}

function drawSlicedFruitInterior(ctx, type, r) {
  // Outer skin
  ctx.fillStyle = type.outerColor;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Rind / pith
  ctx.fillStyle = type.rindColor;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
  ctx.fill();

  // Juicy flesh
  ctx.fillStyle = type.innerColor;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
  ctx.fill();

  // Fruit-specific interior details
  if (type.id === "watermelon") {
    ctx.fillStyle = "#26120c";
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(
        Math.cos(a) * r * 0.48,
        Math.sin(a) * r * 0.48,
        3.2,
        1.8,
        a,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  } else if (type.id === "orange") {
    ctx.strokeStyle = "#fff1cc";
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78);
      ctx.stroke();
    }
    ctx.fillStyle = "#fff5d6";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else if (type.id === "kiwi") {
    ctx.fillStyle = "#e6ffd0";
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.3, r * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1a1a1a";
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.46, Math.sin(a) * r * 0.46, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type.id === "dragonfruit") {
    ctx.fillStyle = "#222";
    for (let i = 0; i < 16; i++) {
      const a = i * 2.399;
      const d = Math.sqrt(i / 16) * r * 0.65;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type.id === "apple") {
    ctx.fillStyle = "#5c3317";
    ctx.beginPath();
    ctx.ellipse(-r * 0.16, 0, 3, 5, 0.3, 0, Math.PI * 2);
    ctx.ellipse(r * 0.16, 0, 3, 5, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBomb(ctx, r, fusePhase) {
  const pulse = 0.5 + 0.5 * Math.sin(fusePhase * 0.9);

  // Red danger aura
  const aura = ctx.createRadialGradient(0, 0, r * 0.7, 0, 0, r * 1.48);
  aura.addColorStop(0, `rgba(255, 45, 30, ${0.28 + pulse * 0.25})`);
  aura.addColorStop(1, "rgba(255, 0, 0, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.48, 0, Math.PI * 2);
  ctx.fill();

  // Fuse cord
  ctx.strokeStyle = "#c9a66b";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.95);
  ctx.quadraticCurveTo(r * 0.15, -r * 1.35, r * 0.55, -r * 1.15);
  ctx.stroke();

  // Fuse cap
  ctx.fillStyle = "#4b5563";
  ctx.fillRect(-r * 0.2, -r * 1.05, r * 0.4, r * 0.22);

  // Iron sphere body
  const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.32, r * 0.08, 0, 0, r);
  grad.addColorStop(0, "#64748b");
  grad.addColorStop(0.35, "#27272a");
  grad.addColorStop(1, "#09090b");

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle rim highlight
  ctx.strokeStyle = "rgba(255, 80, 60, 0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Glowing crimson X danger emblem
  ctx.strokeStyle = `rgba(255, 65, 54, ${0.8 + pulse * 0.2})`;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  const m = r * 0.34;
  ctx.beginPath();
  ctx.moveTo(-m, -m);
  ctx.lineTo(m, m);
  ctx.moveTo(m, -m);
  ctx.lineTo(-m, m);
  ctx.stroke();

  // Live glowing fuse tip
  const sparkRadius = 6 + pulse * 5;
  const sparkGrad = ctx.createRadialGradient(
    r * 0.55,
    -r * 1.15,
    1,
    r * 0.55,
    -r * 1.15,
    sparkRadius * 2
  );
  sparkGrad.addColorStop(0, "#ffffff");
  sparkGrad.addColorStop(0.4, "#ffe066");
  sparkGrad.addColorStop(1, "rgba(255, 80, 0, 0)");
  ctx.fillStyle = sparkGrad;
  ctx.beginPath();
  ctx.arc(r * 0.55, -r * 1.15, sparkRadius * 2, 0, Math.PI * 2);
  ctx.fill();
}

function drawSpecularHighlight(ctx, r) {
  ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.34, r * 0.26, r * 0.14, -Math.PI / 4, 0, Math.PI * 2);
  ctx.fill();
}
