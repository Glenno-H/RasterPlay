import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, opendir, rmdir, statfs, unlink } from "node:fs/promises";
import { basename, extname, isAbsolute, join, normalize, resolve } from "node:path";
import { emulatorSystems } from "./app/systems.mjs";
import { formatOf, systems } from "./formats.mjs";

const aliases = new Map();
const aliasKey = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
for (const system of emulatorSystems.values()) {
  for (const alias of [system.id, system.label, system.name, ...system.name.split(" / ")]) {
    if (alias !== "Arcade" || system.id === "arcade") aliases.set(aliasKey(alias), system.id);
  }
}
for (const [id, names] of Object.entries({
  cpc: ["CPC", "Amstrad CPC", "Amstrad", "Amstrad CPC 464", "Amstrad CPC 6128", "Amstrad Amstrad CPC"],
  amiga: ["Amiga", "Commodore Amiga", "Commodore Amiga WHDLoad", "Amiga 500", "Amiga 1200"],
  nes: ["Famicom", "Nintendo NES", "Nintendo Nintendo Entertainment System"],
  snes: ["Super Famicom", "Nintendo SNES", "Super Nintendo Entertainment System", "Nintendo Super Nintendo Entertainment System"],
  gb: ["Nintendo Game Boy"],
  gbc: ["Game Boy Color", "Nintendo Game Boy Color"],
  gba: ["Nintendo GBA", "Nintendo Nintendo Game Boy Advance"],
  nds: ["NDS", "Nintendo Nintendo DS"],
  n64: ["Nintendo N64", "Nintendo Nintendo 64"],
  megadrive: ["Genesis", "Sega Genesis", "Sega Mega Drive Genesis"],
  zxspectrum: ["Spectrum", "Sinclair Spectrum"],
  segacd: ["Sega CD", "Mega CD", "Sega Mega CD"],
  pce: ["TurboGrafx 16", "NEC PC Engine", "NEC TurboGrafx 16"],
  pcecd: ["TurboGrafx CD", "NEC PC Engine CD"],
  psx: ["PS1", "PSone", "Sony PlayStation 1"],
  dos: ["MS-DOS", "DOSBox"],
  arcade: ["FBNeo", "FinalBurn Neo", "FinalBurn Alpha"],
  mame: ["MAME 2003", "MAME 2003 Plus"],
  ngp: ["Neo Geo Pocket Color", "SNK Neo Geo Pocket Color"],
})) {
  for (const name of names) aliases.set(aliasKey(name), id);
}

export function suggestSystem(folderName) {
  return aliases.get(aliasKey(folderName)) || "";
}

const regionNames = {
  au: "Australia", australia: "Australia", br: "Brazil", brazil: "Brazil",
  ca: "Canada", canada: "Canada", cn: "China", china: "China",
  de: "Germany", germany: "Germany", eu: "Europe", europe: "Europe",
  fr: "France", france: "France", jp: "Japan", japan: "Japan",
  kr: "Korea", korea: "Korea", us: "USA", usa: "USA", "united states": "USA",
  uk: "UK", "united kingdom": "UK", world: "World", global: "World",
};
const genreNames = new Map(["Action", "Adventure", "Arcade", "Educational", "Fighting", "Platformer",
  "Puzzle", "Racing", "RPG", "Shooter", "Simulation", "Sports", "Strategy"].map(name => [name.toLowerCase(), name]));
const fields = ["region", "year", "genre", "publisher", "release"];
const foldersAllowed = ["alphabet", ...fields, "custom"];

function regionName(value) {
  const names = value.split(/\s*,\s*/).map(part => Object.hasOwn(regionNames, part.toLowerCase())
    ? regionNames[part.toLowerCase()] : "");
  return names.every(Boolean) ? names.join(", ") : "";
}

export function metadata(relativePath) {
  const info = { region: "", year: "", genre: "", publisher: "", release: "" };
  const parts = relativePath.split("/");
  const name = parts.pop();
  const tags = [...name.matchAll(/\(([^()]+)\)|\[([^\[\]]+)\]/g)].map(match => match[1] || match[2]);
  for (const value of [...tags, ...parts.reverse()]) {
    const text = value.trim();
    if (!info.region) info.region = regionName(text);
    if (!info.year && /^(?:19|20)\d{2}$/.test(text)) info.year = text;
    if (!info.release && /^(?:rev(?:ision)?[ .-]*\w+|v\d[\w.]*|beta(?: \d+)?|proto(?:type)?|demo|sample|unlicensed)$/i.test(text))
      info.release = text;
    const match = /^(region|year|genre|publisher|release)\s*[:=]\s*(.+)$/i.exec(text);
    if (match && !info[match[1].toLowerCase()]) info[match[1].toLowerCase()] = match[2];
  }
  if (!info.genre) {
    for (const folder of parts) {
      if (suggestSystem(folder)) continue;
      info.genre = genreNames.get(folder.trim().toLowerCase()) || "";
      if (info.genre) break;
    }
  }
  return info;
}

const firmware = new Set([...emulatorSystems.values()].flatMap(system => (system.bios || []).map(bios => bios.name.toLowerCase())));
const setSidecars = new Set(["cue", "gdi", "ccd", "mds", "m3u", "m3u8", "toc", "sub", "sbi", "mdf"]);
const diskSetTag = /(?:^|[\s(_\[.-])(?:disc|disk|side|tape|part)[ _.-]*(?:\d+|[abcd])(?:[\s)\]_.-]|$)/i;
const archiveFormats = new Set(["zip", "7z", "rar"]);
const ignored = (name) => /^[.@]/.test(name) || /^(?:_?bios|_?archive|#recycle)$/i.test(name);
const groupFormats = new Set(["bin", "img", "iso", "chd", "wav", "flac", "adf", "dsk", "cso", "pbp"]);
const reservedPart = /^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i;
const maxEntries = 40_000;
const maxDepth = 18;
const GiB = 1024 ** 3;
const maxFileBytes = 2 * GiB;
const maxHashBytes = 32 * GiB;
const planLifetime = 15 * 60 * 1000;
const undoLifetime = 60 * 60 * 1000;
const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_WRONLY, O_CREAT, O_EXCL } = constants;
const readFlags = O_RDONLY | O_NOFOLLOW | O_NONBLOCK;

function problem(message, statusCode = 400) {
  return Object.assign(Error(message), { statusCode });
}

function cleanPart(value) {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= 255
    && !/[\\/\u0000-\u001f]/u.test(value) && !/^\.|[. ]$/.test(value) && !ignored(value) && !reservedPart.test(value);
}

function safeLabel(value) {
  const label = value.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-");
  return cleanPart(label) ? label : "";
}

function under(root, path) {
  return path === root || path.startsWith(root + "/");
}

function fdPath(dir, name = "") {
  return join("/proc/self/fd", String(dir.fd), name);
}

// The directory descriptor is pinned throughout every child operation.
async function openDirectory(root, parts, created) {
  let dir = await open("/", readFlags | O_DIRECTORY);
  try {
    const rootParts = root.slice(1).split("/");
    const components = [...rootParts, ...parts];
    for (const [index, part] of components.entries()) {
      const path = fdPath(dir, part);
      if (created && index >= rootParts.length) {
        try {
          await mkdir(path);
          const info = await lstat(path, { bigint: true });
          if (info.isDirectory()) created.set(components.slice(rootParts.length, index + 1).join("/"), directoryId(info));
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
      }
      const child = await open(path, readFlags | O_DIRECTORY);
      await dir.close();
      dir = child;
    }
    return dir;
  } catch (error) {
    await dir.close();
    throw error;
  }
}

function directoryId(info) {
  return info.dev + "/" + info.ino;
}

function stamp(info) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join("/");
}

async function inspect(file) {
  const info = await file.stat({ bigint: true });
  if (!info.isFile()) throw Error("This path is no longer a regular file");
  return { stamp: stamp(info), size: Number(info.size) };
}

async function entry(root, path, fn, created) {
  const parts = path.split("/");
  const name = parts.pop();
  const dir = await openDirectory(root, parts, created);
  try {
    return await fn(fdPath(dir, name), dir);
  } finally {
    await dir.close();
  }
}

async function readEntry(root, path, fn) {
  return entry(root, path, async location => {
    const file = await open(location, readFlags);
    try {
      return await fn(file, location);
    } finally {
      await file.close();
    }
  });
}

async function inventory(root, countAll = false) {
  const entries = new Map();
  let visited = 0;
  async function walk(dir, prefix, depth) {
    if (depth > maxDepth) throw problem("This folder is nested too deeply. Select a smaller source.", 413);
    const listing = await opendir(fdPath(dir));
    for await (const item of listing) {
      if (++visited > maxEntries) throw problem("This folder has too many entries. Select a smaller source.", 413);
      if (!countAll && ignored(item.name)) continue;
      const path = prefix + item.name;
      const location = fdPath(dir, item.name);
      if (item.isDirectory()) {
        if (countAll) entries.set(path, { type: "directory" });
        const child = await open(location, readFlags | O_DIRECTORY);
        try {
          await walk(child, path + "/", depth + 1);
        } finally {
          await child.close();
        }
      } else if (item.isFile()) {
        const info = await lstat(location, { bigint: true });
        if (info.isFile()) entries.set(path, { type: "file", stamp: stamp(info), size: Number(info.size) });
      } else if (countAll) {
        entries.set(path, { type: "other" });
      }
    }
  }
  const dir = await openDirectory(root, []);
  try {
    await walk(dir, "", 0);
    return new Map([...entries].sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1));
  } finally {
    await dir.close();
  }
}

async function digest(file, before, output) {
  if (before.size > maxFileBytes) throw Error("This file exceeds the organiser size limit");
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(256 * 1024);
  let position = 0;
  while (position < before.size) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, before.size - position), position);
    if (!bytesRead) throw Error("File changed while it was being read");
    hash.update(buffer.subarray(0, bytesRead));
    if (output) {
      let written = 0;
      while (written < bytesRead) {
        const { bytesWritten } = await output.write(buffer, written, bytesRead - written, position + written);
        if (!bytesWritten) throw Error("File could not be copied");
        written += bytesWritten;
      }
    }
    position += bytesRead;
  }
  if ((await inspect(file)).stamp !== before.stamp) throw Error("File changed while it was being read");
  return hash.digest("hex");
}

function fileFormat(name) {
  return name.toLowerCase().endsWith(".dsk.gz") ? "dsk.gz" : extname(name).slice(1).toLowerCase();
}

function targetFor(system, name, details, folderOrder, override) {
  if (!cleanPart(name)) return "";
  const title = override.title?.trim() || name;
  const letter = title.normalize("NFKD").at(0)?.toUpperCase();
  const groups = { ...details, alphabet: /^[A-Z]$/.test(letter) ? letter : "0-9 and Symbols", custom: override.custom };
  const parts = folderOrder.map(key => safeLabel(groups[key] || "") || "Unknown");
  return [system, ...parts, name].join("/");
}

function hasSidecar(parent, sidecars) {
  while (parent) {
    if (sidecars.has(parent)) return true;
    parent = parent.slice(0, parent.lastIndexOf("/", parent.length - 2) + 1);
  }
  return sidecars.has("");
}

function sourceRow(path, source, sidecars, references, folderOrder, overrides) {
  const parts = path.split("/");
  const name = parts.pop();
  const format = fileFormat(name);
  const override = Object.hasOwn(overrides, path) ? overrides[path] : {};
  const details = metadata(path);
  for (const field of fields) {
    if (override[field]?.trim()) details[field] = override[field].trim();
  }
  const candidates = systems.filter(system => formatOf(name, system));
  const hint = [...parts.reverse(), basename(source)].map(suggestSystem).find(Boolean);
  // CrocoDS is an alternative CPC player and shares the main three formats.
  const family = candidates.filter(system => system !== "cpcalt" || !candidates.includes("cpc"));
  const archive = archiveFormats.has(format);
  const system = override.system || (candidates.includes(hint) ? hint : "")
    || (family.length === 1 && !archive ? family[0] : "");
  const row = { source: path, system, candidates, metadata: details, target: "", status: "ready" };
  function mark(status, reason) {
    return { ...row, status, reason };
  }
  if (override.skip) return mark("skipped", "Skipped by your choice");
  if (firmware.has(name.toLowerCase())) return mark("unsupported", "Known firmware filename");
  const parent = path.slice(0, path.length - name.length);
  if (setSidecars.has(format) || references.has(path.toLowerCase()) || diskSetTag.test(name) || diskSetTag.test(parent)
    || (groupFormats.has(format) && hasSidecar(parent, sidecars))
    || (system === "dos" && ["com", "exe"].includes(format))) {
    return mark("unsupported", "May depend on other files in a disc, disk or game set");
  }
  if (!system && !candidates.length) return mark("unrecognised", "No supported format was identified");
  if (!system) return mark("ambiguous", archive ? "Choose the system for this archive" : "Choose a system for this file");
  if (!candidates.includes(system)) return mark("unsupported", "This format is unsupported for the chosen system");
  const target = targetFor(system, name, details, folderOrder, override);
  if (!target) return mark("unsupported", "The filename cannot be used safely in the destination");
  return { ...row, target };
}

function parsePreview(data) {
  const { offset = 0, limit = 50, folders = [], overrides = {} } = data;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > maxEntries || !Number.isInteger(limit) || limit < 1 || limit > 100)
    throw problem("Invalid preview page");
  if (!Array.isArray(folders) || folders.length > foldersAllowed.length || new Set(folders).size !== folders.length
    || folders.some(folder => !foldersAllowed.includes(folder)))
    throw problem("Invalid folder order");
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides))
    throw problem("Invalid file overrides");
  const entries = Object.entries(overrides);
  if (entries.length > 2_000) throw problem("Too many file overrides", 413);
  for (const [path, values] of entries) {
    if (path.length > 4096 || path.split("/").some(part => !part || part === "." || part === "..")
      || !values || typeof values !== "object" || Array.isArray(values)) throw problem("Invalid file override");
    for (const [key, value] of Object.entries(values)) {
      if (value === "" && key === "system") continue;
      if (key === "system" && systems.includes(value)) continue;
      if (key === "skip" && typeof value === "boolean") continue;
      if ([...fields, "title", "custom"].includes(key) && typeof value === "string" && value.length <= 80) continue;
      throw problem("Invalid file override");
    }
  }
  return { offset, limit, folders, overrides };
}

function partition(items, key, value) {
  if (!items.has(key)) items.set(key, []);
  items.get(key).push(value);
}

async function findSets(source, files) {
  const sidecars = new Set();
  const references = new Set();
  const textFormats = new Set(["cue", "gdi", "m3u", "m3u8", "toc"]);
  let budget = 2 * 1024 * 1024;
  let inspected = 0;
  for (const [path, info] of files) {
    const format = fileFormat(path);
    if (!setSidecars.has(format)) continue;
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    sidecars.add(folder);
    if (!textFormats.has(format) || !info.size) continue;
    if (++inspected > 128 || info.size > 64 * 1024 || info.size > budget) {
      // A large playlist may reference media in other folders.
      sidecars.add("");
      continue;
    }
    budget -= info.size;
    await readEntry(source, path, async file => {
      const buffer = Buffer.alloc(info.size);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== buffer.length || (await inspect(file)).stamp !== info.stamp)
        throw problem("Files changed while preparing the preview. Try again.", 409);
      for (const line of buffer.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith("#")) continue;
        const quoted = /"([^"]+)"/.exec(line)?.[1];
        const unquoted = /^(?:\s*(?:FILE|DATAFILE|AUDIOFILE)\s+|(?:\d+\s+){4})(\S+)/i.exec(line)?.[1];
        const ref = quoted || unquoted || (format.startsWith("m3u") ? line.trim() : "");
        if (!ref || /^[a-z]:|^[/\\]/i.test(ref)) continue;
        const relative = normalize(folder + ref.replaceAll("\\", "/"));
        if (!relative.startsWith("../") && relative !== "..") references.add(relative.toLowerCase());
      }
    });
  }
  return { sidecars, references };
}

async function planFiles(source, destination, options) {
  const from = await inventory(source);
  const to = destination ? await inventory(destination, true) : new Map();
  const { sidecars, references } = await findSets(source, from);
  const rows = [];
  const existingFiles = new Map();
  const sourceCounts = new Map();
  const usedNames = new Map();
  let hashBytes = 0;
  async function content(root, path, info) {
    hashBytes += info.size;
    if (hashBytes > maxHashBytes) throw problem("Duplicate checking exceeded its size limit. Select a smaller source.", 413);
    return readEntry(root, path, async file => {
      if ((await inspect(file)).stamp !== info.stamp) throw problem("Files changed while preparing the preview. Try again.", 409);
      return digest(file, info);
    });
  }
  for (const [path, info] of to) {
    usedNames.set(path.toLowerCase(), { path, info });
    if (info.type === "file" && path.includes("/") && info.size <= maxFileBytes)
      partition(existingFiles, path.split("/")[0].toLowerCase() + "/" + info.size, { path, info });
  }
  for (const [path, info] of from) {
    const row = sourceRow(path, source, sidecars, references, options.folders, options.overrides);
    rows.push(row);
    if (row.status !== "ready") continue;
    if (info.size > maxFileBytes) {
      row.status = "unsupported";
      row.reason = "This file exceeds the organiser size limit";
      continue;
    }
    const group = row.system + "/" + info.size;
    sourceCounts.set(group, (sourceCounts.get(group) || 0) + 1);
    row.bytes = info.size;
    row.snapshot = info;
  }
  const hashes = new Map();
  for (const row of rows) {
    if (row.status !== "ready") continue;
    const group = row.system + "/" + row.bytes;
    const existing = existingFiles.get(group) || [];
    if (existing.length || sourceCounts.get(group) > 1) {
      if (!hashes.has(group)) {
        const known = new Map();
        for (const { path, info } of existing)
          known.set(await content(destination, path, info), { path, existing: true });
        hashes.set(group, known);
      }
      const hash = await content(source, row.source, row.snapshot);
      row.hash = hash;
      const earlier = hashes.get(group).get(hash);
      if (earlier) {
        row.status = "duplicate";
        row.duplicateOf = earlier.path;
        row.reason = earlier.existing ? "Matching content in the destination" : "Matching content in this preview";
        continue;
      }
    }
    const parts = row.target.split("/");
    const occupied = parts.some((_, index) => {
      const part = parts.slice(0, index + 1).join("/");
      const existing = usedNames.get(part.toLowerCase());
      return existing && (index === parts.length - 1 || existing.info.type !== "directory" || existing.path !== part);
    });
    if (occupied) {
      row.status = "conflict";
      row.reason = "The destination name is already in use";
    } else {
      usedNames.set(row.target.toLowerCase(), { path: row.target, info: { type: "file" } });
      if (row.hash) hashes.get(group).set(row.hash, { path: row.source, existing: false });
    }
  }
  return rows;
}

async function unchanged(location, snapshot) {
  const latest = await lstat(location, { bigint: true });
  if (!latest.isFile() || stamp(latest) !== snapshot.stamp) throw problem("File changed", 409);
}

async function erase(location, snapshot) {
  await unchanged(location, snapshot);
  await unlink(location);
}

async function transfer(fromRoot, fromPath, expected, hash, toRoot, toPath, directories) {
  return readEntry(fromRoot, fromPath, async sourceFile => {
    const before = await inspect(sourceFile);
    if (before.stamp !== expected.stamp) throw problem("File changed after preview", 409);
    const created = await entry(toRoot, toPath, async (targetPath, dir) => {
      const stage = fdPath(dir, ".rasterplay-" + randomUUID());
      const output = await open(stage, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
      try {
        try {
          const actual = await digest(sourceFile, before, output);
          if (hash && actual !== hash) throw problem("File content changed", 409);
          await output.sync();
          await link(stage, targetPath);
        } finally {
          await unlink(stage);
        }
        const created = await inspect(output);
        await unchanged(targetPath, created);
        try {
          await dir.sync();
        } catch (error) {
          await erase(targetPath, created);
          throw error;
        }
        return created;
      } finally {
        await output.close();
      }
    }, directories);
    return created;
  });
}

async function eraseAfterCopy(copyRoot, copyPath, copyStamp, originalRoot, originalPath, originalStamp) {
  await entry(copyRoot, copyPath, async targetPath => {
    await unchanged(targetPath, copyStamp);
    await entry(originalRoot, originalPath, location => erase(location, originalStamp));
  });
}

async function cleanDirectories(root, directories) {
  const owned = [...directories].reverse();
  for (const [path, id] of owned) {
    try {
      await entry(root, path, async location => {
        const info = await lstat(location, { bigint: true });
        if (info.isDirectory() && directoryId(info) === id) await rmdir(location);
      });
      directories.delete(path);
    } catch (error) {
      if (error.code === "ENOENT") directories.delete(path);
    }
  }
}

function checkEntryCount(existing, ready) {
  const additions = new Set();
  for (const { target } of ready) {
    const parts = target.split("/");
    for (let length = 1; length <= parts.length; length++) {
      const path = parts.slice(0, length).join("/");
      if (!existing.has(path)) additions.add(path);
    }
  }
  // A staged file and its published hard link briefly occupy separate entries.
  if (existing.size + additions.size >= maxEntries)
    throw problem("This preview would exceed the destination entry limit. Select a smaller source.", 413);
}

const active = new Set();

async function checkReserve(destination, bytes) {
  const dir = await openDirectory(destination, []);
  try {
    const fs = await statfs(fdPath(dir), { bigint: true });
    if (fs.bavail * fs.bsize - BigInt(bytes) < BigInt(GiB))
      throw problem("Sorting would leave less than 1 GiB free in the destination", 409);
  } finally {
    await dir.close();
  }
}

function safeFileError(error) {
  if (error.statusCode) return error.message;
  if (error.code === "EEXIST") return "A file already uses this name";
  if (error.code === "ENOENT") return "A required file or folder is missing";
  if (error.code === "ENOSPC" || error.code === "EDQUOT") return "The destination is out of space";
  return "A file became inaccessible or changed";
}

export function organiser({ source, destination, canMove = false, maxBytes }) {
  if (![source, ...(destination ? [destination] : [])].every(path =>
    typeof path === "string" && isAbsolute(path) && path === resolve(path) && path !== "/"))
    throw problem("The organiser requires approved absolute folders");
  if (destination && (under(source, destination) || under(destination, source)))
    throw problem("Source and destination must be separate folders");
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes <= 0))
    throw problem("Invalid destination quota");

  const plans = new Map();
  const operations = new Map();
  const canApply = Boolean(destination);
  canMove = Boolean(canMove && destination);
  function prune() {
    const now = Date.now();
    for (const records of [plans, operations]) {
      for (const [id, record] of records) if (record.expiresAt <= now) records.delete(id);
    }
  }

  async function preview(data) {
    const options = parsePreview(data);
    let { planId } = data;
    let plan;
    if (planId !== undefined) {
      plan = plans.get(planId);
      if (!plan) throw problem("This preview expired. Generate a new preview.", 404);
    } else {
      const rows = await planFiles(source, destination, options);
      const summary = {};
      for (const row of rows) summary[row.status] = (summary[row.status] || 0) + 1;
      planId = randomUUID();
      plan = { rows, summary, expiresAt: Date.now() + planLifetime };
      plans.set(planId, plan);
      if (plans.size > 4) plans.delete(plans.keys().next().value);
    }
    const { offset, limit } = options;
    return {
      planId, offset, limit, total: plan.rows.length, summary: plan.summary,
      rows: plan.rows.slice(offset, offset + limit).map(({ snapshot, hash, ...row }) => row),
      expiresAt: new Date(plan.expiresAt).toISOString(), canApply, canMove,
    };
  }

  async function apply(data) {
    if (!canApply) throw problem("This source supports previews only", 403);
    if (data.move !== undefined && typeof data.move !== "boolean") throw problem("Invalid sort mode");
    if (data.move && !canMove) throw problem("Moving files is disabled for this source", 403);
    const plan = plans.get(data.planId);
    if (!plan) throw problem("This preview expired. Generate a new preview.", 404);
    const ready = plan.rows.filter(row => row.status === "ready");
    if (!ready.length) throw problem("This preview contains no files ready to sort", 409);
    if (operations.size >= 12) throw problem("The undo log is full. Undo an earlier operation or wait for its log to expire.", 409);
    const addition = ready.reduce((sum, row) => sum + row.bytes, 0);
    if (addition > maxHashBytes) throw problem("This preview is too large to apply. Select a smaller source.", 413);
    const existing = await inventory(destination, true);
    checkEntryCount(existing, ready);
    if (maxBytes !== undefined) {
      const used = [...existing.values()].reduce((sum, info) => sum + (info.size || 0), 0);
      if (used + addition > maxBytes) throw problem("This preview exceeds the destination quota", 409);
      await checkReserve(destination, addition + ready.length * 8192);
    }
    const operationId = randomUUID();
    const operation = { entries: [], directories: new Map(), expiresAt: Date.now() + undoLifetime };
    operations.set(operationId, operation);
    plans.delete(data.planId);
    const errors = [];
    let errorCount = 0;
    for (const row of ready) {
      try {
        if (maxBytes !== undefined) await checkReserve(destination, row.bytes + 8192);
        const snapshot = await transfer(source, row.source, row.snapshot, row.hash, destination, row.target, operation.directories);
        const record = { source: row.source, target: row.target, snapshot, moved: false,
          original: data.move ? row.snapshot : null };
        operation.entries.push(record);
        if (data.move) {
          await eraseAfterCopy(destination, row.target, snapshot, source, row.source, row.snapshot);
          record.moved = true;
        }
      } catch (error) {
        errorCount++;
        if (errors.length < 100) errors.push({ source: row.source, reason: safeFileError(error) });
      }
    }
    await cleanDirectories(destination, operation.directories);
    operation.expiresAt = Date.now() + undoLifetime;
    if (!operation.entries.length) operations.delete(operationId);
    const applied = operation.entries.length;
    const moved = operation.entries.filter(record => record.moved).length;
    return {
      operationId: applied ? operationId : null, mode: data.move ? "move" : "copy", applied, moved,
      skipped: plan.rows.length - applied, errors, errorCount, undoExpiresAt: new Date(operation.expiresAt).toISOString(),
    };
  }

  async function undo(data) {
    const operation = operations.get(data.operationId);
    if (!operation) throw problem("This undo log expired or was already cleared.", 404);
    let undone = 0;
    const errors = [];
    for (let index = operation.entries.length - 1; index >= 0; index--) {
      const record = operation.entries[index];
      try {
        if (record.moved) {
          if (!record.restored)
            record.restored = await transfer(destination, record.target, record.snapshot, null, source, record.source, new Map());
          await eraseAfterCopy(source, record.source, record.restored, destination, record.target, record.snapshot);
        } else if (record.original) {
          await eraseAfterCopy(source, record.source, record.original, destination, record.target, record.snapshot);
        } else {
          await entry(destination, record.target, path => erase(path, record.snapshot));
        }
        operation.entries.splice(index, 1);
        undone++;
      } catch (error) {
        if (errors.length < 100) errors.push({ source: record.source, reason: safeFileError(error) });
      }
    }
    await cleanDirectories(destination, operation.directories);
    if (!operation.entries.length) operations.delete(data.operationId);
    return { undone, errors, remaining: operation.entries.length };
  }

  return async (action, data = {}) => {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw problem("Invalid organiser request");
    prune();
    if (action === "preview" && data.planId !== undefined) return preview(data);
    if (!["preview", "apply", "undo"].includes(action)) throw problem("Unknown organiser action");
    const roots = [source, ...(destination ? [destination] : [])];
    if (roots.some(root => active.has(root))) throw problem("The organiser is busy. Try again shortly.", 409);
    for (const root of roots) active.add(root);
    try {
      if (action === "preview") return await preview(data);
      if (action === "apply") return await apply(data);
      return await undo(data);
    } catch (error) {
      if (error.statusCode) throw error;
      throw problem("An approved folder or file could not be read safely", 409);
    } finally {
      for (const root of roots) active.delete(root);
    }
  };
}
