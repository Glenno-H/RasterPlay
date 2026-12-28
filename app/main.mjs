import { programs, command, autoStart, maxCpcBytes } from "./disk.mjs";
import { playerTools } from "./player-plus.mjs";
import {
  playerId,
  selectedCore,
  getPreferences,
  amigaProfile,
  amigaFirmwareChoice,
  automaticKickstarts,
  rememberKickstart,
  neededKickstart,
  cpcProfile,
} from "./preferences.mjs";
import { arcadeStem, inspectArcade, looksLikeArcade, ARCADE_MAX_BYTES } from "./arcade.mjs";
import { emulatorSystems, validRom, indexedFormats } from "./systems.mjs";
import { isZip, zipSingle } from "./zip.mjs";
import {
  availableKickstarts,
  findKickstarts,
  getKickstart,
  KICKSTARTS,
  kickstartLabel,
  kickstartSearchError,
  legacyA500,
  validateLegacyA500,
} from "./kickstart.mjs";

const id = (name) => document.getElementById(name);
let selected, frame, current, timeout, pending, pendingOrigin, launchVersion = 0;
const tools = playerTools(playerId);
export function cancelLoad() {
  // Invalidate firmware waits as well as aborting disk reads. Navigation and
  // a newer selection must never be covered by an older launch.
  launchVersion++;
  pending?.abort();
  pending = null;
  pendingOrigin = null;
}
export function loadOriginWithin(node) {
  const origin = pendingOrigin ?? current?.origin;
  return !!(origin && node?.contains(origin));
}
function beginLoad() {
  cancelLoad();
  pending = new AbortController();
  return pending;
}

function report(message = "") {
  id("error").textContent = message;
  id("error").hidden = !message;
}
function stop() {
  clearTimeout(timeout);
  tools.stop();
  frame?.remove();
  frame = null;
}
function back() {
  cancelLoad();
  stop();
  id("session").hidden = true;
  id("home").hidden = false;
  const origin = current?.origin;
  current = null;
  (origin?.isConnected ? origin : id("search")).focus({ preventScroll: true });
  document.dispatchEvent(new CustomEvent("replayback"));
}
window.playerFailed = (source, message) => {
  if (source !== frame?.contentWindow) return;
  back();
  report(message);
};
window.playerStatus = (source, text) => {
  if (source !== frame?.contentWindow) return;
  id("status").textContent = text;
  id("status").hidden = !text;
  if (!text) clearTimeout(timeout);
};
window.playerReady = (source, api) => tools.ready(source, api);
window.diskChanged = (source, disk) => {
  if (source !== frame?.contentWindow) return;
  const picker = id("instructions").querySelector("select");
  if (picker) picker.value = String(disk);
};
window.diskControls = (source, count) => {
  if (source !== frame?.contentWindow) return;
  const picker = document.createElement("select");
  picker.setAttribute("aria-label", "Change Amiga disk");
  for (let i = 0; i < count; i++)
    picker.add(new Option("Disk " + (i + 1) + " of " + count, i));
  picker.onchange = () => {
    picker.value = String(source.insertDisk(Number(picker.value)));
    frame.focus();
  };
  id("instructions").prepend(picker);
};

window.typingControls = (source, setTyping) => {
  if (source !== frame?.contentWindow) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "typing";
  button.textContent = "Type with every key";
  button.title =
    "Sends the arrows, X and Z to the Amiga's keyboard instead of the joystick";
  button.setAttribute("aria-pressed", "false");
  button.onclick = () => {
    const on = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(on));
    setTyping(on);
    frame.focus();
  };
  id("instructions").append(button);
};

async function resolveAmigaFirmware(game, preferences) {
  // A selection made during play belongs to this game's session only. AROS is
  // an explicit override too, so Restart does not return to a library default.
  if (game.sessionOverride) {
    if (!game.rom) return { source: "aros" };
    return {
      rom: game.rom,
      kickstart: game.kickstart,
      source: "one-off",
    };
  }
  const selected = amigaFirmwareChoice(game.item, preferences);
  if (selected === "aros") return { source: "aros" };
  const use = async (choice) => {
    const { bytes, ...kickstart } = await getKickstart(choice);
    return { rom: bytes, kickstart, source: "library" };
  };
  if (selected !== "auto") return use(selected);
  const available = await availableKickstarts();
  for (const choice of automaticKickstarts(game.item, preferences)) {
    if (!available.has(choice)) continue;
    // A damaged copy shouldn't stop the game when another firmware can run it.
    try {
      return { ...await use(choice), automatic: true };
    } catch {}
  }
  return { source: "aros", automatic: true };
}

// The player can pick a Kickstart while a game runs. RasterPlay restarts the
// game with it, and uses it for this game from then on.
const canRemember = (item) => !item.local && /^[0-9a-f]{32}$/.test(item.id);
async function offerKickstarts(version, game, preferences) {
  const box = id("game-kickstart");
  const picker = box.querySelector("select");
  box.hidden = true;
  if (!canRemember(game.item)) return;
  const available = await availableKickstarts();
  if (version !== launchVersion || !available.size) return;
  const saved = preferences.overrides[game.item.id]?.kickstart ?? "auto";
  picker.replaceChildren(
    new Option("Automatic", "auto"),
    ...KICKSTARTS.filter((rom) => available.has(rom.id) || rom.id === saved)
      .map((rom) => new Option(kickstartLabel(rom), rom.id)),
    new Option("AROS (built in)", "aros"),
  );
  picker.value = saved;
  picker.onchange = async () => {
    const saving = await rememberKickstart(game.item, picker.value);
    if (version !== launchVersion) return;
    if (!saving) {
      picker.value = saved;
      report("Unable to save the Kickstart for this game.");
      return;
    }
    const { rom, kickstart, sessionOverride, ...again } = current;
    launch(again);
  };
  box.hidden = false;
}

function launchFailure(version, message) {
  if (version !== launchVersion) return;
  stop();
  id("session").hidden = true;
  id("home").hidden = false;
  id("compatibility").hidden = true;
  const origin = current?.origin;
  current = null;
  (origin?.isConnected ? origin : id("search")).focus({ preventScroll: true });
  report(message);
  document.dispatchEvent(new CustomEvent("replayback"));
  id("error").scrollIntoView({ block: "nearest" });
}

async function launch(game) {
  // Invalidate pending disk reads and firmware waits before claiming this
  // launch. Restart, Back and a newer disk selection all share this epoch.
  cancelLoad();
  const version = ++launchVersion;
  report();
  stop();
  current = { ...game, resume: false };
  const emu = emulatorSystems.get(game.system);
  const amiga = game.system === "amiga";
  const preferences = amiga ? getPreferences() : null;
  let profile;
  let firmware;
  if (amiga) {
    try {
      firmware = await resolveAmigaFirmware(game, preferences);
      if (version !== launchVersion) return;
      profile = amigaProfile({
        item: game.item,
        rom: firmware.rom,
        kickstart: firmware.kickstart,
        firmwareSource: firmware.source,
        preferences,
      });
      if (profile.firmwareError)
        throw Error(profile.firmwareError);
    } catch (error) {
      launchFailure(
        version,
        error?.message ||
          "The selected Kickstart could not be loaded. Choose AROS in Settings and try again.",
      );
      return;
    }
  } else if (emu) {
    profile = { playerId, core: selectedCore(emu) };
  } else {
    profile = cpcProfile();
  }
  const selectedFirmware = profile.kickstart;
  const needed = amiga && neededKickstart(game.item);
  if (amiga) offerKickstarts(version, game, preferences).catch(() => {});
  id("compatibility").hidden = !(
    profile.compatible || selectedFirmware
  );
  id("compatibility").open = false;
  id("rom-error").hidden = true;
  id("aros").hidden = !selectedFirmware;
  id("choose-rom").hidden = !profile.compatible;
  if (profile.compatible || selectedFirmware) {
    const ram = { 1: "512 KB", 2: "1 MB", 4: "2 MB" }[profile.chip];
    const status = [
      selectedFirmware
        ? selectedFirmware.name + " " + selectedFirmware.revision
        : "AROS",
    ];
    if (profile.model !== "auto") status.push(profile.model);
    if (ram) status.push(ram + " Chip RAM");
    id("compatibility").querySelector("summary").textContent =
      "Amiga compatibility · " + status.join(" · ");
    id("profile").textContent = selectedFirmware
      ? profile.firmwareSource === "library"
        ? (firmware.automatic ? "RasterPlay chose " : "Using ") +
          kickstartLabel(selectedFirmware) +
          (firmware.automatic && needed && selectedFirmware.name.startsWith("Kickstart " + needed)
            ? " because this game needs it."
            : " from your Kickstart library.")
        : "Using your one-game " +
          kickstartLabel(selectedFirmware) +
          ". Restart keeps it until you go Back."
      : profile.expanded
        ? "This release can stall on a black screen after the intro with AROS."
        : "Some games require original Amiga firmware.";
  }
  if (!id("home").hidden)
    document.dispatchEvent(
      new CustomEvent("replaylaunch", {
        detail: { system: game.system || "cpc", item: game.item },
      }),
    );
  id("session").hidden = false;
  id("home").hidden = true;
  window.scrollTo(0, 0);
  id("title").textContent = game.title;
  id("instructions").replaceChildren(
    document.createTextNode(
      emu
        ? emu.label + " · " + emu.help
        : amiga
          ? "Amiga · Arrow keys to move · X to fire · Other keys type · Click for mouse control · Esc to release"
          : "CPC keyboard · " + (game.file || "Disk catalogue"),
    ),
  );
  if (amiga && canRemember(game.item)) {
    const link = document.createElement("a");
    link.className = "game-settings";
    link.href = "/settings#amiga/" + game.item.id;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Game settings";
    link.title = "Opens in a new tab. Restart to apply changes.";
    id("instructions").append(link);
  }
  frame = document.createElement("iframe");
  frame.title = emu ? emu.name : amiga ? "Amiga" : "Amstrad CPC 6128";
  frame.allow = "autoplay; fullscreen; gamepad";
  if (emu) frame.src = "/emu";
  else if (amiga) frame.src = "/amiga";
  else frame.src = "/player";
  const player = frame;
  tools.begin(player, game);
  frame.onload = () => {
    if (player !== frame) return;
    try {
      player.focus();
      if (emu)
        return player.contentWindow.startGame(
          game.system,
          game.rom,
          game.item,
          profile,
        );
      player.contentWindow.startDisk(
        game.blob,
        amiga ? game.item : command(game.file),
        profile,
      );
    } catch {
      window.playerFailed(
        player.contentWindow,
        "Could not load the player. Try restarting RasterPlay.",
      );
    }
  };
  id("screen").append(frame);
  window.playerStatus(
    frame.contentWindow,
    emu
      ? "Starting " + emu.label + "…"
      : amiga
        ? "Starting Amiga…"
        : "Inserting disk…",
  );
  timeout = setTimeout(
    () =>
      window.playerFailed(
        player.contentWindow,
        "The player did not start in 30 seconds. Try another game or browser.",
      ),
    30000,
  );
}
id("exit").onclick = async () => {
  const version = launchVersion;
  const exit = id("exit");
  exit.disabled = true;
  let failure;
  try {
    await tools.leave();
  } catch (error) {
    failure = error.message || "Could not save your checkpoint.";
  } finally {
    exit.disabled = false;
  }
  if (version !== launchVersion) return;
  back();
  if (failure) report(failure);
};
id("reset").onclick = () => launch(current);
id("choose-rom").onclick = () => id("rom").click();
id("aros").onclick = () =>
  launch({
    ...current,
    rom: undefined,
    kickstart: undefined,
    sessionOverride: true,
  });
id("rom").onchange = async (event) => {
  const game = current;
  const version = launchVersion;
  const files = [...event.target.files];
  event.target.value = "";
  if (!files.length || !game || id("compatibility").hidden) return;
  try {
    const search = await findKickstarts(files);
    if (!search.found.length) throw Error(kickstartSearchError(search));
    const { bytes: rom } =
      search.found.find((item) => item.rom.id === legacyA500.id) ?? search.found[0];
    const kickstart = await validateLegacyA500(rom);
    if (version !== launchVersion || game !== current) return;
    launch({
      ...game,
      rom,
      kickstart,
      sessionOverride: true,
    });
  } catch (error) {
    if (version !== launchVersion || game !== current) return;
    id("rom-error").textContent =
      (error?.message ||
        "Choose a 256 KiB Kickstart 1.3 revision 34.005 ROM.") +
      " The current game is still running.";
    id("rom-error").hidden = false;
  }
};
id("open").onclick = () => {
  cancelLoad();
  id("disk").click();
};
// The portable edition replaces this with false and stays CPC-only.
const localSystems = true;
const picker = id("local-system");
const extensionOf = (name) => name.toLowerCase().split(".").pop();
export const installed = localSystems
  ? fetch("/api/cores").then(response => response.json()).then(cores => new Set(cores))
      .catch(() => null)
  : Promise.resolve(null);
const all = [...emulatorSystems.values()];
if (localSystems) {
  picker.add(new Option("Amiga", "amiga"));
  picker.hidden = false;
  installed.then(cores => {
    for (const info of [...all].sort((a, b) => a.name.localeCompare(b.name))) {
      const available = !cores || cores.has(selectedCore(info));
      const option = new Option(info.name + (available ? "" : " (pack required)"), info.id);
      option.disabled = !available;
      picker.add(option);
    }
  });
  picker.onchange = () => {
    const info = emulatorSystems.get(picker.value);
    const amigaFormats = ["adf", "dms", "hdf"];
    const formats = picker.value === "cpc" ? ["dsk"]
      : picker.value === "amiga" ? amigaFormats
      : info ? indexedFormats(info.id)
      : ["dsk", ...amigaFormats, ...all.flatMap(system => indexedFormats(system.id))];
    id("disk").accept = [...new Set(formats)].map(ext => "." + ext).join(",");
    report();
  };
  picker.onchange();
}

// Prefer an explicit selection for shared formats like CHD, ISO, PRG and ZIP.
// Keep the original defaults for cartridge files when no library matches.
async function localSystem(file) {
  let ext = extensionOf(file.name);
  if (!localSystems) return "cpc";
  if (picker.value) return picker.value;
  if (ext === "dsk") return "cpc";
  if (["adf", "dms", "hdf"].includes(ext)) return "amiga";
  const browsing =
    document.getElementById("system-menu")?.value ??
    document.querySelector("[data-system][aria-pressed=true]")?.dataset.system;
  let header;
  let size = file.size;
  if (ext === "zip") {
    if (emulatorSystems.get(browsing)?.arcade) return browsing;
    if (size > ARCADE_MAX_BYTES) throw Error("This ZIP is larger than 256 MiB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (looksLikeArcade(bytes)) return "arcade";
    const accepted = all.filter(info => info.zip).flatMap(info => info.extensions);
    const inner = await zipSingle(bytes, accepted, 64 * 1024 * 1024);
    ext = inner.format;
    header = inner.bytes.subarray(0, 12);
    size = inner.bytes.length;
  }
  const matches = all.filter(info => info.extensions.includes(ext));
  if (matches.some(info => info.id === browsing)) return browsing;
  if (ext === "bin" && size <= 8 * 1024 * 1024)
    return size <= 64 * 1024 ? "atari2600" : "megadrive";
  if (ext === "tap") {
    header ??= new Uint8Array(await file.slice(0, 12).arrayBuffer());
    return String.fromCharCode(...header) === "C64-TAPE-RAW" ? "c64" : "zxspectrum";
  }
  if (!matches.length)
    throw Error("RasterPlay doesn’t recognise this file type.");
  if (matches.length > 1 && ["chd", "iso", "pbp", "rom", "bin"].includes(ext))
    throw Error("Several machines use ." + ext + " files. Select the system beside Choose file and try again.");
  return matches[0].id;
}
async function localId(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest).slice(0, 16)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
id("disk").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  cancelLoad();
  const version = launchVersion;
  try {
    const system = await localSystem(file);
    if (version !== launchVersion) return;
    const item = { name: file.name, format: extensionOf(file.name), local: true };
    openDisk(file.name, id("open"), () => file, system, item);
  } catch (error) {
    if (version === launchVersion) report(error.message || "This file couldn’t be opened.");
  }
};

// Both disk sources use the same validation, loader selection and manual picker.
export async function openDisk(name, origin, read, system = "cpc", item, { resume = false } = {}) {
  const request = beginLoad();
  const { signal } = request;
  pendingOrigin = origin;
  report();
  id("details").hidden = true;
  const row = origin.closest("li, #spotlight");
  (row || id("personal")).append(id("details"), id("error"));
  origin.setAttribute("aria-busy", "true");
  const done = () => origin.removeAttribute("aria-busy");
  signal.addEventListener("abort", done, { once: true });
  try {
    const info = emulatorSystems.get(system);
    if (info) {
      const cores = await installed;
      if (signal.aborted) return;
      if (cores && !cores.has(selectedCore(info)))
        throw Error("Install the extra emulator pack on the server to play " + info.name + ".");
      if (info.threads && !window.crossOriginIsolated)
        throw Error(info.name + " needs browser isolation. Use localhost or HTTPS with the RasterPlay isolation headers.");
    }
    const blob = await read(signal);
    if (signal.aborted) return;
    const emu = emulatorSystems.get(system);
    if (emu) {
      let format = blob.romFormat || item.format;
      if (blob.size > emu.maxBytes || !indexedFormats(system).includes(format))
        throw Error("For " + emu.name + " choose " + indexedFormats(system).map(ext => "." + ext).join(", ") +
          " up to " + emu.maxBytes / 1048576 + " MiB.");
      let rom = new Uint8Array(await blob.arrayBuffer());
      if (signal.aborted) return;
      if (item.local) item.id = await localId(rom);
      if (signal.aborted) return;
      if (emu.arcade) {
        arcadeStem(item.name);
        inspectArcade(rom);
      } else if (emu.zip && (format === "zip" || isZip(rom)))
        ({ format, bytes: rom } = await zipSingle(rom, emu.extensions, emu.maxBytes));
      if (signal.aborted) return;
      if (!validRom(system, format, rom))
        throw Error(
          "This file isn’t a " + emu.name + " game RasterPlay can run.",
        );
      launch({
        rom,
        title: name.replace(/\.[^.]+$/, ""),
        origin,
        system,
        resume,
        item: { ...item, format },
      });
      return;
    }
    if (system === "amiga") {
      if (item.local) {
        const limit = item.format === "hdf" ? 16 : 3;
        if (blob.size < 256 || blob.size > limit * 1024 * 1024 ||
            !["adf", "dms", "hdf"].includes(item.format))
          throw Error("Choose an Amiga ADF, DMS (up to 3 MiB) or HDF (up to 16 MiB).");
        const data = new Uint8Array(await blob.arrayBuffer());
        const magic = String.fromCharCode(...data.subarray(0, 8));
        const valid = item.format === "dms" ? magic.startsWith("DMS!")
          : item.format === "hdf" ? data.length % 512 === 0 && /^(RDSK|DOS)/.test(magic)
          : [901120, 912384, 923648, 1802240].includes(data.length) ||
            ["UAE-1ADF", "UAE--ADF"].includes(magic);
        if (!valid) throw Error("This Amiga disk is incomplete or unsupported.");
        item.id = await localId(data);
        if (signal.aborted) return;
      }
      launch({
        blob,
        title: name
          .replace(/\(Disk \d+ of \d+\)/i, item.set ? "" : "$&")
          .replace(/\.[^.]+$/, ""),
        origin,
        system,
        resume,
        item,
      });
      return;
    }
    if (!/\.dsk$/i.test(name) || blob.size > maxCpcBytes)
      throw Error(
        "Choose an uncompressed CPC .dsk file with up to 84 tracks per side.",
      );
    const bytes = await blob.arrayBuffer();
    if (signal.aborted) return;
    const names = programs(new Uint8Array(bytes));
    selected = {
      blob,
      title: name.replace(/\.dsk$/i, ""),
      origin,
      system,
      item,
    };
    id("filename").textContent = name;
    id("program").replaceChildren(
      ...names.map((name) => new Option(name, name)),
      new Option("Show disk catalogue", ""),
      new Option("Type a filename…", ":manual"),
    );
    id("manual").value = "";
    id("custom").hidden = true;
    id("details").hidden = false;
    const { cpcStart } = getPreferences();
    const start = cpcStart === "auto" && autoStart(names);
    if (cpcStart === "catalogue") launch({ ...selected, file: "" });
    else if (start) launch({ ...selected, file: start });
    else id("program").focus();
  } catch (error) {
    if (!signal.aborted) {
      report(error.message);
      id("error").scrollIntoView({ block: "nearest" });
    }
  } finally {
    if (pending === request) {
      done();
      pending = null;
      pendingOrigin = null;
    }
  }
}
id("program").onchange = () => {
  id("custom").hidden = id("program").value !== ":manual";
  if (!id("custom").hidden) id("manual").focus();
};
id("programs").onsubmit = (event) => {
  event.preventDefault();
  const value = id("program").value;
  const file = value === ":manual" ? id("manual").value.trim() : value;
  try {
    if (value === ":manual" && !file)
      throw Error("Enter the name of the program on the disk.");
    command(file);
    launch({ ...selected, file });
  } catch (error) {
    report(error.message);
  }
};
