import { SoundEngine } from "./audio.js";
import { HandTracker } from "./handTracker.js";
import { NinjaFruitsGame } from "./game.js";

// DOM references
const videoEl = document.getElementById("webcam");
const canvasEl = document.getElementById("game-canvas");

const hudEl = document.getElementById("hud");
const scoreValueEl = document.getElementById("score-value");
const bestValueEl = document.getElementById("best-value");
const waveBadgeEl = document.getElementById("wave-badge");
const trackingPillEl = document.getElementById("tracking-pill");
const trackingTextEl = document.getElementById("tracking-text");
const lifeEls = Array.from(document.querySelectorAll(".life-x"));

const btnBgMode = document.getElementById("btn-bg-mode");
const bgModeLabel = document.getElementById("bg-mode-label");
const btnMute = document.getElementById("btn-mute");
const btnPause = document.getElementById("btn-pause");

const startScreen = document.getElementById("start-screen");
const startBestScoreEl = document.getElementById("start-best-score");
const btnStartCamera = document.getElementById("btn-start-camera");
const btnStartMouse = document.getElementById("btn-start-mouse");
const cameraStatusBox = document.getElementById("camera-status-box");
const cameraStatusText = document.getElementById("camera-status-text");

const pauseScreen = document.getElementById("pause-screen");
const btnResume = document.getElementById("btn-resume");
const btnRestartPause = document.getElementById("btn-restart-pause");
const btnHomePause = document.getElementById("btn-home-pause");

const gameoverScreen = document.getElementById("gameover-screen");
const gameoverReasonEl = document.getElementById("gameover-reason");
const newRecordBadge = document.getElementById("new-record-badge");
const finalScoreEl = document.getElementById("final-score");
const statSlicedEl = document.getElementById("stat-sliced");
const statComboEl = document.getElementById("stat-combo");
const statBestEl = document.getElementById("stat-best");
const btnPlayAgain = document.getElementById("btn-play-again");
const btnHomeGameover = document.getElementById("btn-home-gameover");

// Core services
const sound = new SoundEngine();
const handTracker = new HandTracker(videoEl);

let popTimeout = null;
let activeInputMode = "camera";

const BG_LABELS = {
  camera: "Kamera",
  dim: "Dojo Redup",
  dojo: "Dojo Kayu",
};

function updateHud(snapshot, animateScore = false) {
  scoreValueEl.textContent = String(snapshot.score);
  bestValueEl.textContent = String(snapshot.bestScore);
  startBestScoreEl.textContent = String(snapshot.bestScore);
  waveBadgeEl.textContent = `Gelombang ${snapshot.wave}`;

  if (animateScore) {
    scoreValueEl.classList.add("pop");
    clearTimeout(popTimeout);
    popTimeout = setTimeout(() => scoreValueEl.classList.remove("pop"), 120);
  }

  const lostCount = snapshot.maxLives - snapshot.lives;
  lifeEls.forEach((el, idx) => {
    el.classList.toggle("lost", idx < lostCount);
  });
}

function updateBgButton(mode) {
  bgModeLabel.textContent = BG_LABELS[mode] || "Kamera";
  btnBgMode.classList.toggle("hidden", activeInputMode === "mouse");
}

function setTrackingIndicator(mode, handCount = 0, motionBoost = false) {
  trackingPillEl.classList.remove("ready", "mouse");
  if (mode === "mouse") {
    trackingPillEl.classList.add("mouse");
    trackingTextEl.textContent = "Mode Mouse / Sentuh";
  } else if (motionBoost) {
    trackingPillEl.classList.add("ready");
    trackingTextEl.textContent = "Tebasan Cepat ⚡";
  } else if (handCount > 0) {
    trackingPillEl.classList.add("ready");
    trackingTextEl.textContent =
      handCount === 1
        ? "1 Tangan Terdeteksi"
        : `${handCount} Tangan Terdeteksi`;
  } else {
    trackingTextEl.textContent = "Arahkan tangan ke kamera...";
  }
}

const game = new NinjaFruitsGame({
  canvas: canvasEl,
  video: videoEl,
  sound,
  handTracker,
  callbacks: {
    onHudUpdate: updateHud,
    onBgModeChange: updateBgButton,
    onTrackingUpdate: (handCount, motionBoost) => {
      if (activeInputMode === "camera") {
        setTrackingIndicator("camera", handCount, motionBoost);
      }
    },
    onPauseChange: (isPaused) => {
      pauseScreen.classList.toggle("hidden", !isPaused);
    },
    onGameOver: (summary) => {
      hudEl.classList.add("hidden");
      pauseScreen.classList.add("hidden");
      gameoverReasonEl.textContent = summary.reason;
      finalScoreEl.textContent = String(summary.score);
      statSlicedEl.textContent = String(summary.slicedCount);
      statComboEl.textContent = summary.bestCombo >= 3 ? `${summary.bestCombo}x` : "-";
      statBestEl.textContent = String(summary.bestScore);
      newRecordBadge.classList.toggle("hidden", !summary.isNewRecord);
      startBestScoreEl.textContent = String(summary.bestScore);
      gameoverScreen.classList.remove("hidden");
    },
  },
});

// Initialize displayed best score & start canvas render loop
startBestScoreEl.textContent = String(game.bestScore);
bestValueEl.textContent = String(game.bestScore);
game.startLoop();

function enterGameplay(mode) {
  activeInputMode = mode;
  startScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  gameoverScreen.classList.add("hidden");
  hudEl.classList.remove("hidden");
  setTrackingIndicator(mode, 0);
  game.startGame(mode);
}

// Start with MediaPipe Camera
btnStartCamera.addEventListener("click", async () => {
  sound.init();
  btnStartCamera.disabled = true;
  cameraStatusBox.classList.remove("hidden", "error");
  cameraStatusText.textContent = "Menyiapkan kamera & MediaPipe Hands...";

  try {
    await handTracker.init((msg) => {
      cameraStatusText.textContent = msg;
    });
    cameraStatusBox.classList.add("hidden");
    enterGameplay("camera");
  } catch (err) {
    console.error("Camera/MediaPipe init failed:", err);
    cameraStatusBox.classList.add("error");
    cameraStatusText.textContent =
      err?.message ||
      "Gagal mengakses kamera. Pastikan izin kamera aktif atau gunakan Mode Mouse.";
  } finally {
    btnStartCamera.disabled = false;
  }
});

// Start with Mouse / Touch
btnStartMouse.addEventListener("click", () => {
  sound.init();
  cameraStatusBox.classList.add("hidden");
  enterGameplay("mouse");
});

// HUD controls
btnBgMode.addEventListener("click", () => {
  const mode = game.cycleBgMode();
  updateBgButton(mode);
});

btnMute.addEventListener("click", () => {
  sound.init();
  const muted = sound.toggleMute();
  btnMute.textContent = muted ? "🔇" : "🔊";
});

btnPause.addEventListener("click", () => {
  game.pause();
});

btnResume.addEventListener("click", () => {
  game.resume();
});

btnRestartPause.addEventListener("click", () => {
  enterGameplay(activeInputMode);
});

function goHome() {
  game.returnToMenu();
  hudEl.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  gameoverScreen.classList.add("hidden");
  startScreen.classList.remove("hidden");
}

btnHomePause.addEventListener("click", goHome);
btnHomeGameover.addEventListener("click", goHome);

btnPlayAgain.addEventListener("click", () => {
  sound.init();
  enterGameplay(activeInputMode);
});

// Keyboard shortcuts (Escape / Space for pause)
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (game.state === "playing") game.pause();
    else if (game.state === "paused") game.resume();
  }
});
