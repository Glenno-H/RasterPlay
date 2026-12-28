// Profiles are browser-local preferences, never accounts or permissions.
// Hold the page's identity steady if another tab switches players mid-game.
import { emulatorSystems } from "./systems.mjs";
import { neededKickstart } from "./amiga-needs.mjs";
import { KICKSTARTS, kickstartById, legacyA500, withStorageLock } from "./kickstart.mjs";

export { neededKickstart };

const playersKey = "rasterplay.players.v1";
const defaultPlayer = { id: "default", name: "Player 1" };
const gameId = /^[0-9a-f]{32}$/;
const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function players() {
  const saved = read(playersKey);
  const list = [];
  if (Array.isArray(saved?.list)) {
    for (const p of saved.list) {
      if (
        typeof p?.id !== "string" ||
        !(p.id === "default" || gameId.test(p.id)) ||
        typeof p.name !== "string" ||
        !p.name.trim() ||
        p.name.length > 32 ||
        list.some((x) => x.id === p.id)
      )
        continue;
      list.push({ id: p.id, name: p.name.trim() });
    }
  }
  if (!list.some((p) => p.id === "default")) list.unshift(defaultPlayer);
  return {
    list,
    active: list.find((p) => p.id === saved?.active)?.id || "default",
  };
}
export const playerId = players().active;
export const profileKey = (suffix) =>
  playerId === "default"
    ? "replay." + suffix
    : "rasterplay." + playerId + "." + suffix;
export function selectedCore(info) {
  try {
    const override = localStorage.getItem(profileKey("core." + info.id));
    if (info.alternatives.includes(override)) return override;
  } catch {}
  return info.core;
}

export function updatePlayers(action, name = "", id = playerId) {
  const state = players();
  if (action === "switch") {
    if (!state.list.some((p) => p.id === id))
      return "Player unavailable. Reload this page.";
    state.active = id;
  } else {
    name = name.trim();
    if (!name || name.length > 32) return "Enter a name of 1 to 32 characters.";
    if (
      state.list.some(
        (p) =>
          (action === "add" || p.id !== id) &&
          p.name.toLowerCase() === name.toLowerCase(),
      )
    )
      return "Choose a different player name.";
    if (action === "add") {
      const uuid = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      state.list.push({ id: uuid, name });
    } else if (action === "rename") {
      const player = state.list.find((p) => p.id === id);
      if (!player) return "Player unavailable. Reload this page.";
      player.name = name;
    } else return "Unknown profile action.";
  }
  if (!store(playersKey, state))
    return "This browser could not save the profile.";
  return "";
}

export const defaultKeys = {
  search: "/",
  left: "ArrowLeft",
  right: "ArrowRight",
  play: "Enter",
};
export function keyLabel(k) {
  return k === " "
    ? "Space"
    : k.startsWith("Arrow")
      ? k.slice(5)
      : k.length === 1
        ? k.toUpperCase()
        : k;
}
export function validKey(k) {
  return (
    typeof k === "string" &&
    (/^[ -~]$/.test(k) ||
      ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Enter"].includes(k))
  );
}
export const choices = {
  view: ["shelf", "list", "spotlight"],
  start: ["disks", "all", "favourites", "recent"],
  system: ["all", "cpc", "amiga", ...emulatorSystems.keys()],
  density: ["comfortable", "compact", "large"],
  cpcStart: ["auto", "ask", "catalogue"],
  cpcVideoMode: ["hd", "tv"],
  amigaModel: ["auto", "A500", "A500PLUS", "A600", "A1200", "A4000"],
  chip: ["auto", "1", "2", "4"],
  speed: ["400", "100", "200", "800"],
  amigaVideo: ["PAL auto", "NTSC auto", "PAL", "NTSC"],
  amigaCpuModel: [
    "auto",
    "68000",
    "68010",
    "68020",
    "68030",
    "68040",
    "68060",
  ],
  amigaCpuCompatibility: ["memory", "normal", "compatible", "exact"],
  amigaImmediateBlits: ["waiting", "false", "immediate"],
  amigaCollision: ["playfields", "none", "sprites", "full"],
};
const kickstartChoice = (value) =>
  value === "auto" || value === "aros" || !!kickstartById(value) ? value : null;
export const amigaOptionKeys = [
  "amigaVideo",
  "amigaCpuModel",
  "amigaCpuCompatibility",
  "amigaImmediateBlits",
  "amigaCollision",
];
export const amigaOptionDefaults = {
  amigaVideo: "PAL auto",
  amigaCpuModel: "auto",
  amigaCpuCompatibility: "memory",
  amigaImmediateBlits: "waiting",
  amigaCollision: "playfields",
};
const numbers = {
  cpcVolume: { min: 0, max: 100, fallback: 80 },
  cpcDelayInitial: { min: 1, max: 1000, fallback: 160 },
  cpcWarpFrames: { min: 0, max: 2500, fallback: 490 },
};
const flags = [
  "history",
  "filenames",
  "groupDisks",
  "artwork",
  "coverFirst",
  "cpcShowPause",
  "cpcShowVideo",
  "cpcShowVolume",
];
export function validated(input = {}) {
  const prefs = { keys: { ...defaultKeys }, overrides: {} };
  for (const [k, values] of Object.entries(choices)) {
    prefs[k] = values.includes(input?.[k]) ? input[k] : values[0];
  }
  for (const [k, { min, max, fallback }] of Object.entries(numbers)) {
    const value = input?.[k];
    prefs[k] =
      Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  }
  for (const k of flags)
    prefs[k] = typeof input?.[k] === "boolean" ? input[k] : true;
  prefs.amigaKickstart = kickstartChoice(input?.amigaKickstart) || "auto";
  if (!prefs.history && prefs.start === "recent") prefs.start = "disks";
  const codes = Object.keys(defaultKeys).map((k) => input?.keys?.[k]);
  if (
    codes.every(validKey) &&
    new Set(codes.map((k) => k.toLowerCase())).size === codes.length
  )
    for (const k in defaultKeys) prefs.keys[k] = input.keys[k];
  for (const [id, item] of Object.entries(input?.overrides ?? {})) {
    if (
      !gameId.test(id) ||
      !choices.amigaModel.includes(item?.model) ||
      !choices.speed.includes(item?.speed) ||
      !choices.chip.includes(item?.chip) ||
      typeof item?.name !== "string"
    )
      continue;
    const override = {
      name: item.name.slice(0, 512),
      model: item.model,
      speed: item.speed,
      chip: item.chip,
    };
    const kickstart = kickstartChoice(item?.kickstart);
    if (kickstart) override.kickstart = kickstart;
    for (const key of amigaOptionKeys)
      if (choices[key].includes(item?.[key])) override[key] = item[key];
    if (["adf", "dms", "hdf"].includes(item?.format))
      override.format = item.format;
    prefs.overrides[id] = override;
  }
  return prefs;
}
const prefsKey = profileKey("preferences.v1");
export function getPreferences() {
  const data = read(prefsKey);
  if (data) {
    // Older releases stored CPC even when the player left it as the default.
    if (data.system === "cpc" && data.explicitCpcStartup !== true)
      data.system = "all";
    // They also stored AROS, the only default before Automatic.
    if (data.amigaKickstart === "aros" && data.explicitAros !== true)
      data.amigaKickstart = "auto";
    return validated(data);
  }
  // Earlier Replay releases used a plain view name. No migration of favourites
  // or history needed as the initial player continues to use the old keys.
  let view;
  try {
    view = localStorage.getItem(profileKey("view"));
  } catch {}
  return validated({ view });
}
function storePreferences(input) {
  const prefs = validated(input);
  // A CPC choice reaching this point came from an explicit save or a
  // previously marked preference. Store both together in one write.
  if (prefs.system === "cpc") prefs.explicitCpcStartup = true;
  if (prefs.amigaKickstart === "aros") prefs.explicitAros = true;
  return store(prefsKey, prefs);
}
export function savePreferences(patch) {
  return storePreferences({ ...getPreferences(), ...patch });
}

// Serialise read-modify-write cycles across cooperating tabs. Callers that
// edit a nested collection (for example one game's override) should pass a
// function so the change is applied to the newest snapshot inside the lock.
export async function updatePreferences(update) {
  try {
    return await withStorageLock(() => {
      const current = getPreferences();
      const patch =
        typeof update === "function" ? update(current) : update;
      if (!patch || typeof patch !== "object") return false;
      return storePreferences({ ...current, ...patch });
    });
  } catch {
    return false;
  }
}

// CPC defaults are read at launch so Restart picks up edits in the settings tab.
export function cpcProfile() {
  const prefs = getPreferences();
  return {
    videoMode: prefs.cpcVideoMode,
    volume: prefs.cpcVolume,
    showPause: prefs.cpcShowPause,
    showVideo: prefs.cpcShowVideo,
    showVolume: prefs.cpcShowVolume,
    delayInitial: prefs.cpcDelayInitial,
    warpFrames: prefs.cpcWarpFrames,
  };
}

export function amigaFirmwareChoice(item, preferences) {
  // Re-read at launch unless the caller supplies one coherent snapshot.
  const prefs = preferences ?? getPreferences();
  const custom = item?.id ? prefs.overrides[item.id] : null;
  const choice = custom?.kickstart ?? prefs.amigaKickstart;
  const rom = kickstartById(choice);
  // Respect a firmware chosen for this one game, and AROS as the default.
  if (custom?.kickstart || !rom) return choice;
  // A default for older machines can't start an AGA game. Nor does a default
  // suit a game that needs another Kickstart or has its own machine.
  const needed = neededKickstart(item);
  const unsuitable =
    (agaGame.test(item?.name) && !rom.aga) ||
    (needed && !hasVersion(rom, needed)) ||
    (custom && custom.model !== "auto" &&
      modelFamily(custom.model) !== modelFamily(rom.model));
  return unsuitable ? "auto" : choice;
}

// "Kickstart 2.04" and "2.05" both answer to "2.0".
const hasVersion = (rom, version) => rom.name.startsWith("Kickstart " + version);

const agaGame = /\b(AGA|A1200|A4000|CD32)\b/i;
// Most floppy games were written for Kickstart 1.3. Later machines come last.
const floppyOrder = ["A500", "A500PLUS", "A600", "A1200", "A4000"];
const hardDiskOrder = ["A1200", "A4000", "A600", "A500PLUS"];

// Kickstarts worth trying for a game, best first. Every one suits the game
// and any model the player chose. With none of them, the game uses AROS.
export function automaticKickstarts(item, preferences) {
  const prefs = preferences ?? getPreferences();
  const custom = prefs.overrides[item.id];
  const tagged = agaGame.test(item.name);
  const model = custom?.model ?? (tagged ? "auto" : prefs.amigaModel);
  const order = model !== "auto"
    ? [modelFamily(model)]
    : tagged || item.format === "hdf" ? hardDiskOrder : floppyOrder;
  const needed = neededKickstart(item);
  // An Amiga 1200 comes first for games that need 3.x. Without the right ROM, a
  // later one suits games that need 2.0 or more. Then use the player's default.
  const fit = (rom) => {
    if (!needed) return 0;
    if (hasVersion(rom, needed))
      return needed[0] === "3" ? hardDiskOrder.indexOf(modelFamily(rom.model)) : 0;
    if (needed >= "2" && rom.name > "Kickstart " + needed) return 10;
    return rom.id === prefs.amigaKickstart ? 11 : 12;
  };
  // Within a machine, the last release is best: 1.3 over 1.2, 3.1 over 3.0.
  return KICKSTARTS
    .filter((rom) => order.includes(modelFamily(rom.model)) && (!tagged || rom.aga))
    .sort((a, b) =>
      fit(a) - fit(b) ||
      order.indexOf(modelFamily(a.model)) - order.indexOf(modelFamily(b.model)) ||
      parseFloat(b.revision) - parseFloat(a.revision))
    .map((rom) => rom.id);
}

// Remembers a Kickstart for one game, or forgets it with "auto". The game's
// other settings stay as they are.
export function rememberKickstart(item, choice) {
  return updatePreferences((prefs) => {
    const { [item.id]: old, ...others } = prefs.overrides;
    const usual = amigaProfile({ item, preferences: { ...prefs, overrides: {} } });
    const { kickstart, ...game } = old ?? {
      name: item.name,
      chip: usual.chip,
      speed: usual.speed,
      format: item.format,
    };
    // Follow the ROM's own machine, or the two could disagree.
    game.model = "auto";
    if (choice !== "auto") game.kickstart = choice;
    const custom = game.kickstart || game.chip !== usual.chip ||
      game.speed !== usual.speed || amigaOptionKeys.some((key) => key in game);
    return { overrides: custom ? { ...others, [item.id]: game } : others };
  });
}

const puaeModel = (model) => (model === "A4000" ? "A4030" : model);
const modelFamily = (model) =>
  model === "A4030" || model === "A4040" ? "A4000" : model;
const agaModel = (model) =>
  ["A1200", "A4000", "A4030", "A4040"].includes(model);

export function amigaProfile({
  item,
  rom,
  kickstart,
  firmwareSource,
  preferences,
}) {
  // Re-read at launch unless the caller supplies one coherent snapshot.
  const prefs = preferences ?? getPreferences();
  const custom = prefs.overrides[item.id];
  const tagged = agaGame.test(item.name);
  const compatible =
    !tagged && (item.format === "adf" || item.format === "dms");
  // This release needs 2 MB unless the player explicitly chose a profile.
  const expanded =
    !custom &&
    compatible &&
    /^1st Division Manager\s*\(1992\).*\[cr Nemesis\]/i.test(item.name);
  // A legacy caller may supply only bytes. Main always supplies the validated
  // descriptor, including for the one-game Kickstart 1.3 picker.
  const selected = kickstart
    ? { ...kickstart }
    : rom
      ? { ...legacyA500 }
      : null;
  const source = firmwareSource ?? (selected ? "one-off" : "aros");
  const requestedModel =
    custom?.model ?? (tagged ? "auto" : prefs.amigaModel);
  let model = requestedModel;
  let firmwareError = "";
  if (selected) {
    if (tagged && !selected.aga) {
      firmwareError =
        "This AGA game needs an Amiga 1200 or 4000 Kickstart. Choose a compatible ROM or AROS in Settings.";
    } else if (source === "one-off") {
      // Preserve the original session-only A500 Kickstart 1.3 behaviour.
      model = "A500";
    } else {
      // Automatic model follows the selected firmware rather than PUAE's
      // media-based guess (A500 for floppies, A1200 for hard disks).
      if (model === "auto") model = selected.model;
      if (modelFamily(model) !== modelFamily(selected.model))
        firmwareError =
          "The selected Kickstart is for " +
          selected.modelName +
          ". Choose a matching Amiga model or a different Kickstart in Settings.";
    }
  } else if (tagged && model !== "auto" && !agaModel(model)) {
    firmwareError =
      "This AGA game needs the Amiga 1200 or 4000 model. Change the machine settings or use AROS.";
  }
  return {
    playerId,
    custom: !!custom,
    compatible,
    expanded,
    rom,
    kickstart: selected ?? undefined,
    firmwareSource: source,
    firmwareError,
    model,
    puaeModel: puaeModel(model),
    chip: custom?.chip ?? (expanded ? "4" : tagged ? "auto" : prefs.chip),
    speed: custom?.speed ?? prefs.speed,
    video: custom?.amigaVideo ?? prefs.amigaVideo,
    cpuModel: custom?.amigaCpuModel ?? prefs.amigaCpuModel,
    cpuCompatibility:
      custom?.amigaCpuCompatibility ?? prefs.amigaCpuCompatibility,
    immediateBlits:
      custom?.amigaImmediateBlits ?? prefs.amigaImmediateBlits,
    collision: custom?.amigaCollision ?? prefs.amigaCollision,
  };
}

// EmulatorJS restores saved core options by gameName. Keep the historical
// names for unchanged AROS/one-off profiles, and isolate firmware or any
// machine-affecting curated setting that differs from those defaults.
export function amigaGameName(item, profile) {
  const firmware =
    profile.kickstart ?? (profile.rom ? legacyA500 : null);
  const legacy13 = firmware?.id === legacyA500.id;
  const model = profile.model ?? "auto";
  const chip = profile.chip ?? "auto";
  const speed = profile.speed ?? "400";
  let gameName =
    item.id +
    (legacy13 ? "-13" : !firmware && profile.expanded ? "-2m" : "");
  if (profile.playerId && profile.playerId !== "default")
    gameName += "-" + profile.playerId;
  const chipDefault = profile.expanded ? "4" : "auto";
  if (
    profile.custom ||
    (!firmware && model !== "auto") ||
    chip !== chipDefault ||
    speed !== "400"
  )
    gameName += "-" + [model, chip, speed].join("-");
  if (firmware && !legacy13) {
    const tag = (firmware.filename || firmware.id || "custom").replace(
      /[^a-z0-9]+/gi,
      "_",
    );
    gameName += "-fw-" + tag;
  }
  const options = {
    video: profile.video ?? amigaOptionDefaults.amigaVideo,
    cpu: profile.cpuModel ?? amigaOptionDefaults.amigaCpuModel,
    compatibility:
      profile.cpuCompatibility ??
      amigaOptionDefaults.amigaCpuCompatibility,
    blits:
      profile.immediateBlits ?? amigaOptionDefaults.amigaImmediateBlits,
    collision:
      profile.collision ?? amigaOptionDefaults.amigaCollision,
  };
  const changed =
    options.video !== amigaOptionDefaults.amigaVideo ||
    options.cpu !== amigaOptionDefaults.amigaCpuModel ||
    options.compatibility !==
      amigaOptionDefaults.amigaCpuCompatibility ||
    options.blits !== amigaOptionDefaults.amigaImmediateBlits ||
    options.collision !== amigaOptionDefaults.amigaCollision;
  if (changed)
    gameName +=
      "-opts-" +
      Object.values(options)
        .map((value) => String(value).replace(/[^a-z0-9]+/gi, "_"))
        .join(".");
  return gameName;
}
