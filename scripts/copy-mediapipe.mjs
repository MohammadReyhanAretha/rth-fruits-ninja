import fs from "node:fs";
import path from "node:path";

const srcDir = path.resolve("node_modules/@mediapipe/hands");
const destDir = path.resolve("public/mediapipe/hands");

if (!fs.existsSync(srcDir)) {
  console.error("Error: node_modules/@mediapipe/hands not found. Run npm install first.");
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
for (const entry of fs.readdirSync(srcDir)) {
  const srcPath = path.join(srcDir, entry);
  const destPath = path.join(destDir, entry);
  if (fs.statSync(srcPath).isFile()) {
    fs.copyFileSync(srcPath, destPath);
  }
}

console.log("Copied MediaPipe Hands assets to public/mediapipe/hands");
