import { emulatorSystems } from "./systems.mjs";
import {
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
} from "./settings-ui.mjs";
import {
  getPreferences,
  amigaProfile,
  amigaOptionKeys,
  updatePreferences,
  playerId,
  players,
  updatePlayers,
  profileKey,
  selectedCore,
  keyLabel,
  validKey,
  validated,
  defaultKeys,
} from "./preferences.mjs";
import { landscape } from "./art.mjs";
import { artKinds, mountArtManager } from "./art-manager.mjs";
import {
  addKickstart,
  findKickstarts,
  kickstartById,
  kickstartLabel,
  kickstartSearchError,
  listKickstarts,
  removeKickstart,
  replaceKickstart,
} from "./kickstart.mjs";

const $ = (selector) => document.querySelector(selector);
const form = $("#edit"),
  dlg = $("dialog");
const pages = {
  library: ["Library", "Game library"],
  emulator: ["Emulators", "Emulators"],
  firmware: ["BIOS files", "BIOS files"],
  art: ["Artwork", "Artwork"],
  users: ["Players", "Players"],
  server: ["Server", "Server status"],
  appearance: ["Appearance", "Appearance"],
  controls: ["Controls", "Controls"],
  setup: ["Setup", "Quick setup"],
};
const names = {
  cpc: "Amstrad CPC",
  amiga: "Amiga",
  ...Object.fromEntries(
    [...emulatorSystems.values()].map((info) => [info.id, info.name]),
  ),
};
const startupName = (system) => system === "all" ? "All systems" : names[system];
const platforms = { cpc: "Amstrad CPC", amiga: "Amiga", other: "Other systems" };
const labels = {
  view: { shelf: "Shelf", list: "List", spotlight: "Spotlight" },
  density: { compact: "Compact", comfortable: "Comfortable", large: "Large" },
  start: {
    disks: "All games",
    all: "All files",
    favourites: "Favourites",
    recent: "Recent",
  },
  chip: { auto: "Automatic", 1: "512 KB", 2: "1 MB", 4: "2 MB" },
  amigaModel: {
    auto: "Automatic",
    A500: "Amiga 500",
    A500PLUS: "Amiga 500+",
    A600: "Amiga 600",
    A1200: "Amiga 1200",
    A4000: "Amiga 4000",
  },
  speed: { 100: "1×", 200: "2×", 400: "4×", 800: "8×" },
  amigaVideo: {
    "PAL auto": "Automatic PAL",
    "NTSC auto": "Automatic NTSC",
    PAL: "PAL (50 Hz)",
    NTSC: "NTSC (60 Hz)",
  },
  amigaCpuModel: {
    auto: "Automatic",
    "68000": "Motorola 68000",
    "68010": "Motorola 68010",
    "68020": "Motorola 68020",
    "68030": "Motorola 68030",
    "68040": "Motorola 68040",
    "68060": "Motorola 68060",
  },
  amigaCpuCompatibility: {
    normal: "Normal",
    compatible: "More compatible",
    memory: "Cycle-exact (DMA/memory)",
    exact: "Cycle-exact (full)",
  },
  amigaImmediateBlits: {
    waiting: "Wait for blitter",
    false: "Disabled",
    immediate: "Immediate blitter",
  },
  amigaCollision: {
    none: "None",
    sprites: "Sprites only",
    playfields: "Sprites and playfields",
    full: "Full",
  },
  cpcStart: {
    auto: "Auto-detect",
    ask: "Always ask",
    catalogue: "Disk catalogue",
  },
  cpcVideoMode: { hd: "Sharp (HD)", tv: "CRT (TV)" },
};
const shortcuts = {
  search: "Search the library",
  left: "Previous Spotlight game",
  right: "Next Spotlight game",
  play: "Play Spotlight selection",
};
const sections = {
  library,
  appearance,
  emulator,
  firmware,
  art,
  users,
  server,
  controls,
  setup,
};
let s = getPreferences(),
  page,
  artManager,
  artCoverageRevision = 0,
  systems = [],
  catalog = {},
  unavailable = false,
  platform = "amiga",
  timeout,
  bind,
  queryController,
  loading = false,
  step = 0,
  draft,
  revision = 0,
  kickstarts = [],
  damagedKickstarts = [],
  kickstartError = "",
  kickstartsShared = false,
  kickstartLoading = false,
  kickstartRevision = 0,
  kickstartFileOperation = 0,
  gameRevision = 0,
  modalGeneration = 0,
  kickstartFileMode = { action: "add" };
const active = () =>
  players().list.find((p) => p.id === playerId) ?? { name: "Player" };
const ids = () => systems.filter((k) => catalog[k]);
const total = () => ids().reduce((n, k) => n + catalog[k].files, 0);
const input = (key, title, options = labels[key], selected = s[key]) =>
  `<select name="${key}" aria-label="${clean(title)}" data-key="${key}">${Object.entries(
    options,
  )
    .map(
      ([k, v]) =>
        `<option value="${k}" ${selected === k ? "selected" : ""}>${clean(v)}</option>`,
    )
    .join("")}</select>`;
const choice = (key, title, note, options, value) =>
  row(title, note, input(key, title, options, value));
const firmwareOptions = (includeInherit, selected) => {
  const options = {};
  if (includeInherit) options.inherit = "Use system default";
  options.auto = "Automatic";
  options.aros = "AROS (built in)";
  for (const rom of kickstarts) options[rom.id] = kickstartLabel(rom);
  const known = kickstartById(selected);
  if (known && !options[selected])
    options[selected] = kickstartLabel(known) + " · not in library";
  return options;
};
const firmwareName = (choice) =>
  choice === "auto"
    ? "Automatic"
    : choice === "aros"
      ? "AROS"
      : kickstartLabel(kickstartById(choice));
const inheritOptions = (options) => ({
  inherit: "Use system default",
  ...options,
});
const shortId = (id) =>
  id.length > 12 ? id.slice(0, 8) + "…" + id.slice(-4) : id;
const toggle = (key, title, note) =>
  row(
    title,
    note,
    `<label class="switch"><input type="checkbox" role="switch" aria-label="${clean(title)}" data-key="${key}" ${s[key] ? "checked" : ""}><span></span></label>`,
  );
const slider = (key, title, note, min, max, step, suffix = "") => {
  const value = `${s[key]}${suffix}`;
  return row(
    title,
    note,
    `<div class="range"><input id="setting-${key}" type="range" min="${min}" max="${max}" step="${step}" value="${s[key]}" aria-label="${clean(title)}" aria-valuetext="${value}" data-key="${key}" data-suffix="${suffix}"><output for="setting-${key}">${value}</output></div>`,
  );
};
const numberField = (key, title, note, min, max, step = 1, unit = "") => {
  const value = `${s[key]} ${unit}`.trim();
  return row(
    title,
    note,
    `<label class="number"><input type="number" inputmode="numeric" min="${min}" max="${max}" step="${step}" value="${s[key]}" aria-label="${clean(title)}" aria-valuetext="${value}" data-key="${key}" data-unit="${unit}"><span>${unit}</span></label>`,
  );
};
const banner = (note) =>
  `<div class="banner"><canvas aria-hidden="true"></canvas><div><h1 tabindex="-1">${pages[page][1]}</h1><p>${note}</p></div></div>`;
const date = (value) =>
  !value
    ? "date unknown"
    : new Date(value).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
const refresh = () => btn("refresh", loading ? "Checking…" : "Refresh", "scan");
const missing = () =>
  unavailable
    ? '<div class="warning">Couldn’t reach the library. Check the server and reload this page.</div>'
    : !systems.length
      ? box(
          '<div class="empty">No library configured. You can still open a game file from this computer.</div>',
        )
      : "";
const startupOptions = () => ["all", ...systems];
const startupSystem = () =>
  systems.includes(s.system) ? s.system : "all";
function notify(msg, error = false) {
  clearTimeout(timeout);
  const toast = $("#toast");
  toast.classList.toggle("error", error);
  toast.innerHTML = msg
    ? icon(error ? "info" : "check") +
      "<span>" +
      clean(msg) +
      "</span>" +
      btn("dismiss", "", "close", "square", "Dismiss")
    : "";
  // Leave time to read a long result, such as a folder of ROMs.
  if (msg && !error)
    timeout = setTimeout(() => notify(""), Math.max(3000, msg.length * 50));
}
async function save(update) {
  const ok = await updatePreferences(update);
  s = getPreferences();
  if (!ok) {
    notify(
      "Could not save to browser storage. Check available space and site permissions.",
      true,
    );
    return false;
  }
  notify("Saved for " + active().name + ".");
  return true;
}
async function api(path, signal) {
  const res = await fetch("/api/" + path, { signal, cache: "no-store" });
  if (!res.ok) throw Error("Request failed");
  return res.json();
}
async function load() {
  if (loading) return;
  loading = true;
  const button = $('[data-do="refresh"]');
  if (button) {
    button.disabled = true;
    button.textContent = "Checking…";
  }
  try {
    const data = await api("systems", AbortSignal.timeout(10000));
    systems = data.filter((k) => Object.hasOwn(names, k));
    const results = await Promise.all(
      systems.map(async (k) => {
        try {
          return [k, await api(k + "/summary", AbortSignal.timeout(20000))];
        } catch {
          return [k, null];
        }
      }),
    );
    catalog = Object.fromEntries(results);
    unavailable = false;
  } catch {
    systems = [];
    catalog = {};
    unavailable = true;
  }
  loading = false;
}
function library() {
  const count = ids().length;
  const available = count === systems.length;
  return (
    banner(
      count
        ? `${num(total())} indexed files · ${count} system${count === 1 ? "" : "s"}${available ? "" : " available"}`
        : "Browse your games and local disks.",
    ) +
    box(row("Shared libraries", "Connect a system folder, organise files or scan for new games.",
      btn("manage", systems.length ? "Manage libraries" : "Add library", "", "primary"))) +
    heading("Connected systems", refresh()) +
    missing() +
    (systems.length
      ? box(
          ...systems.map((k) => {
            const info = catalog[k];
            return `<div class="row">${machine(k)}${copy(names[k], info ? "Indexed " + date(info.scannedAt) : "Index unavailable")}${info ? `<div class="nums"><strong>${num(info.files)}</strong><small>files</small></div>${more("details-" + k, names[k] + " index details")}` : pill("Offline")}</div>`;
          }),
        )
      : "") +
    hint(
      "Refresh checks the latest index. Use Manage libraries to scan folders.",
    ) +
    heading("Library preferences") +
    box(
      systems.length
        ? choice(
            "system",
            "Start with",
            "Choose the library shown on launch.",
            Object.fromEntries(startupOptions().map((k) => [k, startupName(k)])),
            startupSystem(),
          )
        : "",
      choice(
        "start",
        "Open on",
        "Choose what to see first.",
        Object.fromEntries(
          Object.entries(labels.start).filter(
            ([k]) => k !== "recent" || s.history,
          ),
        ),
      ),
      toggle(
        "groupDisks",
        "Group multi-disk games",
        "Stack disk sides under Versions. Load complete Amiga sets together for disk switching.",
      ),
      toggle(
        "history",
        "Remember recent games",
        "Keep the last 30 launches per system for this player.",
      ),
    ) +
    heading("Recent games") +
    box(
      row(
        "Clear history",
        "Remove this player’s recent games on this browser.",
        btn("clear", "Clear recent"),
      ),
    )
  );
}
function tiles(selected, action) {
  return `<div class="tiles">${Object.entries(labels.view)
    .map(
      ([k, v]) =>
        `<button class="tile ${k === selected ? "selected" : ""}" aria-pressed="${k === selected}" data-do="${action}-${k}">${mini(v)}<span class="between">${v}${selected === k ? icon("check") : ""}</span></button>`,
    )
    .join("")}</div>`;
}
function appearance() {
  return (
    banner("Make the library yours.") +
    heading("Library view") +
    tiles(s.view, "view") +
    heading("Browsing") +
    box(
      choice("density", "Game size", "Choose how much fits on screen."),
      toggle(
        "filenames",
        "Show original filenames",
        "Tell different editions of a game apart.",
      ),
    ) +
    hint("Switching views in the library also updates this preference.")
  );
}
function showNav() {
  const group = (title, keys) =>
    `<div class="group"><div class="caps">${title}</div>${keys.map((k) => `<a href="#${k}" ${page === k ? 'class="active" aria-current="page"' : ""}>${icon(k)}${pages[k][0]}</a>`).join("")}</div>`;
  $("nav").innerHTML =
    group("Library & system", [
      "library",
      "emulator",
      "firmware",
      "art",
      "users",
      "server",
    ]) +
    group("My preferences", ["appearance", "controls"]) +
    group("Get started", ["setup"]);
  const player = active();
  $(".avatar").textContent = Array.from(player.name)[0].toUpperCase();
  $(".username").textContent = player.name;
  $(".id").title = "Switch player · " + player.name;
}
function render(focus = false) {
  revision++;
  queryController?.abort();
  artManager?.dispose();
  artManager = undefined;
  const a = document.activeElement,
    keep = a?.dataset.do,
    field = a?.dataset.key;
  showNav();
  document.title = pages[page][1] + " · RasterPlay";
  $("#page").innerHTML = sections[page]();
  if (page === "art")
    artManager = mountArtManager(
      $("#art-manager"),
      $("#art-correction"),
      Object.fromEntries(ids().map((system) => [system, names[system]])),
      updateArtworkCoverage,
      getArtworkGame,
    );
  if (page === "firmware")
    showFirmware($("#firmware-library"), emulatorSystems, notify);
  landscape($("canvas"));
  if (page === "emulator")
    for (const button of document.querySelectorAll(".seg button"))
      button.setAttribute("aria-pressed", button.classList.contains("active"));
  if (focus) {
    $("h1").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } else if (keep || field)
    [...document.querySelectorAll("#page [data-do],#page [data-key]")]
      .find((el) => (keep ? el.dataset.do === keep : el.dataset.key === field))
      ?.focus({ preventScroll: true });
}
function route() {
  const request = ++gameRevision;
  if (dlg.open) dlg.close();
  queryController?.abort();
  const fragment = location.hash.slice(1);
  const id = /^amiga\/([0-9a-f]{32})$/.exec(fragment)?.[1];
  const picture = /^art\/([a-z0-9]{1,20})\/([0-9a-f]{32})$/.exec(fragment);
  page = id
    ? "emulator"
    : picture ? "art" : Object.hasOwn(pages, fragment)
      ? fragment
      : "library";
  if (
    loading &&
    ["library", "art", "server", "setup", "emulator"].includes(page)
  ) {
    artManager?.dispose();
    artManager = undefined;
    showNav();
    $("#page").innerHTML = '<p role="status">Checking library indexes…</p>';
    return;
  }
  if (page === "setup") {
    step = 0;
    draft = {
      ...s,
      system: startupSystem(),
    };
  }
  if (id) platform = "amiga";
  notify("");
  render(true);
  if (id) loadGame(id, request);
  if (picture) {
    const [, system, game] = picture;
    const manager = artManager;
    getArtworkGame(system, game)
      .then((item) => { if (manager === artManager) manager?.openGame(system, item); })
      .catch(() => { if (manager === artManager) notify("That game isn’t available. Find it below instead."); });
  }
}
function modal(title, content, label = "Done", apply) {
  const generation = ++modalGeneration;
  form.innerHTML = `<div class="head"><h2 id="dialog-title">${clean(title)}</h2>${btn("cancel", "", "close", "square", "Close")}</div>${content}<p class="fail" role="alert"></p><div class="actions">${apply ? btn("cancel", "Cancel") : ""}<button type="submit" class="primary">${label}</button></div>`;
  const ownsDialog = () => generation === modalGeneration && dlg.open;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!apply) {
      if (ownsDialog()) dlg.close();
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const message = await apply(new FormData(form));
      // Escape or a newer dialog may have taken ownership while the async
      // Kickstart operation was in flight.
      if (!ownsDialog()) return;
      if (message) {
        form.querySelector(".fail").textContent = message;
        return;
      }
      dlg.close();
      render();
    } catch (error) {
      if (!ownsDialog()) return;
      form.querySelector(".fail").textContent =
        error?.message || "The change could not be saved.";
    } finally {
      if (generation === modalGeneration) submit.disabled = false;
    }
  };
  dlg.showModal();
}
function details(k) {
  const data = catalog[k];
  modal(
    names[k],
    box(
      row("Indexed files", "", num(data.files)),
      row(
        k === "amiga" ? "Game listings" : k === "cpc" ? "CPC disks" : "Games",
        "",
        num(data.games ?? data.disks),
      ),
      row(
        "Scan time",
        "",
        Number.isFinite(data.durationMs)
          ? (data.durationMs / 1000).toFixed(1) + " s"
          : "Unknown",
      ),
    ) +
      heading("Formats") +
      box(
        ...Object.entries(data.formats).map(([name, n]) =>
          row(clean(name.toUpperCase()), "", num(n)),
        ),
      ) +
      hint(
        "Counts include variants. The player checks disk compatibility on launch.",
      ),
  );
}

async function refreshKickstarts(message = "") {
  const token = ++kickstartRevision;
  kickstartLoading = true;
  try {
    const result = await listKickstarts();
    if (token !== kickstartRevision) return;
    kickstarts = result.roms;
    damagedKickstarts = result.damaged;
    kickstartsShared = result.enabled;
    kickstartError = "";
  } catch (error) {
    if (token !== kickstartRevision) return;
    kickstarts = [];
    damagedKickstarts = [];
    kickstartError =
      error?.message ||
      "The Kickstart library could not be read. AROS is still available.";
  } finally {
    if (token === kickstartRevision) kickstartLoading = false;
  }
  if (page === "emulator" && !loading && !dlg.open && $("#page h1")) render();
  if (message) notify(message);
}

function kickstartLibrary() {
  const selected = s.amigaKickstart;
  const selectedRom = kickstarts.find((rom) => rom.id === selected);
  const selectedDamaged = damagedKickstarts.some(
    (rom) => rom.id === selected,
  );
  const selectedMissing = !!kickstartById(selected) && !selectedRom;
  const unshared = kickstartsShared
    ? kickstarts.filter((rom) => !rom.shared).length
    : 0;
  const entries = kickstarts.map((rom) => {
    const current = rom.id === selected;
    return `<div class="kickstart-entry" data-kickstart-id="${clean(rom.id)}">${row(
      clean(kickstartLabel(rom)),
      clean(
        [
          rom.filename,
          "Revision " + rom.revision,
          kickstartsShared && !rom.shared ? "Only in this browser" : "",
          rom.addedAt ? "Added " + date(rom.addedAt) : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
      `<div class="actions kickstart-actions">${
        current
          ? pill("Default")
          : btn("kickstart-select-" + rom.id, "Use as default")
      }${btn("kickstart-replace-" + rom.id, "Replace")}${btn(
        "kickstart-remove-" + rom.id,
        "Remove",
      )}</div>`,
    )}</div>`;
  });
  const damaged = damagedKickstarts.map((rom, index) => {
    const known = kickstartById(rom.id);
    return `<div class="kickstart-entry" data-kickstart-id="${clean(rom.id)}">${row(
      clean(known ? kickstartLabel(known) : "Unrecognised stored ROM"),
      clean(
        [
          rom.filename || shortId(rom.id),
          "Failed its integrity check; replace or remove it.",
        ].join(" · "),
      ),
      `<div class="actions kickstart-actions">${btn(
        "kickstart-repair-" + index,
        "Replace",
      )}${btn("kickstart-discard-" + index, "Remove")}</div>`,
    )}</div>`;
  });
  return (
    heading(
      "Kickstart library",
      '<div class="actions">' +
        btn("kickstart-add", "Add Kickstart…", "plus") +
        ("webkitdirectory" in HTMLInputElement.prototype
          ? btn("kickstart-folder", "Add a folder…")
          : "") +
        "</div>",
    ) +
    (kickstartError
      ? `<div class="warning">${clean(kickstartError)}</div>`
      : "") +
    (selectedMissing && !kickstartError
      ? `<div class="warning">${
          selectedDamaged
            ? "The selected Kickstart failed its integrity check. Replace it or choose Automatic."
            : "The selected Kickstart is not in the library. Add it again or choose Automatic."
        }</div>`
      : "") +
    (unshared
      ? `<div class="warning">${
          unshared === 1 ? "One ROM is" : num(unshared) + " ROMs are"
        } only in this browser. ${btn(
          "kickstart-share",
          "Share with all devices",
        )}</div>`
      : "") +
    `<div id="kickstart-library"><div id="kickstart-status" role="status">${
      kickstartLoading
        ? "Checking the Kickstart library…"
        : kickstarts.length + damaged.length
          ? (kickstartsShared
              ? "ROMs on this server work on every device."
              : "ROMs are stored only in this browser and shared by all players.") +
            " Selection belongs to " +
            clean(active().name) +
            "."
          : "No Kickstarts stored. AROS remains available."
    }</div>${box(
      ...(entries.length || damaged.length
        ? [...entries, ...damaged]
        : [
            `<div class="empty">Add your own Commodore Kickstart ROMs, or a folder of them. They are checked by content, not filename.</div>`,
          ]),
    )}</div>` +
    '<input type="file" id="kickstart-file" accept=".rom,.bin,.A500,.A600,.A1200,.A4000,.zip,.key" multiple hidden />' +
    '<input type="file" id="kickstart-folder" webkitdirectory hidden />' +
    hint(
      (kickstartsShared
        ? "Your browser may ask to “upload” the folder. Only recognised ROMs are sent, and only to this RasterPlay server. Anyone who can open this site can use, copy or remove them. "
        : "Your browser may ask to “upload” the folder. The files are only read here and never leave this browser. ") +
        "ZIPs work too. For Amiga Forever ROMs, include rom.key.",
    ) +
    hint(
      "Supported: nine known Commodore A500, A500+, A600, A1200 and A4000 dumps. Replacing or removing a ROM updates every player’s selection; removing one returns affected players to Automatic. No firmware is supplied.",
    )
  );
}

function platformSwitch() {
  return `<div class="seg" role="group" aria-label="Choose emulator">${Object.keys(
    platforms,
  )
    .map((k) =>
      btn("platform-" + k, platforms[k], "", platform === k ? "active" : ""),
    )
    .join("")}</div>`;
}
let installedCores;
function coreControl(info) {
  const options = [info.core, ...info.alternatives];
  const installed = core => !installedCores || installedCores.has(core);
  if (options.length === 1)
    return pill(!installed(info.core) ? "Pack required" : info.threads ? "Experimental" : "Installed");
  return `<select data-core="${info.id}" aria-label="Emulator for ${clean(info.name)}">` +
    options.map(core =>
      `<option value="${core}"${selectedCore(info) === core ? " selected" : ""}${installed(core) ? "" : " disabled"}>${core}${installed(core) ? "" : " (pack required)"}</option>`
    ).join("") + "</select>";
}

function otherSystems() {
  return (
    '<p class="firmware-link"><a href="#firmware">Manage BIOS files</a></p>' +
    hint("Choose a different emulator if a game fails. Choices apply to this player on the next launch. Saves and states can differ between emulators. Install the optional pack on the server to unlock unavailable choices.") +
    box(
      ...[...emulatorSystems.values()].map((info) =>
        row(
          info.name,
          "EmulatorJS · " +
            "Default " + info.core +
            " · " +
            [...info.extensions, ...(info.zip ? ["zip"] : [])]
              .map((ext) => ext.toUpperCase())
              .join(", "),
          coreControl(info),
        ),
      ),
    ) +
    hint(
      "These systems use their emulator’s defaults. Open the emulator menu below a running game to remap controls, change video options or save and load states. Saves stay in this browser. A system appears in the library when the server has a folder for it; otherwise use Choose file on the home page.",
    )
  );
}
function firmware() {
  return (
    banner(
      "Import your own BIOS files for systems that use them. They’re shared by players in this browser and never uploaded.",
    ) +
    '<div id="firmware-library"><p role="status">Checking BIOS files…</p></div>'
  );
}
function emulator() {
  if (platform === "other")
    return (
      banner("Set launch defaults for this player.") +
      heading("System", platformSwitch()) +
      otherSystems()
    );
  const amiga = platform === "amiga";
  const custom = Object.entries(s.overrides);
  return (
    banner("Set launch defaults for this player.") +
    heading("System", platformSwitch()) +
    box(
      `<div class="row">${machine(platform)}${copy(amiga ? "EmulatorJS · PUAE" : "RVMPlayer · CPC 6128", amiga ? "ADF, DMS, HDF" : "DSK")}<span class="badge">Built in</span></div>`,
      ...(amiga
        ? [
            choice(
              "amigaModel",
              "Amiga model",
              "Games tagged AGA or A1200 use Automatic unless customised below.",
            ),
            choice(
              "chip",
              "Chip RAM",
              "Applies to games without a hardware tag or override.",
            ),
            choice(
              "speed",
              "Floppy speed",
              "Lower the speed for timing-sensitive disks.",
            ),
            choice(
              "amigaVideo",
              "Video standard",
              "Automatic choices can follow region tags in filenames.",
            ),
            choice(
              "amigaCpuModel",
              "CPU model",
              "Automatic uses the selected Amiga model’s processor.",
            ),
            choice(
              "amigaCpuCompatibility",
              "CPU compatibility",
              "More cycle-exact options can help timing-sensitive games but cost speed.",
            ),
            choice(
              "amigaImmediateBlits",
              "Blitter timing",
              "Wait for blitter is the compatibility default.",
            ),
            choice(
              "amigaCollision",
              "Collision detection",
              "Sprites and playfields is the compatibility default.",
            ),
            choice(
              "amigaKickstart",
              "Default firmware",
              "Automatic picks the best Kickstart in your library for each game, or AROS if none suits. A game’s own setting comes first.",
              firmwareOptions(false, s.amigaKickstart),
              s.amigaKickstart,
            ),
          ]
        : [
            choice(
              "cpcStart",
              "Startup program",
              "Auto-detect asks when several programs could start the disk.",
            ),
            choice(
              "cpcVideoMode",
              "Starting picture",
              "Choose sharp pixels or RVMPlayer’s CRT/TV effect.",
            ),
            slider(
              "cpcVolume",
              "Starting volume",
              "The in-game volume controls can still change it for this session.",
              0,
              100,
              1,
              "%",
            ),
            toggle(
              "cpcShowVideo",
              "Picture button",
              "Show the HD/TV switch in the player toolbar.",
            ),
            toggle(
              "cpcShowPause",
              "Pause button",
              "Show pause and resume in the player toolbar.",
            ),
            toggle(
              "cpcShowVolume",
              "Volume controls",
              "Show mute and the volume slider in the player toolbar.",
            ),
          ]),
    ) +
    (amiga
      ? kickstartLibrary() +
        heading("Per-game settings", pill(num(custom.length) + " saved")) +
        (custom.length
          ? box(
              ...custom.map(([id, o]) =>
                row(
                  clean(o.name),
                  clean(
                    [
                      labels.amigaModel[o.model],
                      labels.chip[o.chip] + " RAM",
                      labels.speed[o.speed],
                      o.kickstart
                        ? firmwareName(o.kickstart)
                        : "",
                      amigaOptionKeys.some((key) => o[key])
                        ? "custom video/CPU"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  ),
                  btn("game-" + id, "Edit", "edit"),
                ),
              ),
            )
          : "") +
        (catalog.amiga
          ? finder(
              "Find an Amiga game",
              "Search by title to customise a specific release.",
            )
          : "") +
        hint(
          "Restart an open game to apply changes. The Nemesis release of 1st Division Manager gets 2 MB by default and can still stall with AROS.",
        )
      : heading("Advanced loading") +
        box(
          numberField(
            "cpcDelayInitial",
            "Command delay",
            "Frames RVMPlayer runs before typing the launch command.",
            1,
            1000,
            1,
            "frames",
          ),
          numberField(
            "cpcWarpFrames",
            "Loading fast-forward",
            "Frames RVMPlayer runs quickly before normal play. Set 0 for a single frame (effectively off).",
            0,
            2500,
            1,
            "frames",
          ),
        ) +
        hint(
          "Changes apply on the next launch or Restart. 50 frames is about one second. Keep the standard 160 and 490 frames unless a disk needs different timing; extreme values can leave a game at the wrong loading point.",
        ) +
        hint(
          "RVMPlayer 0.1.1 emulates a CPC 6128 only. It has no CPC model, emulation-speed, scanline-strength or keyboard-remapping options.",
        ))
  );
}
function gameModal(item) {
  const g = amigaProfile({ item });
  const saved = getPreferences().overrides[item.id];
  const old = g.custom;
  const field = (k, label, values) =>
    `<label class="field">${label}${input(k, label, values, g[k])}</label>`;
  const inherited = (k, label) =>
    `<label class="field">${label}${input(
      k,
      label,
      inheritOptions(labels[k]),
      saved?.[k] ?? "inherit",
    )}</label>`;
  const defaultFirmware = firmwareName(s.amigaKickstart);
  modal(
    "Game settings",
    `<p class="path">${clean(item.name)}</p>` +
      field("model", "Amiga model", labels.amigaModel) +
      field("chip", "Chip RAM", labels.chip) +
      field("speed", "Floppy speed", labels.speed) +
      `<label class="field">Firmware${input(
        "kickstart",
        "Firmware",
        firmwareOptions(true, saved?.kickstart),
        saved?.kickstart ?? "inherit",
      )}</label>` +
      inherited("amigaVideo", "Video standard") +
      inherited("amigaCpuModel", "CPU model") +
      inherited("amigaCpuCompatibility", "CPU compatibility") +
      inherited("amigaImmediateBlits", "Blitter timing") +
      inherited("amigaCollision", "Collision detection") +
      hint(
        "These settings replace the system defaults for this release. Inherited firmware uses this player’s default: " +
          clean(defaultFirmware) +
          ". Restart the game after saving.",
      ) +
      (old ? btn("inherit-" + item.id, "Use system defaults") : ""),
    "Save for this game",
    async (data) => {
      const override = {
        name: item.name,
        model: data.get("model"),
        chip: data.get("chip"),
        speed: data.get("speed"),
      };
      if (["adf", "dms", "hdf"].includes(item.format))
        override.format = item.format;
      const kickstart = data.get("kickstart");
      if (kickstart !== "inherit") override.kickstart = kickstart;
      for (const key of amigaOptionKeys) {
        const value = data.get(key);
        if (value !== "inherit") override[key] = value;
      }
      // Merge this game inside the storage lock so a save from another tab
      // cannot be overwritten by a stale modal snapshot.
      if (
        !(await save((prefs) => ({
          overrides: { ...prefs.overrides, [item.id]: override },
        })))
      )
        return "Unable to save the game settings.";
    },
  );
}
async function loadGame(id, request = ++gameRevision) {
  const old = getPreferences().overrides[id];
  if (old)
    return gameModal({ id, name: old.name, format: old.format });
  try {
    const result = await api(
      "amiga?filter=all&ids=" + id,
      AbortSignal.timeout(10000),
    );
    if (request !== gameRevision || page !== "emulator" || dlg.open) return;
    const item = result.items.find((i) => i.id === id && i.playable);
    if (!item) throw Error();
    gameModal(item);
  } catch {
    if (request === gameRevision)
      notify("Couldn’t find this game. Try searching by name.", true);
  }
}
function finder(title, description) {
  const libraries = ids();
  const systemPicker = page === "art" && libraries.length > 1
    ? input(
        "artSystem",
        "System",
        Object.fromEntries(libraries.map((k) => [k, names[k]])),
        libraries.includes(s.system) ? s.system : libraries[0],
      )
    : "";
  return `<div class="section"><form id="find"><div class="fill"><label for="query"><strong>${title}</strong></label><p>${description}</p>
 <div class="line" style="margin-top:12px">${systemPicker}<input type="search" id="query" name="query" placeholder="Game title" maxlength="160" required><button class="primary">Search</button></div></div></form><div id="results" aria-live="polite"></div></div>`;
}
function artworkImages(system, item) {
  const kinds = Object.keys(artKinds).filter((kind) =>
    /^[0-9a-f]{64}$/.test(item.art?.[kind] ?? ""),
  );
  return `<div class="art-game-images">${kinds.length
    ? kinds.map((kind) => `<figure><img alt="${artKinds[kind]}" loading="lazy" src="/api/${system}/art/${item.art[kind]}"><figcaption>${artKinds[kind]}${item.manual?.includes(kind) ? " · Manual" : ""}</figcaption></figure>`).join("")
    : "<p>No cached images</p>"}</div>`;
}
async function getArtworkGame(system, id) {
  const result = await api(
    system + "?" + new URLSearchParams({ filter: "all", ids: id }),
    AbortSignal.timeout(10000),
  );
  const item = result.items.find((entry) => entry.id === id);
  if (!item) throw Error("Game unavailable");
  if (page === "art") {
    const game = [...document.querySelectorAll("#results .art-game")]
      .find((row) => row.dataset.game === id && row.dataset.system === system);
    if (game) game.querySelector(".art-game-images").outerHTML = artworkImages(system, item);
  }
  return item;
}
async function find(data) {
  const id = $("#results"),
    games = page === "emulator",
    libraries = ids(),
    requested = data.get("artSystem"),
    system = games ? "amiga" : libraries.includes(requested) ? requested : libraries[0];
  const term = data.get("query").trim();
  queryController?.abort();
  if (!games) artManager?.closeGame();
  if (!term) {
    id.textContent = "Enter a game title.";
    return;
  }
  if (!system) {
    id.textContent = "No library configured.";
    return;
  }
  const controller = (queryController = new AbortController());
  id.textContent = "Searching…";
  try {
    const result = await api(
      system +
        "?" +
        new URLSearchParams({
          filter: games ? (s.groupDisks ? "games" : "disks") : "all",
          q: term,
          limit: 12,
        }),
      AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    );
    if (controller.signal.aborted) return;
    id.innerHTML = !result.total
      ? "<p>No matches. Try a shorter title.</p>"
      : `<p>${num(result.total)} result${result.total === 1 ? "" : "s"}${result.total > 12 ? " · Showing the first 12" : ""}</p>` +
        box(
          ...result.items.map((item, index) => games
            ? row(clean(item.name), "", btn("game-" + item.id, "Edit", "edit"))
            : `<div class="section art-game" data-game="${clean(item.id)}" data-system="${system}">
                <div class="between"><h3>${clean(item.name)}</h3><button type="button" class="secondary" data-choose-art="${index}">Manage artwork</button></div>
                ${artworkImages(system, item)}
              </div>`,
          ),
        );
    if (!games) {
      let selected = 0;
      for (const button of id.querySelectorAll("[data-choose-art]"))
        button.addEventListener("click", () => {
          const request = ++selected;
          const item = result.items[Number(button.dataset.chooseArt)];
          getArtworkGame(system, item.id)
            .catch(() => item)
            .then((current) => {
              if (request === selected && button.isConnected && !controller.signal.aborted)
                artManager?.openGame(system, current, button);
            });
        });
    }
  } catch {
    if (!controller.signal.aborted)
      id.textContent =
        "Couldn’t load results. Check the library and try again.";
  }
}
function artworkCoverage() {
  return ids().map((system) => {
    const data = catalog[system], stats = data.artwork ?? {};
    const matched = stats.matched ?? 0;
    const counts = [
      [stats.covers ?? 0, "cover"],
      [stats.screens ?? 0, "screenshot"],
      [stats.titles ?? 0, "title screen"],
      [stats.logos ?? 0, "logo"],
    ];
    return `<div class="section"><div class="between"><strong>${names[system]}</strong><small>${num(matched)} of ${num(data.files)} files</small></div>
      <div class="bar"><i style="width:${(100 * matched) / Math.max(data.files, 1)}%"></i></div>
      <p class="art-coverage-counts">${counts.map(([count, label]) => `${num(count)} ${label}${count === 1 ? "" : "s"}`).join(" · ")}</p></div>`;
  }).join("");
}
async function updateArtworkCoverage() {
  const panel = $("#art-coverage");
  if (!panel) return;
  const request = ++artCoverageRevision;
  const result = await Promise.allSettled(ids().map(async (system) => [
    system,
    await api(system + "/summary", AbortSignal.timeout(10000)),
  ]));
  if (!panel.isConnected || request !== artCoverageRevision) return;
  for (const value of result)
    if (value.status === "fulfilled") catalog[value.value[0]] = value.value[1];
  panel.innerHTML = artworkCoverage();
}
function art() {
  return (
    banner("Download covers, screenshots, title screens and logos for your library.") +
    heading("Download artwork") +
    '<div id="art-manager" class="box section"></div>' +
    (ids().length
      ? heading("Game artwork") +
        box(
          finder("Find a game", "Check cached artwork or pick a replacement from the catalogue."),
          '<section id="art-correction" class="section" aria-label="Manage game artwork" hidden></section>',
        )
      : "") +
    heading("Artwork coverage", refresh()) +
    missing() +
    (ids().length ? `<div id="art-coverage" class="box">${artworkCoverage()}</div>` : "") +
    heading("Display") +
    box(
      toggle(
        "artwork",
        "Use local artwork",
        "Show generated title cards when this is off.",
      ),
      toggle(
        "coverFirst",
        "Prefer covers",
        "Show covers first on Shelf and in the Spotlight banner.",
      ),
    )
  );
}
function users() {
  return (
    banner("Keep favourites and settings separate.") +
    heading(
      "Players in this browser",
      btn("add", "Add player", "plus", "primary"),
    ) +
    box(
      ...players().list.map(
        (p, i) =>
          `<div class="row"><div class="avatar av${i % 2}">${clean(Array.from(p.name)[0].toUpperCase())}</div>${copy(clean(p.name), p.id === playerId ? "Current player" : "")}${p.id === playerId ? "" : btn("switch-" + p.id, "Switch")}${btn("rename-" + p.id, "", "edit", "square", "Rename " + p.name)}</div>`,
      ),
    ) +
    hint(
      "Anyone using this browser can switch profiles. Profiles do not restrict library access or sync across devices.",
    ) +
    heading("Saved preferences") +
    box(
      row(
        "Restore defaults",
        "Reset display, emulator settings, game overrides and shortcuts. Favourites and recent games stay in place.",
        btn("reset", "Reset"),
      ),
    )
  );
}
function playerModal(id) {
  const current = players().list.find((p) => p.id === id);
  modal(
    current ? "Rename player" : "Add player",
    `<label class="field">Player name<input name="name" autofocus required maxlength="32" autocomplete="off" value="${clean(current?.name || "")}"></label>`,
    current ? "Rename" : "Add player",
    (data) => {
      const reason = updatePlayers(
        current ? "rename" : "add",
        data.get("name"),
        id,
      );
      if (reason) return reason;
      notify(
        current
          ? "Player renamed."
          : "Player added. Select Switch to play as them.",
      );
    },
  );
}
function server() {
  return (
    banner("Check the library and browser before you play.") +
    heading("Library connection", refresh()) +
    missing() +
    box(
      row(
        "Catalogue API",
        "This browser’s connection to RasterPlay.",
        pill(unavailable ? "Unavailable" : "Connected"),
      ),
      ...systems.map((k) =>
        row(
          names[k],
          catalog[k]
            ? "Last indexed " + date(catalog[k].scannedAt)
            : "Check the scanner on the server.",
          pill(catalog[k] ? "Index loaded" : "Unavailable"),
        ),
      ),
      row(
        "Library access",
        "Anyone who can reach this server can download eligible games. Keep it on a trusted network.",
        pill("No sign-in"),
      ),
    ) +
    heading("Browser checks") +
    box(
      row(
        "Secure context",
        "Required for CPC audio.",
        pill(window.isSecureContext ? "Available" : "Unavailable"),
      ),
      row(
        "AudioWorklet",
        "Browser audio processing.",
        pill(window.AudioWorkletNode ? "Available" : "Unavailable"),
      ),
      row(
        "WebGL 2",
        "Graphics support for the CPC player.",
        btn("gpu", "Test graphics"),
      ),
    ) +
    hint(
      "A readable index does not guarantee the games folder is online. Test a launch to confirm disk access.",
    )
  );
}
function controls() {
  return (
    banner("Personalise your library shortcuts.") +
    heading("Keyboard", btn("keys", "Restore defaults")) +
    box(
      ...Object.keys(shortcuts).map((k) =>
        row(
          shortcuts[k],
          "",
          btn(
            "key-" + k,
            "<kbd>" + clean(keyLabel(s.keys[k])) + "</kbd>",
            "",
            "secondary",
            "Change " + shortcuts[k],
          ),
        ),
      ),
    ) +
    hint(
      "Select a key to change it. These shortcuts work outside search fields and do not change controls inside a running game.",
    ) +
    heading("During play") +
    box(
      row(
        "Amiga",
        "Arrows move, X fires. Click the player for mouse control and press Esc to release it. Use the emulator menu to change controls.",
        "",
      ),
      row(
        "Other systems",
        "Each game shows its keys below the screen: usually arrows to move, Z and X for the main buttons, Enter for Start and V for Select. Gamepads work. Use the emulator menu to remap.",
        "",
      ),
      row(
        "Amstrad CPC",
        "The keyboard goes to the CPC. RVMPlayer’s toolbar has fullscreen, information and the enabled picture, pause and volume controls. F11 also toggles fullscreen. Standard gamepad buttons work; there is no button remapping.",
        "",
      ),
    )
  );
}
function startupRadio(system) {
  const index = catalog[system];
  const note = system === "all"
    ? "Browse games from every connected system."
    : index ? num(index.files) + " files" : "Index unavailable";
  return `<label class="row">${machine(system)}${copy(startupName(system), note)}<input type="radio" name="startup" value="${system}" ${draft.system === system ? "checked" : ""}></label>`;
}
function setup() {
  return (
    banner("Set up this browser for " + clean(active().name) + ".") +
    heading("Step " + (step + 1) + " of 3") +
    box(`<div class="section"><div class="bar" style="margin:0 0 22px"><i style="width:${((step + 1) * 100) / 3}%"></i></div>${
      step === 0
        ? `<h2>Choose your starting library</h2><p>Choose which library to open first.</p>${btn("manage", systems.length ? "Manage libraries" : "Add library")}${missing()}${systems.length ? startupOptions().map(startupRadio).join("") : ""}`
        : step === 1
          ? `<h2>How do you want to browse?</h2><br>${tiles(draft.view, "draft")}`
          : `<h2>Ready to play</h2><p>${systems.length ? startupName(draft.system) + " · " + labels.view[draft.view] : "Local game picker"}</p>${row("Keep recent games", "Remember the last 30 launches per system.", `<input type="checkbox" name="recent" aria-label="Keep recent games" ${draft.history ? "checked" : ""}>`)}`
    }
 <div class="actions">${step ? btn("prev", "Back") : ""}${btn("step", step === 2 ? "Save & open library" : "Continue", "", "primary")}</div></div>`)
  );
}

function graphics() {
  const gl = document.createElement("canvas").getContext("webgl2");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  modal(
    "Graphics test",
    gl
      ? "<p>WebGL 2 is available in this browser.</p>"
      : "<p>Couldn’t open WebGL 2. Check hardware acceleration in your browser.</p>",
  );
}
function pickKickstartFile(mode, input = "#kickstart-file") {
  kickstartFileMode = mode;
  const file = $(input);
  if (!file) return;
  file.value = "";
  file.click();
}

function confirmKickstartRemoval(id) {
  const rom = kickstartById(id);
  modal(
    "Remove Kickstart?",
    `<p>Remove ${clean(
      rom ? kickstartLabel(rom) : "this stored ROM",
    )} from ${
      kickstarts.some((entry) => entry.id === id && entry.shared)
        ? "the server? Every device will lose it."
        : "this browser?"
    } Players using it will return to Automatic. This cannot be undone.</p>`,
    "Remove",
    async () => {
      await removeKickstart(id);
      s = getPreferences();
      await refreshKickstarts("Kickstart removed.");
      return "";
    },
  );
}

async function kickstartAction(action, argument) {
  if (action === "add") return pickKickstartFile({ action: "add" });
  if (action === "share") return shareKickstarts();
  if (action === "folder")
    return pickKickstartFile({ action: "add" }, "#kickstart-folder");
  if (action === "select") {
    if (await save({ amigaKickstart: argument })) render();
    return;
  }
  if (action === "replace") {
    if (!kickstartById(argument)) return;
    return pickKickstartFile({ action: "replace", id: argument });
  }
  if (action === "repair") {
    const damaged = damagedKickstarts[Number(argument)];
    if (damaged)
      return pickKickstartFile({ action: "replace", id: damaged.id });
    return;
  }
  if (action === "remove") {
    if (kickstartById(argument)) confirmKickstartRemoval(argument);
    return;
  }
  if (action === "discard") {
    const damaged = damagedKickstarts[Number(argument)];
    if (damaged) confirmKickstartRemoval(damaged.id);
  }
}

// Copy ROMs that were added before the server could keep them.
async function shareKickstarts() {
  const operation = ++kickstartFileOperation;
  try {
    const waiting = kickstarts.filter((rom) => !rom.shared);
    for (const { bytes } of waiting) await addKickstart(bytes);
    await refreshKickstarts(
      operation === kickstartFileOperation
        ? "Shared " +
            nameList(waiting.map(kickstartLabel), waiting.length) +
            " with all devices."
        : "",
    );
  } catch (error) {
    await refreshKickstarts();
    notify(error?.message || "The ROMs could not be shared.", true);
  }
}

// "A, B and C", shortened when a folder has many.
function nameList(names, limit = 4) {
  const shown = names.slice(0, limit);
  if (names.length > limit) shown.push(names.length - limit + " more");
  return shown.length < 2
    ? shown.join("")
    : shown.slice(0, -1).join(", ") + " and " + shown.at(-1);
}

async function storeKickstartFiles(files) {
  if (!files.length) return;
  const operation = ++kickstartFileOperation;
  const mode = { ...kickstartFileMode };
  try {
    const search = await findKickstarts(files, (done, total) => {
      const status = $("#kickstart-status");
      if (status && total > 20 && operation === kickstartFileOperation)
        status.textContent = "Checking file " + (done + 1) + " of " + total + "…";
    });
    const { found } = search;
    if (!found.length) throw Error(kickstartSearchError(search));
    let message;
    if (mode.action === "replace" && mode.id) {
      if (found.length > 1)
        throw Error("Choose one Kickstart ROM for the replacement.");
      const rom = await replaceKickstart(found[0].bytes, mode.id);
      s = getPreferences();
      message =
        "Stored " +
        kickstartLabel(rom) +
        ". Players using the replaced Kickstart now use this ROM.";
    } else {
      for (const { bytes } of found) await addKickstart(bytes);
      s = getPreferences();
      message =
        "Added " +
        nameList(found.map(({ rom }) => kickstartLabel(rom)), found.length) +
        ". " +
        (s.amigaKickstart === "auto"
          ? "RasterPlay picks the best one for each game."
          : "Choose " +
            (found.length > 1 ? "one" : "it") +
            " as the default above or for a specific game.");
      const skipped = [...search.unknown, ...search.unreadable];
      if (skipped.length)
        message += " Not recognised: " + nameList(skipped) + ".";
      if (search.needKey.length)
        message += " Encrypted, needs rom.key: " + nameList(search.needKey) + ".";
    }
    // The write may belong to an older picker, but its result still needs to
    // appear in the shared library. Only the newest operation reports status.
    await refreshKickstarts(
      operation === kickstartFileOperation ? message : "",
    );
  } catch (error) {
    if (operation !== kickstartFileOperation) return;
    kickstartError =
      error?.message || "The Kickstart could not be stored in this browser.";
    if (page === "emulator") render();
    notify(kickstartError, true);
  }
}

async function action(command) {
  const [kind, k, ...rest] = command.split("-");
  const argument = rest.join("-");
  switch (kind) {
    case "cancel":
      return dlg.close();
    case "dismiss":
      return notify("");
    case "details":
      return details(k);
    case "manage":
      return (await import("./manage.mjs")).openManager();
    case "refresh": {
      if (loading) return;
      const before = revision;
      await load();
      if (before === revision || !$("#page h1")) route();
      return;
    }
    case "gpu":
      return graphics();
    case "view":
      await save({ view: k });
      break;
    case "add":
      return playerModal();
    case "rename":
      return playerModal(k);
    case "switch": {
      const error = updatePlayers("switch", "", k);
      if (error) return notify(error, true);
      return location.reload();
    }
    case "reset":
      return modal(
        "Restore defaults?",
        "<p>Reset this player’s preferences, including all per-game settings? Favourites and recent games will stay in place.</p>",
        "Restore defaults",
        async () =>
          (await save(validated())) ? "" : "Could not save preferences.",
      );
    case "clear":
      return modal(
        "Clear recent games?",
        "<p>This clears this player’s recent games across all systems. Your favourites will stay in place.</p>",
        "Clear recent",
        () => {
          try {
            for (const key of ["all", ...Object.keys(names)])
              localStorage.removeItem(profileKey(key + ".recent"));
            notify("Recent games cleared.");
          } catch {
            return "Cannot access browser storage.";
          }
        },
      );
    case "platform":
      platform = k;
      break;
    case "kickstart":
      return kickstartAction(k, argument);
    case "game":
      return loadGame(k);
    case "inherit": {
      const generation = modalGeneration;
      const ok = await save((prefs) => {
        const overrides = { ...prefs.overrides };
        delete overrides[k];
        return { overrides };
      });
      if (generation !== modalGeneration) return;
      if (!ok) {
        if (dlg.open)
          form.querySelector(".fail").textContent =
            "Unable to reset the game settings.";
        return;
      }
      dlg.close();
      break;
    }
    case "key":
      bind = k;
      return modal(
        shortcuts[k],
        "<p>Press a letter, number, symbol, arrow key, Space or Enter. If another shortcut uses this key, the two shortcuts will swap.</p>",
        "Cancel",
      );
    case "keys":
      await save({ keys: defaultKeys });
      break;
    case "draft":
      draft.view = k;
      break;
    case "prev":
      if (step === 2) draft.history = $("input[name=recent]").checked;
      step--;
      break;
    case "step":
      if (step === 0)
        draft.system = $("input[name=startup]:checked")?.value || draft.system;
      if (step === 2) {
        if (
          await save({
            view: draft.view,
            system: draft.system,
            history: $("input[name=recent]").checked,
          })
        )
          location.assign("/");
        return;
      }
      step++;
      break;
    default:
      return;
  }
  render();
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-do]");
  if (button)
    action(button.dataset.do).catch((error) =>
      notify(error?.message || "The action could not be completed.", true),
    );
});
dlg.addEventListener("close", () => {
  bind = null;
});
document.addEventListener("keydown", async (event) => {
  if (
    !dlg.open ||
    !bind ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.isComposing ||
    ["Tab", "Escape", "Shift", "Control", "Alt", "Meta"].includes(event.key)
  )
    return;
  event.preventDefault();
  if (!validKey(event.key)) {
    form.querySelector(".fail").textContent = "Choose a different key.";
    return;
  }
  const binding = bind;
  const keys = { ...getPreferences().keys };
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const other = Object.keys(keys).find(
    (k) => keys[k].toLowerCase() === key.toLowerCase(),
  );
  if (other) keys[other] = keys[binding];
  keys[binding] = key;
  if (await save({ keys })) {
    if (bind !== binding || !dlg.open) return;
    dlg.close();
    render();
  } else if (dlg.open)
    form.querySelector(".fail").textContent = "Cannot save the shortcut.";
});
const settingValue = (el) =>
  el.type === "range"
    ? el.value + (el.dataset.suffix || "")
    : `${el.value} ${el.dataset.unit || ""}`.trim();
function showSettingValue(el) {
  const text = settingValue(el);
  if (el.type === "range") {
    const output = el.parentElement.querySelector("output");
    if (output) output.textContent = text;
  }
  el.setAttribute("aria-valuetext", text);
}
$("#page").addEventListener("input", (event) => {
  const el = event.target;
  if (el.type !== "range" && el.type !== "number") return;
  showSettingValue(el);
});
$("#page").addEventListener("change", async (event) => {
  const el = event.target,
    k = el.dataset.key;
  if (el.dataset.core) {
    const info = emulatorSystems.get(el.dataset.core);
    if (!info || ![info.core, ...info.alternatives].includes(el.value)) return;
    try {
      localStorage.setItem(profileKey("core." + info.id), el.value);
      notify("Emulator saved for " + active().name + ". Relaunch the game to use it.");
    } catch {
      el.value = selectedCore(info);
      notify("Browser storage is unavailable.", true);
    }
    return;
  }
  if (el.id === "kickstart-file" || el.id === "kickstart-folder") {
    const files = [...(el.files ?? [])];
    el.value = "";
    if (!files.length && el.id === "kickstart-folder")
      notify("That folder is empty.", true);
    storeKickstartFiles(files);
    return;
  }
  if (!k) return;
  if (k === "artSystem") {
    queryController?.abort();
    $("#results").textContent = "";
    artManager?.closeGame();
    return;
  }
  const numeric = el.type === "range" || el.type === "number";
  if (
    numeric &&
    (el.value === "" ||
      !el.validity.valid ||
      !Number.isFinite(el.valueAsNumber))
  ) {
    notify(`Enter a whole number from ${el.min} to ${el.max}.`, true);
    el.value = s[k];
    showSettingValue(el);
    return;
  }
  const value =
      el.type === "checkbox"
        ? el.checked
        : numeric
          ? Number(el.value)
          : el.value;
  if (!(await save({ [k]: value }))) {
    render();
    return;
  }
  if (numeric) {
    el.value = s[k];
    showSettingValue(el);
  }
  if (k === "history" || k === "amigaKickstart" || s[k] !== value)
    render();
});
$("#page").addEventListener("submit", (event) => {
  event.preventDefault();
  if (event.target.id === "find") find(new FormData(event.target));
});
function warning(text) {
  const area = $("#warning");
  area.textContent = text;
  area.hidden = false;
}
try {
  localStorage.getItem("rasterplay.players.v1");
} catch {
  warning(
    "Browser storage is blocked. Enable site data to save your settings.",
  );
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
window.addEventListener("storage", () => {
  if (players().active !== playerId)
    warning(
      "The player changed in another tab. Reload to use the new profile.",
    );
});
window.addEventListener("resize", () => {
  if ($("canvas")) landscape($("canvas"));
});
// Show the navigation immediately. Local-only pages never wait for a server.
api("cores", AbortSignal.timeout(10000)).then(cores => {
  installedCores = new Set(cores);
  if ($("#page [data-core]")) route();
}).catch(() => {});
const initialLoad = load();
const initialKickstarts = refreshKickstarts();
window.addEventListener("hashchange", route);
route();
await Promise.all([initialLoad, initialKickstarts]);
if (!$("#page h1")) route();
