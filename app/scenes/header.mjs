import { profileKey } from "../preferences.mjs";
import { landscape } from "../art.mjs";
import { orbit } from "./orbit.mjs";
import { keep } from "./keep.mjs";
import { metro } from "./metro.mjs";
import { reef } from "./reef.mjs";
import { drive } from "./drive.mjs";

const scenes = [
  ["orbit", "Orbital Express", orbit],
  ["keep", "Cloud Castle", keep],
  ["metro", "Neon Line", metro],
  ["reef", "Coral Quest", reef],
  ["drive", "Turbo Coast", drive],
  ["lake", "Sunset Lake", lake],
];

// One canvas pixel per art pixel. Compose static layers once per scene or resize.
function paint(canvas, scene) {
  const h = canvas.height = 92;
  const w = canvas.width = Math.max(1, Math.round(h * canvas.clientWidth / canvas.clientHeight));
  const x = Math.floor(w * 0.765);
  let ctx = canvas.getContext("2d");
  function rect(left, top, width, height, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(left), Math.floor(top), Math.floor(width), Math.floor(height));
  }
  function polygon(points, color, offset = 0) {
    const top = Math.floor(Math.min(...points.map(([, y]) => y)));
    const bottom = Math.ceil(Math.max(...points.map(([, y]) => y)));
    for (let y = top; y < bottom; y++) {
      const crossings = [];
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % points.length];
        if ((ay <= y + 0.5 && by > y + 0.5) || (by <= y + 0.5 && ay > y + 0.5)) {
          crossings.push(ax + (y + 0.5 - ay) * (bx - ax) / (by - ay));
        }
      }
      crossings.sort((a, b) => a - b);
      for (let i = 0; i < crossings.length; i += 2) {
        const left = Math.round(crossings[i]);
        rect(offset + left, y, Math.round(crossings[i + 1]) - left, 1, color);
      }
    }
  }

  function sky(...colors) {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    rect(0, 0, w, h, gradient);
  }
  function layer(draw) {
    const target = document.createElement("canvas");
    target.width = w;
    target.height = h;
    const parent = ctx;
    ctx = target.getContext("2d");
    draw();
    ctx = parent;
    return (left = 0, top = 0) => ctx.drawImage(target, Math.floor(left), Math.floor(top));
  }
  const random = seed => () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  return scene({ canvas, w, h, x, rect, polygon, sky, random, layer });
}

// Retain the original artwork, including its pixel-perfect reflection.
function lake({ canvas, w, h, x, rect, random }) {
  landscape(canvas);
  const original = document.createElement("canvas");
  original.width = w;
  original.height = h;
  original.getContext("2d").drawImage(canvas, 0, 0);
  const ctx = canvas.getContext("2d");
  const r = random(519);
  const stars = Array.from({length: 26}, () => [r() * w, r() * 17, r() * 6]);
  return t => {
    ctx.drawImage(original, 0, 0);
    for (let y = 68; y < h; y++) {
      const d = Math.round(2 * Math.sin(y * 1.9 + t * 2) + Math.cos(y * 0.65 - t * 3));
      const radius = Math.floor((0.107 - (y - 68) * 0.0017) * w);
      ctx.drawImage(original, x - radius, y, 2 * radius, 1, x - radius + d, y, 2 * radius, 1);
    }
    for (const [u, v, phase] of stars) {
      const glow = Math.sin(t * 2 + phase);
      if (glow > 0) rect(u, v, 1, 1, "#ffebffae");
      if (glow > 0.94) {
        rect(u - 1, v, 3, 1, "#ffebff77");
        rect(u, v - 1, 1, 3, "#ffebff77");
      }
    }
    const flight = (t + 5) % 21;
    for (let i = 0; i < 5; i++) {
      const u = Math.floor(w + 28 - flight * (w + 62) / 21 - Math.abs(i - 2) * 7);
      const v = Math.floor(32 + 4 * Math.sin(t * 0.8) + (i - 2) * 3);
      const flap = Math.round(Math.sin(t * 5 + i * 7));
      rect(u, v, 1, 1, "#422452");
      rect(u - 2, v + flap, 2, 1, "#422452");
      rect(u + 1, v + flap, 2, 1, "#422452");
    }
  };
}

const canvas = document.querySelector("#feature canvas");
const controls = document.querySelector("#scene-controls");
const label = document.querySelector("#scene-name");
const motion = document.querySelector("#scene-motion");
const pin = document.querySelector("#scene-pin");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const key = profileKey("header");
const rotationDuration = 30_000;
const fadeDuration = 600;
let choice;
try { choice = JSON.parse(localStorage.getItem(key)); } catch {}
let index = Math.max(0, scenes.findIndex(([id]) => id === choice?.scene));
let userPaused = choice?.paused === true;
let pinned = choice?.pinned === true;
let allowReducedMotion = false;
let visible = false;
let needsPaint = true;
let timer, lastTick, frame, outgoing;
let time = 0;
let rotationTime = 0;

const isVisible = () => visible && !document.hidden;
const isPaused = () => userPaused || (reduce.matches && !allowReducedMotion);

function save() {
  try {
    localStorage.setItem(key, JSON.stringify({ scene: scenes[index][0], paused: userPaused, pinned }));
  } catch { /* Still usable without browser storage. */ }
}

function updateClock() {
  const now = performance.now();
  const elapsed = now - lastTick;
  lastTick = now;
  time += elapsed;
  if (!pinned) rotationTime += elapsed;
}

function stopTimer() {
  if (timer === undefined) return;
  updateClock();
  clearInterval(timer);
  timer = undefined;
}

function render() {
  if (needsPaint) {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    frame = paint(canvas, scenes[index][2]);
    needsPaint = false;
    controls.hidden = false;
  }
  frame(time / 1000);
  if (!outgoing) return;
  const progress = Math.min(time / fadeDuration, 1);
  if (progress === 1) {
    outgoing = undefined;
    return;
  }
  const ctx = canvas.getContext("2d");
  ctx.globalAlpha = 1 - progress * progress * (3 - 2 * progress);
  ctx.drawImage(outgoing, 0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1;
}

function schedule() {
  if (!isVisible()) {
    stopTimer();
    return;
  }
  if (needsPaint) render();
  if (timer !== undefined || !frame || isPaused()) return;
  lastTick = performance.now();
  timer = setInterval(() => {
    if (!isVisible()) return;
    updateClock();
    if (rotationTime >= rotationDuration && !pinned) change(1);
    else render();
  }, 1000 / 12);
}

function change(step, manual = false) {
  if (timer !== undefined) updateClock();
  if (isVisible() && frame && !reduce.matches && !isPaused()) {
    const snapshot = document.createElement("canvas");
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;
    snapshot.getContext("2d").drawImage(canvas, 0, 0);
    outgoing = snapshot;
  } else {
    outgoing = undefined;
  }
  index = (index + step + scenes.length) % scenes.length;
  label.textContent = scenes[index][1];
  time = 0;
  rotationTime = 0;
  needsPaint = true;
  schedule();
  if (manual) save();
}

function updateMotion() {
  const paused = isPaused();
  motion.title = paused ? "Play animation" : "Pause animation";
  motion.setAttribute("aria-label", motion.title);
  motion.querySelector("path").setAttribute("d", paused
    ? "M5 2.5L17 10 5 17.5Z" : "M4 3h4v14H4zM12 3h4v14h-4z");
  if (paused) stopTimer();
  if ((paused || reduce.matches) && outgoing) {
    outgoing = undefined;
    if (isVisible()) render();
    else needsPaint = true;
  }
  schedule();
}

function updatePin() {
  pin.setAttribute("aria-pressed", String(pinned));
  pin.title = pinned ? "Unpin this scene" : "Pin this scene";
}

document.querySelector("#scene-prev").onclick = () => change(-1, true);
document.querySelector("#scene-next").onclick = () => change(1, true);
motion.onclick = () => {
  userPaused = !isPaused();
  allowReducedMotion = reduce.matches && !userPaused;
  updateMotion();
  save();
};
pin.onclick = () => {
  if (timer !== undefined) updateClock();
  pinned = !pinned;
  rotationTime = 0;
  updatePin();
  save();
};
reduce.addEventListener("change", () => {
  allowReducedMotion = false;
  updateMotion();
});
label.textContent = scenes[index][1];
updatePin();
updateMotion();
document.addEventListener("visibilitychange", schedule);
new ResizeObserver(() => {
  needsPaint = true;
  schedule();
}).observe(canvas);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  schedule();
}).observe(canvas);
