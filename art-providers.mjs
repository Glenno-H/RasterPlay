// Provider requests use public system catalogues. ROM filenames are matched locally.
import { createHash } from "node:crypto";
import { launchbox, launchboxImages, launchboxSystems } from "./launchbox.mjs";
import { describeRelease, titleKey } from "./titles.mjs";

const api = "https://api.github.com/repos/";
const raw = "https://raw.githubusercontent.com/";
const slotArt = "https://felipecpaiva.github.io/slot-nes-snes-art/";
const archive = "https://archive.org/";
export const imageHosts = ["raw.githubusercontent.com", "felipecpaiva.github.io",
  new URL(launchboxImages).host, new URL(archive).host];
const kinds = ["cover", "screen", "title", "logo"];
const libretroSystems = {
  cpc: "Amstrad - CPC",
  amiga: "Commodore - Amiga",
  nes: "Nintendo - Nintendo Entertainment System",
  snes: ["Nintendo - Super Nintendo Entertainment System", "Nintendo - Satellaview"],
  n64: "Nintendo - Nintendo 64",
  gb: "Nintendo - Game Boy",
  gbc: "Nintendo - Game Boy Color",
  gba: "Nintendo - Game Boy Advance",
  megadrive: "Sega - Mega Drive - Genesis",
  mastersystem: "Sega - Master System - Mark III",
  gamegear: "Sega - Game Gear",
  sg1000: "Sega - SG-1000",
  sega32x: "Sega - 32X",
  pce: "NEC - PC Engine - TurboGrafx 16",
  atari2600: "Atari - 2600",
  atari7800: "Atari - 7800",
  c64: "Commodore - 64",
  zxspectrum: "Sinclair - ZX Spectrum",
  wonderswan: ["Bandai - WonderSwan", "Bandai - WonderSwan Color"],
  ngp: ["SNK - Neo Geo Pocket", "SNK - Neo Geo Pocket Color"],
  vb: "Nintendo - Virtual Boy",
  doom: "DOOM",
  sgx: "NEC - PC Engine SuperGrafx",
  zx81: "Sinclair - ZX 81",
  atari5200: "Atari - 5200",
  lynx: "Atari - Lynx",
  jaguar: "Atari - Jaguar",
  coleco: "Coleco - ColecoVision",
  intv: "Mattel - Intellivision",
  vic20: "Commodore - VIC-20",
  plus4: "Commodore - Plus-4",
  pet: "Commodore - PET",
  cpcalt: "Amstrad - CPC",
  fds: "Nintendo - Family Computer Disk System",
  nds: "Nintendo - Nintendo DS",
  psx: "Sony - PlayStation",
  saturn: "Sega - Saturn",
  segacd: "Sega - Mega-CD - Sega CD",
  pcecd: "NEC - PC Engine CD - TurboGrafx-CD",
  pcfx: "NEC - PC-FX",
  "3do": "The 3DO Company - 3DO",
  arcade: "FBNeo - Arcade Games",
  mame: "MAME",
  dos: "DOS",
  psp: "Sony - PlayStation Portable",
  "3ds": "Nintendo - Nintendo 3DS",
};
export const providers = [
  { id: "libretro", name: "Libretro", systems: Object.keys(libretroSystems), kinds },
  // One download covers every system, so the queue asks for them together.
  { id: "launchbox", name: "LaunchBox Games Database", systems: launchboxSystems, kinds, bulk: true },
  // Many of these show a BASIC prompt, so a person has to pick the good ones.
  { id: "archive", name: "Internet Archive", systems: ["cpc"], kinds: ["screen"], manual: true },
  { id: "progetto-snaps", name: "progetto-SNAPS", systems: ["arcade", "mame"], kinds: ["screen", "title"] },
  { id: "slot-art", name: "Slot Art (ScreenScraper)", systems: ["nes", "snes"], kinds: ["logo"] },
];

const computers = new Set(["cpc", "cpcalt", "amiga"]);
const directories = new Map([
  ["Named_Boxarts", "cover"], ["Named_Snaps", "screen"],
  ["Named_Titles", "title"], ["Named_Logos", "logo"],
]);
const imageFile = /^([^/\\\u0000-\u001f]{1,240})\.(png|jpe?g|webp)$/iu;
const segment = encodeURIComponent;

function entry(name, kind, url, hints = {}) {
  return {
    id: createHash("sha256").update(kind + "\0" + url).digest("hex"),
    name, kind, url, ...hints,
  };
}

async function readText(url, { signal, fetchImpl }, limit = 20 * 1024 * 1024) {
  const timeout = AbortSignal.timeout(30000);
  const response = await fetchImpl(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error", headers: { "User-Agent": "RasterPlay-Artwork" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0")
      throw Error("Artwork catalogue provider rate limit reached. Try again later.");
    throw Error("Artwork catalogue request failed (HTTP " + response.status + ")");
  }
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error("Artwork catalogue is missing or exceeds its size limit");
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > limit) throw Error("Artwork catalogue exceeds its size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length).toString("utf8");
}

async function tree(repository, ref, recursive, options) {
  const endpoint = api + repository + "/git/trees/" + ref + (recursive ? "?recursive=1" : "");
  const data = JSON.parse(await readText(endpoint, options));
  if (!Array.isArray(data?.tree) || data.truncated || data.tree.length > 100000)
    throw Error("Artwork catalogue tree is incomplete");
  return data.tree;
}

const doomAliases = new Map([
  ["Doom", "doom"],
  ["Doom (v1.9)", "doom"],
  ["Doom (v1.9) (Demo)", "doom1"],
  ["Doom II - Hell on Earth", "doom2"],
  ["Doom II - Hell on Earth (v1.9)", "doom2"],
  ["Final Doom - Evilution", "tnt"],
  ["Final Doom - The Plutonia Experiment", "plutonia"],
  ["Freedoom - Phase 1 (v0.11.3)", "freedoom1"],
  ["Freedoom - Phase 2 (v0.11.3)", "freedoom2"],
]);

function regularFile(record) {
  return record?.type === "blob" && (record.mode === "100644" || record.mode === "100755") &&
    typeof record.path === "string";
}

const database = raw + "libretro/libretro-database/HEAD/metadat/";
const arcadeDats = new Map([
  ["arcade", "fbneo-split/FBNeo%20-%20Arcade%20Games.dat"],
  ["mame", "mame-nonmerged/MAME%202003-Plus.dat"],
]);

async function arcadeAliases(system, options) {
  const aliases = new Map();
  if (!arcadeDats.has(system)) return aliases;
  const text = await readText(database + arcadeDats.get(system), options);
  for (const block of text.split(/^game \($/m)) {
    const name = /^\s*name "([^"\r\n]+)"\s*$/m.exec(block)?.[1];
    const code = /^\s*rom \( name "?([a-z\d_-]{1,64})\.zip(?:"| )/im.exec(block)?.[1];
    if (!name || !code) continue;
    const key = fold(name);
    aliases.set(key, aliases.has(key) && aliases.get(key) !== code ? null : code);
  }
  return aliases;
}

async function libretro(system, options) {
  const repos = [libretroSystems[system]].flat();
  const aliases = arcadeAliases(system, options);
  const catalogues = repos.map(async (label, index) => {
    const repo = "libretro-thumbnails/" + label.replaceAll(" ", "_");
    const [records, arcadeNames] = await Promise.all([tree(repo, "HEAD", true, options), aliases]);
    const entries = [];
    for (const record of records) {
      if (!regularFile(record)) continue;
      const [folder, file, extra] = record.path.split("/");
      const kind = directories.get(folder);
      const name = file?.match(imageFile)?.[1];
      if (extra !== undefined || !kind || !name) continue;
      const hints = {};
      // Home computer dumps carry cracker and disk tags that no picture has.
      if (computers.has(system)) hints.loose = true;
      if (system === "snes") hints.satellaview = index === 1;
      if (system === "wonderswan") hints.format = index ? ".wsc" : ".ws";
      if (system === "ngp") hints.format = index ? ".ngc" : ".ngp";
      if (system === "doom" && doomAliases.has(name)) hints.alias = doomAliases.get(name);
      if (arcadeNames.size && arcadeNames.get(fold(name))) hints.alias = arcadeNames.get(fold(name));
      entries.push(entry(name, kind, raw + repo + "/HEAD/" + folder + "/" + segment(file), hints));
    }
    return entries;
  });
  return (await Promise.all(catalogues)).flat();
}

async function progetto(system, options) {
  const repository = "AntoPISA/MAME_SnapTitles";
  const [folders, aliases] = await Promise.all([
    tree(repository, "HEAD", false, options), arcadeAliases(system, options),
  ]);
  const sets = new Set(aliases.values());
  const images = await Promise.all([["snap", "screen"], ["titles", "title"]].map(async ([folder, kind]) => {
    const ref = folders.find(item => item?.path === folder && item.type === "tree")?.sha;
    if (typeof ref !== "string" || !/^[a-f\d]{40}$/.test(ref))
      throw Error("progetto-SNAPS catalogue folder is missing");
    const records = await tree(repository, ref, true, options);
    const entries = [];
    for (const record of records) {
      // Software-list entries are in subdirectories, so exclude them from arcade.
      if (!regularFile(record) || !/^[\da-z_-]{1,64}\.png$/i.test(record.path)) continue;
      const name = record.path.slice(0, -4);
      if (sets.has(name)) entries.push(entry(name, kind, raw + repository + "/HEAD/" + folder + "/" + record.path));
    }
    return entries;
  }));
  return images.flat();
}

// Slot Art publishes clear logos indexed by No-Intro CRC. Match titles with
// the public DAT. The DAT and the licence belong to their respective sources.
async function slotLogos(system, options) {
  const folder = system === "nes" ? "NES" : "SNES";
  const dat = database + "no-intro/" +
    segment([libretroSystems[system]].flat()[0]) + ".dat";
  const [indexText, titles] = await Promise.all([
    readText(slotArt + "index.json", options, 2 * 1024 * 1024),
    readText(dat, options, 8 * 1024 * 1024),
  ]);
  const index = JSON.parse(indexText);
  if (!index || typeof index !== "object" || Array.isArray(index))
    throw Error("Slot Art catalogue is invalid");
  const entries = new Map();
  const duplicates = new Set();
  const extensions = system === "nes" ? /\.(?:nes|unh)$/i : /\.sfc$/i;
  for (const match of titles.matchAll(/^\s*rom \( name "([^"\r\n]{1,245})" [^\r\n]*?\bcrc ([A-Fa-f\d]{8})\b/gm)) {
    const [, name, crc] = match;
    const key = crc.toUpperCase();
    const expected = folder + "/wheel/" + key + ".png";
    if (!extensions.test(name) || index[key]?.wheel !== expected || duplicates.has(key)) continue;
    const stem = name.replace(extensions, "");
    if (!entries.has(stem)) entries.set(stem, entry(stem, "logo", slotArt + expected));
    duplicates.add(key);
  }
  return [...entries.values()];
}

// Emulator screenshots of the archive's own CPC disks. The Amiga collection is
// left out: many of its pictures show a disk that failed to start.
async function archiveScreens(system, options) {
  const query = new URLSearchParams({ q: "collection:softwarelibrary_cpc AND mediatype:software", rows: "10000", output: "json" });
  for (const name of ["identifier", "title"]) query.append("fl[]", name);
  const docs = JSON.parse(await readText(archive + "advancedsearch.php?" + query, options))?.response?.docs;
  if (!Array.isArray(docs)) throw Error("Internet Archive catalogue is invalid");
  return docs.filter(({ identifier, title }) => typeof title === "string" && title.length <= 240 &&
    /^[\w.-]{1,100}$/.test(identifier)).map(({ identifier, title }) =>
    entry(title, "screen", archive + "services/img/" + identifier, { loose: true }));
}

export async function catalogue(providerId, systemId, { signal, fetchImpl = fetch, systems, share } = {}) {
  const provider = providers.find(({ id }) => id === providerId);
  if (!provider?.systems.includes(systemId)) throw Error("Artwork provider does not support this system");
  const options = { signal, fetchImpl };
  const read = { libretro, "progetto-snaps": progetto, "slot-art": slotLogos, archive: archiveScreens,
    launchbox: async system => {
      const wanted = [...new Set([system, ...(systems ?? [])])].filter(id => provider.systems.includes(id));
      const found = await launchbox(wanted, { ...options, entry });
      for (const [id, items] of found) if (id !== system && items.length) await share?.(id, items);
      return found.get(system);
    } };
  const entries = await read[providerId](systemId, options);
  if (!entries.length) throw Error("Artwork provider returned an empty catalogue");
  return [...new Map(entries.map(item => [item.id, item])).values()];
}

const regions = new Map(Object.entries({
  world: "world", usa: "usa", us: "usa", u: "usa",
  europe: "europe", eu: "europe", e: "europe",
  japan: "japan", jp: "japan", j: "japan",
  germany: "germany", de: "germany",
  france: "france", fr: "france", spain: "spain", es: "spain",
  italy: "italy", it: "italy", brazil: "brazil", br: "brazil",
  korea: "korea", kr: "korea", australia: "australia", au: "australia",
  canada: "canada", ca: "canada", china: "china", cn: "china",
  asia: "asia", taiwan: "taiwan", tw: "taiwan", uk: "uk", gb: "uk",
  netherlands: "netherlands", nl: "netherlands", sweden: "sweden", se: "sweden",
  russia: "russia", ru: "russia",
}));
const languages = /^(?:en|ja|fr|de|es|it|nl|pt|sv|no|da|fi|zh|ko|pl|ru|hu|cs)(?:\s*,\s*(?:en|ja|fr|de|es|it|nl|pt|sv|no|da|fi|zh|ko|pl|ru|hu|cs))*$/i;
const regionPriority = ["world", "usa", "europe", "uk", "japan"];
const suffix = /\s*(?:\(([^()]*)\)|\[([^\[\]]*)\])$/u;
const regionAliases = new Map([
  ["united states", "usa"], ["united kingdom", "uk"],
  ["south korea", "korea"], ["north america", "usa"], ["ntsc-u", "usa"], ["ntsc-j", "japan"],
]);

function canonical(value) {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").trim();
}

function fold(value) {
  return canonical(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function describe(stem) {
  let title = stem.trim();
  const location = new Set();
  const variants = [];
  let revision = "", year = "", publisher = "", disc = 0;
  const datedPublisher = /\((?:19|20)[\dx]{2}(?:-\d{2}){0,2}\)\(([^()]+)\)/i.exec(title)?.[1];

  for (let match; (match = suffix.exec(title)); title = title.slice(0, match.index).trim()) {
    const tag = canonical(match[1] ?? match[2]);
    const parts = tag.split(/\s*,\s*/).map(value => regions.get(value) ?? regionAliases.get(value));
    const disk = /^(?:disk|disc|side)\s+([a-z]|\d{1,2})(?: of \d{1,2})?$/i.exec(tag);
    if (match[1] && parts.every(Boolean) && !(parts.length > 1 && languages.test(tag))) {
      parts.forEach(region => location.add(region));
    } else if (disk) {
      disc = disk[1] === "a" ? 1 : Number(disk[1]) || 2;
    } else if (/^(?:rev(?:ision)?\s+[a-z\d.]+|v\d+(?:\.[\da-z]+)*)$/i.test(tag)) {
      revision = tag;
    } else if (/^(?:19|20)[\dx]{2}(?:-\d{2}){0,2}$/i.test(tag)) {
      year = tag.slice(0, 4);
    } else if (datedPublisher && tag === canonical(datedPublisher)) {
      publisher = fold(tag);
    } else if (tag && tag !== "!" && !(match[1] && languages.test(tag))) {
      variants.push(tag);
    }
  }
  // No-Intro puts an article at the end of some titles.
  title = title.replace(/^(.+), (the|a|an)$/i, "$2 $1");
  return { key: fold(title), full: fold(stem), location, revision, year, publisher, disc, variants: variants.join("\0") };
}

function regionScore(game, art) {
  if (game.size) {
    if (!art.size) return 10;
    if ([...game].some(region => art.has(region))) return 35 + Number(game.size === art.size);
    if (art.has("world")) return 20;
    return -1;
  }
  if (!art.size) return 30;
  const prefer = regionPriority.findIndex(region => art.has(region));
  return prefer < 0 ? 0 : 25 - prefer;
}

function score(game, art, item) {
  if (game.format && /^\.(?:wsc?|ng[pc])$/.test(game.format) && item.format && game.format !== item.format)
    return -1;
  if (game.format === ".bs" && item.satellaview === false) return -1;
  if (/^\.(?:sfc|swc|fig)$/.test(game.format) && item.satellaview === true && !/^bs\b/.test(game.key))
    return -1;
  if (item.alias && game.full === fold(item.alias)) return 150;
  if (game.variants !== art.variants ||
      (game.year && art.year && game.year !== art.year) ||
      (game.publisher && art.publisher && game.publisher !== art.publisher)) return -1;
  if (game.full === art.full) return 100 + Number(game.disc === 1);
  const region = regionScore(game.location, art.location);
  if (region < 0 || (game.disc && art.disc && game.disc !== art.disc)) return -1;
  return region + 4 * Number(game.revision === art.revision) +
    4 * Number(Boolean(game.year && game.year === art.year)) +
    4 * Number(Boolean(game.publisher && game.publisher === art.publisher)) +
    Number(game.disc === art.disc) + Number(game.disc === 1);
}

const noLabels = new Set();
// The same key that stacks the library, so a picture reaches every version.
function looseKeys({ name, title, names = [] }) {
  if (title) return [title, ...names].map(titleKey);
  return [describeRelease({ name: name + ".x", format: "x" }, "amiga", noLabels).key];
}

function looseScore(game, art, item) {
  // A listing or a remake decades apart is a different game. Later dates
  // belong to the person who copied the disk.
  const year = Number(game.year), other = Number(item.year ?? art.year);
  if (year && year < 2000 && other && Math.abs(year - other) > 4) return -Infinity;
  return Math.max(0, regionScore(game.location, art.location)) - 40 * (item.rank ?? 0) -
    100 * Number(art.disc > 1);
}

// Satellaview broadcasts have two naming habits: "BS Goods Press 6gatsu Gou" and
// "GoodsPress - 6 Gatsugou". Compare the letters, and keep the issue or episode
// number strict, since those are separate broadcasts.
const broadcastWords = new Set(("bs dai wa hanashi wanashi shuu kan gou gatsu gatsugou kai hen ban " +
  "no wo o ni de the vol volume version magazine").split(" "));

function broadcast(name) {
  const words = canonical(name.replace(/\s*(?:\([^()]*\)|\[[^\[\]]*\])/g, "")).replace(/['’]/g, "").match(/[a-z]+|\d+/g) ?? [];
  const letters = words.filter(word => !/\d/.test(word) && !broadcastWords.has(word)).join("");
  const pairs = new Map();
  for (let i = 1; i < letters.length; i++) {
    const pair = letters.slice(i - 1, i + 1);
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  return { letters, pairs, numbers: words.filter(word => /\d/.test(word)).map(Number).sort((a, b) => a - b).join() };
}

function likeness(a, b) {
  let shared = 0;
  for (const [pair, count] of a.pairs) shared += Math.min(count, b.pairs.get(pair) ?? 0);
  return 2 * shared / Math.max(1, a.letters.length + b.letters.length - 2);
}

function matchBroadcast(stem, known) {
  const game = broadcast(stem);
  const best = new Map();
  for (const { item, art } of known) {
    const value = likeness(game, art);
    // Some files leave the week out: "F-ZERO Grand Prix Ace League".
    if (game.numbers !== art.numbers && (game.numbers || value < 0.95)) continue;
    const top = best.get(item.kind) ?? { value: 0, next: 0 };
    if (value > top.value) {
      best.set(item.kind, { value, item, letters: art.letters,
        next: art.letters === top.letters ? top.next : top.value });
    } else if (art.letters !== top.letters) top.next = Math.max(top.next, value);
  }
  // Two titles that fit about equally well are a guess.
  return [...best].filter(([, { value, next }]) => value >= 0.59 && value - next >= 0.05)
    .map(([kind, { item }]) => [kind, item]);
}

// An exact release wins. For loose catalogues, any picture of the same title
// will do when there's no exact one. The library passes the title's stack key.
export function prepareMatches(entries) {
  const index = new Map(), titles = new Map(), broadcasts = [];
  const add = (map, key, value) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const item of entries) {
    if (!kinds.includes(item.kind) || typeof item.name !== "string") continue;
    const art = describe(item.name);
    if (!item.title) for (const key of new Set([art.key, item.alias && fold(item.alias)])) add(index, key, { art, item });
    if (item.satellaview) broadcasts.push({ item, art: broadcast(item.name) });
    if (item.loose) for (const key of new Set(looseKeys(item))) add(titles, key, { art, item });
  }
  return (filenames, title) => {
    const best = new Map(), loose = new Map();
    for (const filename of filenames) {
      if (typeof filename !== "string") continue;
      const leaf = filename.split(/[\\/]/).at(-1);
      const stem = leaf.replace(/\.dsk\.gz$|\.[^.]+$/i, "");
      const game = { ...describe(stem), format: leaf.slice(stem.length).toLowerCase() };
      for (const { art, item } of index.get(game.key) ?? []) {
        const value = score(game, art, item);
        if (value < 0) continue;
        const existing = best.get(item.kind);
        if (!existing || value > existing.value) {
          best.set(item.kind, { value, item, ambiguous: false });
        } else if (value === existing.value && item.id !== existing.item.id) {
          existing.ambiguous = true;
        }
      }
      if (broadcasts.length && /^bs\b/.test(game.key))
        for (const [kind, item] of matchBroadcast(stem, broadcasts)) loose.set(kind, { value: 0, item });
      for (const { art, item } of titles.get(title ?? titleKey(game.key)) ?? []) {
        const value = looseScore(game, art, item);
        if (value > (loose.get(item.kind)?.value ?? -Infinity)) loose.set(item.kind, { value, item });
      }
    }
    const result = {};
    for (const [kind, { item }] of loose) result[kind] = item;
    for (const [kind, { item, ambiguous }] of best) {
      if (!ambiguous) result[kind] = item;
    }
    return result;
  };
}

export function matchArtwork(entries, filenames) {
  return prepareMatches(entries)(filenames);
}
