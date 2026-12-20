import { emulatorSystems, indexedFormats } from "./systems.mjs";
import { selectedCore } from "./preferences.mjs";

const computer = "Home computers";
const consoleSystem = "Consoles";
const handheld = "Handhelds";
const arcade = "Arcade & game engines";
const systems = [
  { id: "cpc", name: "Amstrad CPC", core: "RVMPlayer", formats: ["dsk"] },
  { id: "amiga", name: "Commodore Amiga", core: "PUAE", formats: ["adf", "hdf", "dms"] },
  ...[...emulatorSystems.values()].map(info => ({
    ...info, core: selectedCore(info), formats: indexedFormats(info.id),
  })),
].sort((a, b) => a.name.localeCompare(b.name));

const rect = (x, y, w, h, fill, r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const dot = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const shape = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
const ink = "#252537";
const slot = "#141523";
const grey = "#b6b4ba";
const cream = "#e6d7b7";
const creamShade = "#ac967b";
const red = "#e15a62";
const blue = "#75aadd";
const violet = "#886fc9";

function keyboard(x, y, columns, rows, color, dx = 7, dy = 5) {
  let keys = "";
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++)
      keys += rect(x + col * dx, y + row * dy, dx - 1.5, dy - 1.5, color, 0.7);
  return keys;
}

function screen(x, y, w, h, tint, bevel = ink) {
  return rect(x, y, w, h, bevel, 5) +
    rect(x + 4, y + 4, w - 8, h - 8, tint, 3) +
    shape(`M${x + 6} ${y + h - 6}v-${h - 12}h${w - 12}z`, "#fff2");
}

function handheldBody({ body, glass, tint, wide = false, rounded = 11, keys = red, flip = false }) {
  if (wide) return rect(20, 30, 160, 69, body, rounded) + screen(61, 35, 78, 59, tint, glass) +
    shape("M39 50h9v9h9v9h-9v9h-9v-9h-9v-9h9z", ink) +
    dot(151, 69, 6, keys) + dot(165, 55, 6, keys) + rect(149, 82, 12, 3, glass, 1);
  return rect(61, 12, 78, 106, body, rounded) + screen(67, 19, 66, 48, tint, glass) +
    (flip ? screen(69, 73, 62, 38, tint, glass) :
      shape("M77 77h8v7h7v8h-7v7h-8v-7h-7v-8h7z", ink) +
      dot(110, 89, 5, keys) + dot(123, 83, 5, keys) +
      rect(88, 104, 10, 3, glass, 1) + rect(101, 104, 10, 3, glass, 1));
}

function consoleBody({ top, front = ink, lid = slot, type = "slot", light = red, slope = 10 }) {
  return shape(`M30 43h140l${slope} 36-9 17H29l-9-17z`, top) +
    shape("M20 79h160l-9 17H29z", front) +
    (type === "disc" ? dot(104, 62, 18, lid) + dot(104, 62, 12, top) :
      rect(65, 54, 73, 8, lid, 3)) +
    rect(35, 85, 15, 4, light, 1) + rect(125, 84, 12, 5, slot, 1) +
    rect(143, 84, 12, 5, slot, 1);
}

function computerBody({ top, front = creamShade, keys = ink, small = false, stripe = "" }) {
  const x = small ? 42 : 25;
  return shape(`M${x + 8} 54h${184 - 2 * x}l8 37-6 8h-${188 - 2 * x}l-6-8z`, top) +
    shape(`M${x} 91h${200 - 2 * x}l-6 8h-${188 - 2 * x}z`, front) +
    keyboard(x + 9, 64, small ? 12 : 17, 5, keys, small ? 7.6 : 7, 5) + stripe;
}

const display = (body, tint, x = 64) => rect(x, 17, 83, 52, body, 5) + screen(x + 5, 21, 68, 44, tint) +
  rect(x + 77, 28, 3, 16, ink, 1) + dot(x + 78, 59, 2, "#b6ed9f");

const cpc = display("#4a4a54", "#559286") + computerBody({
  top: "#50505c", front: "#292938", keys: "#20202f",
  stripe: rect(148, 62, 17, 5, blue, 1) + rect(148, 70, 17, 3, slot, 1) + rect(148, 77, 12, 3, red, 1),
});
const sega = (top, front, light, type) => consoleBody({ top, front, light, type });
const cabinet = (base, trim, glow) => shape("M57 119V83l11-15V22l11-13h53l13 13v53l13 11v33z", base) +
  rect(76, 20, 61, 14, trim, 2) + screen(77, 40, 57, 36, glow) +
  shape("M68 78h75l13 13H59z", trim) + dot(86, 81, 4, red) + rect(84, 73, 3, 9, ink) +
  dot(125, 85, 3, cream) + dot(135, 85, 3, cream) + rect(92, 97, 25, 19, ink, 2);
const art = {
  cpc: [computer, "#76d6b1", cpc],
  cpcalt: [computer, "#8be19b", cpc + dot(150, 55, 6, "#b0f277")],
  amiga: [computer, "#f5c184", computerBody({ top: cream, keys: "#a9957e",
    stripe: keyboard(148, 65, 3, 4, "#a9957e", 6, 6) + rect(148, 60, 16, 2, red) }) +
    shape("M162 98h17l8 20h-28z", cream) + rect(165, 100, 11, 5, creamShade, 2)],
  nes: [consoleSystem, "#f48e87", rect(31, 39, 137, 50, "#d9d5d3", 4) +
    rect(31, 68, 137, 25, "#8b8991", 2) + rect(52, 49, 88, 15, "#a8a4aa", 2) +
    rect(142, 39, 10, 54, ink) + rect(46, 76, 15, 6, slot, 2) + dot(67, 79, 2, red)],
  snes: [consoleSystem, "#bdabff", consoleBody({ top: "#d3ceda", front: "#8b8499", light: violet }) +
    rect(44, 55, 13, 19, violet, 2) + rect(145, 54, 10, 18, violet, 2)],
  n64: [consoleSystem, "#9ea9f5", shape("M24 82l14-29 38-5 15-10h24l17 10 39 6 13 28-15 13H39z", "#555563") +
    rect(79, 48, 50, 7, slot, 2) + [52, 78, 123, 149].map(x => dot(x, 82, 7, ink)).join("") +
    rect(95, 80, 12, 6, blue, 2)],
  gb: [handheld, "#c6d488", handheldBody({ body: "#dedac9", glass: "#686779", tint: "#a3af63", rounded: 6 })],
  gbc: [handheld, "#c4afff", handheldBody({ body: "#9777c9", glass: "#4f456b", tint: "#adb87c", keys: ink })],
  gba: [handheld, "#a3a7ff", handheldBody({ body: "#8075bc", glass: "#514c82", tint: "#79baca", wide: true, keys: grey, rounded: 22 })],
  megadrive: [consoleSystem, "#ef9697", sega("#454454", "#282737", red, "disc") + rect(77, 59, 54, 5, slot, 1)],
  mastersystem: [consoleSystem, "#f5ac77", sega("#463e4b", ink, red) +
    shape("M37 70h127l3 4H35z", red) + rect(151, 48, 10, 6, red, 1)],
  gamegear: [handheld, "#82c9ec", handheldBody({ body: "#4b4b5d", glass: "#282938", tint: "#77acc7", wide: true, keys: grey, rounded: 18 })],
  sg1000: [consoleSystem, "#8eb9ff", sega("#d3d6d3", "#9b9eaa", blue) + rect(39, 50, 18, 24, "#597ea5", 3)],
  sega32x: [consoleSystem, "#db9fa8", sega("#333545", ink, red) +
    shape("M54 64l9-17h15l8-20h31l9 20h15l10 17z", "#555363") + rect(85, 32, 32, 6, slot, 1)],
  pce: [consoleSystem, "#f5ab99", rect(47, 39, 106, 57, "#dfd8d1", 7) +
    rect(47, 78, 106, 19, "#a9a1a6", 5) + rect(68, 58, 69, 6, slot, 2) + rect(61, 47, 8, 5, red, 1)],
  atari2600: [consoleSystem, "#e7b17c", sega("#37333b", "#9d664a", cream) +
    rect(34, 82, 130, 10, "#ac724c", 1) + keyboard(43, 70, 11, 1, "#8d8384", 11, 5)],
  atari7800: [consoleSystem, "#83e1d4", sega("#444550", "#9fa4b0", blue) + rect(46, 70, 108, 3, "#b3e0d2")],
  c64: [computer, "#e4bb8e", computerBody({ top: "#bca17e", keys: "#453a37" }) + rect(142, 58, 22, 3, red)],
  zxspectrum: [computer, "#f2ca82", computerBody({ top: "#3e404e", front: ink, keys: "#8f9097", small: true,
    stripe: shape("M132 90h6l13-15h-6z", red) + shape("M138 90h4l13-15h-4z", "#efb752") +
      shape("M142 90h4l13-15h-4z", "#73c997") + shape("M146 90h4l13-15h-4z", blue) })],
  wonderswan: [handheld, "#80d9c8", handheldBody({ body: "#bdc9c6", glass: "#667378", tint: "#b0b987", wide: true, rounded: 9, keys: ink }) +
    shape("M42 78h7v5h5v6h-5v5h-7v-5h-5v-6h5z", ink)],
  ngp: [handheld, "#9ed5f6", handheldBody({ body: "#7d9bbd", glass: "#284263", tint: "#a6c68e", wide: true, keys: "#483f68" })],
  vb: [consoleSystem, "#f78491", shape("M95 73h10l24 38h-12l-17-26-17 26H71z", grey) +
    shape("M42 45l23-17h70l23 17 5 28-15 8H52l-15-8z", red) +
    rect(59, 50, 82, 23, ink, 10) + rect(69, 55, 21, 11, "#a72c51", 5) + rect(110, 55, 21, 11, "#a72c51", 5)],
  doom: [arcade, "#ed9b77", rect(51, 26, 98, 77, "#a24b58", 5) +
    shape("M51 30l49 19 49-19v9l-49 24-49-24zm0 68 49-26 49 26v-9l-49-30-49 30z", "#ec9a83") +
    rect(81, 41, 10, 47, ink, 1) + rect(109, 41, 10, 47, ink, 1) + rect(81, 57, 38, 7, ink)],
  sgx: [consoleSystem, "#91c3ff", sega("#718093", "#4a5268", blue) + keyboard(42, 65, 12, 1, "#454d62", 10, 7)],
  zx81: [computer, "#c0c4e9", computerBody({ top: "#383945", front: ink, keys: "#777e90", small: true }) +
    rect(143, 57, 11, 3, red)],
  atari5200: [consoleSystem, "#9eb9e4", shape("M52 38h96l32 43-11 14H31L20 81z", "#3c3d4b") +
    rect(40, 78, 120, 12, "#acacb6", 1) + rect(70, 47, 60, 10, slot, 2)],
  lynx: [handheld, "#9bcacf", handheldBody({ body: "#6c707d", glass: "#383e50", tint: "#97b5aa", wide: true, rounded: 24, keys: red })],
  jaguar: [consoleSystem, "#f4908f", shape("M23 85l20-15 10-27 21-9h52l21 9 10 27 20 15-15 11H38z", "#51515e") +
    rect(71, 55, 59, 8, slot, 2) + rect(66, 82, 71, 4, red, 2)],
  coleco: [consoleSystem, "#edbc8d", sega("#423c42", "#a28867", "#f1d48e") +
    rect(35, 55, 22, 18, "#6a5d53", 2) + rect(145, 55, 21, 18, "#6a5d53", 2)],
  intv: [consoleSystem, "#e1c49a", sega("#b79e70", "#835f4f", "#f3d7a3") +
    keyboard(36, 48, 3, 4, "#665039", 7, 6) + keyboard(142, 48, 3, 4, "#665039", 7, 6)],
  c128: [computer, "#ddd0a2", computerBody({ top: cream, keys: "#918887" }) + keyboard(151, 64, 3, 4, "#918887", 5, 6)],
  vic20: [computer, "#edd3a7", computerBody({ top: "#dcc7a0", keys: "#6a483b", front: "#997d67" }) + rect(145, 56, 19, 3, blue)],
  plus4: [computer, "#91c7ee", computerBody({ top: "#565567", keys: "#767589", front: ink }) + rect(147, 59, 19, 3, violet)],
  pet: [computer, "#92dcb2", display(cream, "#64a181") + computerBody({ top: cream, keys: "#5d565f", small: true })],
  fds: [consoleSystem, "#f3a288", rect(37, 66, 127, 35, red, 5) + rect(48, 74, 105, 10, "#9a354b", 2) +
    shape("M54 39h92l9 28H45z", cream) + rect(78, 45, 45, 8, "#973c4d", 2)],
  nds: [handheld, "#9bc4ed", handheldBody({ body: "#a2a9c5", glass: "#4c5472", tint: "#87b6d7", flip: true })],
  psx: [consoleSystem, "#bdc6e5", sega("#c0bec9", "#858394", "#84bfab", "disc") + dot(49, 61, 7, grey)],
  saturn: [consoleSystem, "#a9a6ec", sega("#48465f", "#29263e", blue, "disc") + rect(46, 58, 12, 6, "#8a8aae", 2)],
  segacd: [consoleSystem, "#e4a7cb", rect(28, 69, 151, 34, "#716078", 4) + rect(96, 85, 69, 8, slot, 2) +
    shape("M32 65l11-23h87l17 23z", "#4b4058") + dot(96, 55, 12, ink)],
  pcecd: [consoleSystem, "#f0b0ac", rect(29, 51, 148, 49, "#b7a3a9", 7) +
    rect(36, 59, 68, 36, cream, 5) + rect(47, 67, 42, 7, ink, 2) + dot(137, 74, 21, "#d4c5ca")],
  pcfx: [consoleSystem, "#a9cadf", shape("M71 16h55l11 10v87H65V26z", cream) +
    rect(71, 28, 57, 57, "#c9bea8", 2) + rect(82, 49, 35, 8, ink, 1) + rect(79, 94, 26, 4, "#8d7f77", 1)],
  "3do": [consoleSystem, "#85c6ce", shape("M43 42h114l17 23v28H26V65z", "#595364") +
    rect(43, 69, 114, 14, slot, 2) + rect(47, 86, 18, 3, "#7bcfb4", 1)],
  arcade: [arcade, "#f3a37e", cabinet("#72536c", "#eca076", "#857ae4")],
  mame: [arcade, "#beadfb", cabinet("#4c567b", "#a58dea", "#7fcbd2")],
  dos: [computer, "#a2d7b1", display(cream, "#6b9d88") +
    rect(49, 69, 112, 20, "#b7a38b", 2) + rect(123, 75, 26, 5, ink, 1) +
    shape("M43 92h118l13 15H30z", cream) + keyboard(49, 94, 14, 2, "#8f807e", 8, 5)],
  psp: [handheld, "#a2aee1", handheldBody({ body: "#55566c", glass: "#272938", tint: "#7f9ccd", wide: true, rounded: 26, keys: grey }) +
    dot(43, 83, 6, "#797686")],
  "3ds": [handheld, "#eaa0af", handheldBody({ body: "#ba5e75", glass: "#592f49", tint: "#9aafcc", flip: true }) +
    rect(61, 68, 78, 5, "#e99bab", 1)],
};

function artwork(system) {
  const [, accent, drawing] = art[system.id] || [consoleSystem, "#bbbcf4", consoleBody({ top: grey })];
  return `<div class="system-art" style="--system-accent:${accent}">
    <svg viewBox="0 0 200 128" aria-hidden="true" focusable="false">
      <ellipse cx="100" cy="104" rx="75" ry="10" fill="#12111d66"/>
      ${drawing}
    </svg>
  </div>`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(className, label, action) {
  const node = element("button", className, label);
  node.type = "button";
  node.onclick = action;
  return node;
}

function setupPanel(system) {
  const panel = element("div", "catalogue-setup");
  const prefix = "REPLAY_" + system.id.toUpperCase();
  const heading = element("h3", "", system.name + " library setup");
  heading.tabIndex = -1;
  const code = element("pre", "");
  code.textContent = `export ${prefix}_DIR=/mnt/games/${system.id}
export ${prefix}_INDEX=/var/lib/rasterplay/${system.id}.json
node scan.mjs ${system.id}`;
  const action = button("system-browse", "Add library", async () => {
    (await import("./manage.mjs")).openManager(system.id);
  });
  const instructions = element("details", "");
  instructions.append(element("summary", "", "Manual server setup"));
  panel.append(heading, element("p", "", "Choose a shared folder for this system. Subfolders are included."), action, instructions);
  instructions.append(
    element("p", "", "Run these commands from the RasterPlay directory on the server. Replace the example paths with your read-only game folder and an index file in an existing writable directory outside the game folder."),
    code,
    element("p", "", "Use the same variables in the server or container environment. Restart RasterPlay when adding a library and reload this page. For an existing library, rerun the scan to refresh its index."),
    element("p", "", "Playable files: " + system.formats.map(format => "." + format).join(", ") + "."),
  );
  if (emulatorSystems.has(system.id))
    panel.append(element("p", "", "If the core is missing, run uv run tools/install-cores.py on the server and restart RasterPlay."));
  if (system.bios?.length)
    panel.append(element("p", "", "Firmware: " + system.bios.map(bios => bios.name + (bios.optional ? " (optional)" : "")).join(", ") + ". Add firmware under Settings → Emulators."));
  if (system.threads)
    panel.append(element("p", "", "This emulator requires browser isolation. Use localhost or HTTPS with the RasterPlay isolation headers."));
  return { panel, heading };
}

function libraryLabel(system, summary) {
  const count = system.id === "amiga" ? summary?.games : summary?.disks;
  if (!Number.isInteger(count)) return summary === undefined ? "Checking library…" : "Library index unavailable";
  const noun = system.id === "cpc" ? "disk" : "game";
  return count.toLocaleString("en-AU") + " " + noun + (count === 1 ? "" : "s") + " indexed";
}

export function createCatalogue({ browseLibrary, chooseFile, installed }) {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/catalogue.css";
  document.head.append(css);

  const dialog = element("dialog", "systems-catalogue");
  dialog.id = "systems-catalogue";
  dialog.setAttribute("aria-labelledby", "catalogue-title");
  const title = element("h2", "", "All systems");
  title.id = "catalogue-title";
  const search = element("input", "catalogue-query");
  search.type = "search";
  search.placeholder = "Search systems…";
  search.setAttribute("aria-label", "Search systems");
  search.autocomplete = "off";
  const filter = element("select", "catalogue-filter");
  filter.setAttribute("aria-label", "Filter systems");
  filter.add(new Option("All systems", "all"));
  filter.add(new Option("Connected libraries", "connected"));
  filter.add(new Option("Installed cores", "installed"));
  const close = button("catalogue-close", "×", () => dialog.close());
  close.setAttribute("aria-label", "Close systems catalogue");
  const header = element("div", "catalogue-header");
  header.append(title, close);
  const controls = element("div", "catalogue-controls");
  controls.append(search, filter);
  const list = element("ul", "catalogue-grid");
  const contents = element("div", "catalogue-contents");
  const setup = element("section", "catalogue-setup-view");
  setup.hidden = true;
  const status = element("p", "catalogue-status");
  status.setAttribute("role", "status");
  contents.append(status, list);
  dialog.append(header, controls, contents, setup);
  document.body.append(dialog);
  const trigger = button("catalogue-trigger", "All systems", () => {
    dialog.showModal();
    search.focus();
  });
  trigger.id = "show-catalogue";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-controls", dialog.id);
  trigger.insertAdjacentHTML("afterbegin", '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 2h6v6H2zM12 2h6v6h-6zM2 12h6v6H2zM12 12h6v6h-6z"/></svg>');
  document.querySelector("#system").after(trigger);

  let libraryIds;
  let installedCores;
  const summaries = new Map();
  const cards = systems.map(system => {
    const card = element("li", "system-card");
    card.dataset.system = system.id;
    card.insertAdjacentHTML("afterbegin", artwork(system));
    const group = art[system.id]?.[0] || consoleSystem;
    const body = element("div", "system-card-body");
    const meta = element("div", "system-meta");
    const core = element("p", "system-core");
    const library = element("p", "system-library");
    meta.append(core, library);
    const actions = element("div", "system-actions");
    const browse = button("system-browse", "Browse library", () => {
      dialog.close();
      browseLibrary(system.id);
    });
    browse.setAttribute("aria-label", "Browse " + system.name + " library");
    const local = button("system-local", "Choose file", () => {
      dialog.close();
      chooseFile(system.id);
    });
    local.setAttribute("aria-label", "Choose " + system.name + " file");
    const info = button("system-setup", "Library setup", () => {
      const { panel, heading } = setupPanel(system);
      const back = button("system-back", "← Back to systems", () => {
        hideSetup();
        info.focus();
      });
      setup.replaceChildren(back, panel);
      contents.hidden = controls.hidden = true;
      setup.hidden = false;
      setup.scrollTop = 0;
      heading.focus();
    });
    info.setAttribute("aria-label", system.name + " library setup");
    actions.append(browse, local, info);
    body.append(element("p", "system-category", group), element("h3", "", system.name), meta, actions);
    card.append(body);
    list.append(card);
    return { system, group, card, core, library, browse, local };
  });

  function hideSetup() {
    setup.hidden = true;
    setup.replaceChildren();
    contents.hidden = controls.hidden = false;
  }

  function update() {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    let visible = 0;
    for (const item of cards) {
      const { system, group, card, core, library, browse, local } = item;
      const connected = libraryIds?.includes(system.id);
      const builtIn = !emulatorSystems.has(system.id);
      const ready = builtIn || installedCores?.has(system.core);
      const summary = summaries.get(system.id);
      const coreState = ready ? "Installed" : installedCores ? "Core pack required" : installedCores === null ? "Core status unavailable" : "Checking core…";
      core.textContent = system.core + " · " + coreState;
      core.dataset.installed = ready ? "true" : "false";
      library.textContent = connected ? libraryLabel(system, summary)
        : libraryIds ? "No connected library"
        : libraryIds === null ? "Library status unavailable" : "Checking libraries…";
      browse.hidden = !connected;
      local.disabled = (!ready && installedCores !== null) || (system.threads && !window.crossOriginIsolated);
      local.title = system.threads && !window.crossOriginIsolated ?
        "Requires an isolated browser context" : local.disabled ? coreState : "";
      const haystack = [system.name, system.label, system.id, group, system.core,
        ...system.formats].join(" ").toLowerCase();
      card.hidden = (filter.value === "connected" && !connected) ||
        (filter.value === "installed" && !ready) || !words.every(word => haystack.includes(word));
      if (!card.hidden) visible++;
    }
    status.textContent = visible ? visible + (visible === 1 ? " system" : " systems")
      : filter.value === "connected" && libraryIds === undefined ? "Checking libraries…"
      : filter.value === "connected" && libraryIds === null ? "Couldn’t check connected libraries."
      : filter.value === "connected" && !libraryIds.length ? "No libraries are connected."
      : "No systems match your search.";
  }

  search.oninput = filter.onchange = update;
  search.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    hideSetup();
    if (dialog.contains(document.activeElement) || document.activeElement === document.body)
      trigger.focus({ preventScroll: true });
  });
  installed.then(cores => {
    installedCores = cores;
    update();
  });
  update();
  return {
    async setLibraries(ids) {
      libraryIds = ids;
      if (ids?.length === 0 && !document.querySelector("#add-library")) {
        const add = button("catalogue-trigger", "Add library", async () => {
          (await import("./manage.mjs")).openManager();
        });
        add.id = "add-library";
        document.querySelector("#personal").append(add);
      }
      // Keep connected libraries at the front while retaining alphabetical order within each group.
      if (ids?.length) {
        const connected = cards.filter(item => ids.includes(item.system.id));
        list.prepend(...connected.map(item => item.card));
      }
      update();
      await Promise.all((ids ?? []).map(async id => {
        try {
          const response = await fetch("/api/" + id + "/summary", { signal: AbortSignal.timeout(12000) });
          if (!response.ok) throw Error();
          summaries.set(id, await response.json());
        } catch {
          summaries.set(id, null);
        }
        update();
      }));
    },
  };
}
