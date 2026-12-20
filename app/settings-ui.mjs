import {
  firmwareSizes,
  importFirmware,
  installedFirmware,
  removeFirmware,
} from "./firmware.mjs";

const glyphs = {
  library: "M3 4h4v16H3z M10 4v16 M13 5l4-1 4 15-4 1z",
  emulator: "M3 4h18v13H3z M7 21h10 M12 17v4 M8 8l3 2-3 2 M13 12h3",
  firmware:
    "M6 6h12v12H6z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4 M10 10h4v4h-4z",
  art: "M3 4h18v16H3z M3 16l5-5 5 5 3-3 5 5 M15 8h2v2h-2z",
  users:
    "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1 M17 5a3 3 0 0 1 0 6 M18 14q4 1 4 6",
  appearance: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  controls:
    "M9 6h6c4-2 6 2 7 12q-1 4-6-2H8q-5 6-6 2C3 8 5 4 9 6z M6 11h4 M8 9v4 M15 12h.5 M18 10h.5",
  server: "M3 3h18v7H3z M3 14h18v7H3z M6 6.5h.8 M6 17.5h.8",
  setup: "M3 19l13-13 3 3L6 22z M12 10l3 3 M7 2v6 M4 5h6 M19 14v6 M16 17h6",
  plus: "M12 5v14 M5 12h14",
  scan: "M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6 M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6",
  next: "M9 5l7 7-7 7",
  check: "M4 12l5 5L20 6",
  close: "M6 6l12 12 M6 18L18 6",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5 M12 7v.5",
  edit: "M4 16L16 4l4 4L8 20l-5 1z M13 7l4 4",
};
const icon = (k) =>
  k
    ? `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${glyphs[k]}"/></svg>`
    : "";
const clean = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const btn = (v, label, k = "", cls = "secondary", aria = "") =>
  `<button type="button" class="${cls}" data-do="${v}" ${aria ? 'aria-label="' + clean(aria) + '"' : ""}>${icon(k)}${label}</button>`;
const more = (v, label) => btn(v, "", "next", "square", label);
const heading = (title, end = "") =>
  `<div class="heading"><h2>${title}</h2>${end}</div>`;
const copy = (title, note) =>
  `<div class="fill"><h3>${title}</h3>${note ? `<p>${note}</p>` : ""}</div>`;
const row = (name, desc, end) =>
  `<div class="setting">${copy(name, desc)}${end}</div>`;
const box = (...children) => `<div class="box">${children.join("")}</div>`;
const hint = (t) => `<p class="hint">${icon("info")}${t}</p>`;
const num = (n) => n.toLocaleString("en-AU");
const pill = (t) => `<span class="chip">${t}</span>`;

async function showFirmware(panel, systems, notify) {
  const files = new Map();
  for (const info of systems.values()) {
    for (const spec of info.bios ?? []) {
      const name = spec.name.toLowerCase();
      if (!files.has(name))
        files.set(name, {
          name: spec.name,
          sizes: [],
          required: [],
          optional: [],
          region: [],
        });
      const file = files.get(name);
      file.sizes = [...new Set([...file.sizes, ...spec.sizes])];
      const usage = info.regionBios
        ? "region"
        : spec.optional
          ? "optional"
          : "required";
      file[usage].push(info.name);
    }
  }
  const specs = [...files.values()];
  if (!specs.length) {
    panel.textContent = "No BIOS files are available to configure.";
    return;
  }

  let installed;
  try {
    installed = await installedFirmware(specs);
  } catch (error) {
    panel.textContent = error.message;
    return;
  }
  if (!panel.isConnected) return;

  panel.innerHTML = box(
    ...specs.map((spec) => {
      const name = clean(spec.name);
      const requirements = [firmwareSizes(spec.sizes)];
      if (spec.required.length)
        requirements.push(`Required for ${spec.required.join(", ")}`);
      if (spec.optional.length)
        requirements.push(`Optional for ${spec.optional.join(", ")}`);
      if (spec.region.length)
        requirements.push(
          `One regional BIOS required for ${spec.region.join(", ")}`,
        );
      return row(
        name,
        clean(requirements.join(" · ")),
        `
      <div class="actions firmware-actions">
        <span class="chip" data-firmware-status></span>
        <button type="button" class="secondary" data-firmware-import></button>
        <button type="button" class="secondary" data-firmware-remove aria-label="Remove ${name}">Remove</button>
        <input type="file" hidden />
      </div>`,
      );
    }),
  );

  const rows = [...panel.querySelectorAll(".setting")];
  specs.forEach((spec, index) => {
    const entry = rows[index];
    const status = entry.querySelector("[data-firmware-status]");
    const add = entry.querySelector("[data-firmware-import]");
    const remove = entry.querySelector("[data-firmware-remove]");
    const picker = entry.querySelector('input[type="file"]');
    const update = (present) => {
      status.textContent = present ? "Installed" : "Not added";
      add.textContent = present ? "Replace" : "Import";
      add.setAttribute("aria-label", `${add.textContent} ${spec.name}`);
      remove.hidden = !present;
    };
    const apply = async (present, change) => {
      add.disabled = remove.disabled = true;
      try {
        await change();
        update(present);
        if (panel.isConnected)
          notify(`${present ? "Imported" : "Removed"} ${spec.name}.`);
      } catch (error) {
        if (panel.isConnected) notify(error.message, true);
      } finally {
        add.disabled = remove.disabled = false;
        if (remove.hidden && !present && panel.isConnected) add.focus();
      }
    };
    update(installed.has(spec.name));
    add.addEventListener("click", () => picker.click());
    picker.addEventListener("change", () => {
      const file = picker.files[0];
      picker.value = "";
      if (file) apply(true, () => importFirmware(spec, file));
    });
    remove.addEventListener("click", () =>
      apply(false, () => removeFirmware(spec.name)),
    );
  });
}

function mini(v) {
  const list = v === "List",
    spot = v === "Spotlight",
    bg = list ? "#f6f4ee" : spot ? "#0b1718" : "#151423",
    color = list ? "#dd4c21" : spot ? "#c2ff53" : "#ff708f";
  const game = (x, y, w, h, i) =>
    `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 40 45" preserveAspectRatio="none"><rect width="40" height="45" fill="${["#653f92", "#265e93", "#b44954", "#287b73"][i]}"/><circle cx="24" cy="19" r="11" fill="${["#ffbc78", "#54d2fd", "#ffda58", "#8be7a1"][i]}"/><path d="M0 31L12 20L22 30L30 25L40 32V45H0Z" fill="#1e193b"/><path d="M5 6h20" stroke="#ffffffcc" stroke-width="3"/></svg>`;
  const rect = (x, y, w, h, c, r = 1.5) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" rx="${r}"/>`;
  return `<svg class="scene" viewBox="0 0 180 116" aria-hidden="true">${rect(0, 0, 180, 116, bg)}${rect(9, 8, 23, 5, color)}${rect(106, 8, 64, 5, list ? "#c2b8ac" : "#483e55")}
 ${
   list
     ? rect(8, 24, 33, 84, "#e9e5de") +
       rect(11, 28, 23, 5, "#d57855") +
       [0, 1, 2, 3]
         .map(
           (i) =>
             game(50, 24 + 22 * i, 23, 16, i) +
             rect(78, 29 + 22 * i, 51 - i * 5, 4, "#514d54") +
             rect(151, 29 + 22 * i, 14, 4, color),
         )
         .join("")
     : (spot
         ? rect(9, 19, 162, 54, "#203137") +
           game(120, 22, 39, 47, 1) +
           rect(15, 34, 69, 7, "#f7fcff") +
           rect(15, 48, 33, 11, color)
         : rect(9, 19, 162, 32, "#6e407e") +
           '<circle cx="135" cy="35" r="11" fill="#ffcd90"/><path d="M9 45L51 34L97 43L114 38L145 46L171 34V51H9Z" fill="#352551"/>' +
           rect(14, 31, 64, 9, "#f1eefa")) +
       [0, 1, 2, 3]
         .map(
           (i) =>
             game(9 + 42 * i, spot ? 80 : 60, 36, spot ? 23 : 43, i) +
             rect(9 + 42 * i, 107, 24, 3, "#b5b1cb"),
         )
         .join("")
 } </svg>`;
}
function machine(id) {
  const art = {
    cpc: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 54" class="hardware" aria-hidden="true" shape-rendering="crispEdges">
      <!-- compact dark CRT and its integrated keyboard -->
      <path fill="#0d1019" d="M10 5h41v29h-4v3h14v3H17v-3h14v-3h-4V34H10z"/>
      <path fill="#343747" d="M12 7h37v24H12z"/><path fill="#596075" d="M12 7h37v2H12zM12 9h2v20h-2z"/>
      <path fill="#071e1a" d="M16 11h29v16H16z"/><path fill="#123b2b" d="M18 13h25v12H18z"/>
      <path fill="#3ede75" d="M21 22h3v2h-3zm5-5h2v7h-2zm4 2h3v2h-3zm5-5h2v10h-2zm4 7h2v3h-2z"/>
      <path fill="#86ff9c" d="M21 22h3v1h-3zm9-3h3v1h-3zm9 2h2v1h-2z"/>
      <path fill="#222737" d="M17 35h44v7H17z"/><path fill="#42495a" d="M18 35h42v2H18z"/>
      <path fill="#e34f67" d="M20 38h4v2h-4z"/><path fill="#f5c84b" d="M25 38h4v2h-4z"/><path fill="#56c9e8" d="M30 38h4v2h-4z"/><path fill="#a981ed" d="M35 38h4v2h-4z"/>
      <path fill="#697287" d="M41 38h4v2h-4zM46 38h4v2h-4zM51 38h4v2h-4zM22 41h4v1h-4zM28 41h4v1h-4zM34 41h4v1h-4zM40 41h4v1h-4zM46 41h4v1h-4zM52 41h4v1h-4z"/>
      <path fill="#131722" d="M19 44h42v2H19z"/><path fill="#727a8b" d="M19 44h42v1H19z"/>
    </svg>`,
    amiga: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 54" class="hardware" aria-hidden="true" shape-rendering="crispEdges">
      <!-- warm beige monitor above a sloped keyboard wedge -->
      <path fill="#191722" d="M22 4h39v27h-5v4h9v3H14v-3h10v-4h-2z"/>
      <path fill="#c9b99b" d="M24 5h35v23H24z"/><path fill="#f0dfbd" d="M24 5h35v2H24zM24 7h2v18h-2z"/>
      <path fill="#32233f" d="M28 9h27v15H28z"/><path fill="#f04b9b" d="M28 9h27v5H28z"/><path fill="#a63ca7" d="M28 14h27v4H28z"/><path fill="#514ac3" d="M28 18h27v6H28z"/>
      <path fill="#ffbb7c" d="M32 13h3v1h-3zm5 1h3v1h-3zm5-2h3v1h-3zm4 2h4v1h-4z"/>
      <path fill="#ffd38a" d="M29 21h25v1H29z"/><path fill="#f67aa8" d="M36 16h2v1h-2zm7 1h3v1h-3z"/>
      <path fill="#b3a387" d="M17 37h43l8 7H10z"/><path fill="#e4d2b0" d="M17 37h43l3 3H14z"/><path fill="#8f8069" d="M10 44h58v2H10z"/>
      <path fill="#817763" d="M19 40h5v2h-5zM26 40h5v2h-5zM33 40h5v2h-5zM40 40h5v2h-5zM47 40h5v2h-5zM54 40h6v2h-6zM16 43h6v1h-6zM24 43h6v1h-6zM32 43h6v1h-6zM40 43h6v1h-6zM48 43h6v1h-6z"/>
      <path fill="#f1deba" d="M15 38h5v1h-5zM22 38h5v1h-5zM29 38h5v1h-5zM36 38h5v1h-5zM43 38h5v1h-5zM50 38h5v1h-5z"/>
      <path fill="#c9b99b" d="M63 39h2v2h-2z"/>
    </svg>`,
  };
  return art[id] || "";
}
export {
  icon,
  clean,
  btn,
  more,
  heading,
  copy,
  row,
  box,
  hint,
  num,
  pill,
  mini,
  machine,
  showFirmware,
};
