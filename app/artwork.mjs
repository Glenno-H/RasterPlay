import { emulatorSystems } from "./systems.mjs";
// TOSEC tags describe the edition. Keep the complete name in the library
// and use a shorter title only for display on the shelf.
export function gameTitle(item) {
  const stem = item.name
    .replace(/\.dsk\.gz$|\.[^.]+$/i, "")
    .replaceAll("_", " ")
    .trim();
  const title = stem.split(/\s*[(\[]/)[0].trim() || stem;
  const name = title.replace(/^(.+), (The|A|An)$/i, "$2 $1");
  return item.diskNumber ? name + " · Disk " + item.diskNumber : name;
}

export function gameYear(item) {
  return item.name.match(/[(\[]((?:19|20)\d\d)[)\]]/)?.[1] || "";
}

// Original title cards for games without a scan. A stable palette and
// skyline keep the same game recognisable as it moves between views.
const palettes = [
  ["#1b103d", "#833ba7", "#ff6382", "#ffe589"],
  ["#111931", "#115895", "#17c5cc", "#c2ff97"],
  ["#291325", "#9d2830", "#ff922d", "#fff092"],
  ["#181739", "#424eb8", "#a975ff", "#ffb9e4"],
  ["#12282c", "#086064", "#68c786", "#ffe986"],
  ["#171832", "#275199", "#53baff", "#ff9e65"],
];

export function artwork(item, system, kind = "cover", prefs = {}) {
  const art = prefs.artwork === false ? null : item.art;
  const preferred = prefs.coverFirst === false ? "screen" : kind;
  const key = art?.[preferred] || art?.screen || art?.title || art?.cover || art?.logo;
  if (key) {
    const image = new Image();
    image.className = "artwork";
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.style.cssText =
      "display:block;width:100%;height:100%;object-fit:contain;background:#100f19";
    image.onerror = () => image.replaceWith(titleCard(item, system, kind));
    image.src = "/api/" + system + "/art/" + key;
    return image;
  }
  return titleCard(item, system, kind);
}

function titleCard(item, system, kind) {
  const title = gameTitle(item).toUpperCase();
  let seed = 17;
  for (const c of system + title)
    seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  const [night, mid, glow, sun] = palettes[seed % palettes.length];
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const wide = kind === "screen";
  const canvas = document.createElement("canvas");
  canvas.className = "artwork";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  const w = (canvas.width = wide ? 384 : 300);
  const h = (canvas.height = wide ? 228 : 384);
  const ctx = canvas.getContext("2d");
  const rect = (x, y, a, b, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.floor(x), Math.floor(y), a, b);
  };
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.8);
  [night, night, mid, glow].forEach((c, i) => sky.addColorStop(i / 3, c));
  rect(0, 0, w, h, sky);
  for (let i = 0; i < 64; i++)
    rect(rand() * w, rand() * h * 0.7, 2, 2, "#ffffff60");
  const x0 = w * (0.26 + 0.48 * rand()),
    radius = wide ? 47 : 73;
  for (let i = -radius; i < radius; i += 4) {
    const dx = Math.round(Math.sqrt(radius ** 2 - i ** 2));
    rect(x0 - dx, h * 0.68 + i, 2 * dx, i < 0 ? 4 : 2, i < 0 ? sun : glow);
  }
  const city = rand() > 0.5;
  for (const [layer, colour] of [mid, night].entries()) {
    let y = h * 0.74;
    for (let x = 0; x < w; ) {
      const step = city ? 8 + Math.floor(rand() * 6) * 4 : 4;
      y = city
        ? h * (0.6 + rand() * 0.24)
        : Math.max(
            h * 0.58,
            Math.min(h * 0.82, y + Math.round(rand() * 4 - 2) * 4),
          );
      const top = Math.round(y + layer * h * 0.12);
      rect(x, top, step, h - top, colour);
      if (city)
        for (let j = 0; j < 5; j++)
          if (rand() > 0.55) rect(x + 2, top + 5 + j * 7, 4, 3, glow);
      x += step;
    }
  }
  ctx.textAlign = "center";
  ctx.font = "italic 900 40px Arial, sans-serif";
  const lines = [];
  for (const word of title.split(/\s+/)) {
    const next = lines.at(-1) + " " + word;
    if (
      !lines.length ||
      (lines.length < 3 && ctx.measureText(next).width > w - 32)
    )
      lines.push(word);
    else lines[lines.length - 1] = next;
  }
  for (const [i, line] of lines.entries()) {
    const y = h * 0.29 + (i - (lines.length - 1) / 2) * 38 + 12;
    ctx.fillStyle = night;
    ctx.fillText(line, w / 2, y + 4, w - 28);
    ctx.fillStyle = "#fff8e6";
    ctx.fillText(line, w / 2, y, w - 28);
  }
  if (!wide) {
    rect(0, h - 37, w, 37, night);
    [mid, glow, sun].forEach((c, i) => rect(14 + 7 * i, h - 26, 6, 15, c));
    ctx.font = "bold 16px monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = "#fff8e6";
    ctx.fillText(
      (system === "amiga"
        ? "Amiga"
        : system === "cpc"
          ? "Amstrad CPC"
          : (emulatorSystems.get(system)?.name ?? system)
      ).toUpperCase(),
      44,
      h - 12,
    );
    ctx.textAlign = "right";
    ctx.fillText(gameYear(item), w - 15, h - 12);
  }
  return canvas;
}
