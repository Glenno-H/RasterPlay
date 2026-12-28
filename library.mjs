import { clubApi } from "./club.mjs";
import { defaultVersions } from "./defaults.mjs";
import { healthApi } from "./health.mjs";
import { vaultApi } from "./vault.mjs";
import { kickstartApi } from "./kickstarts.mjs";
import { setupApi } from "./setup.mjs";
import { discoverApi } from "./discover.mjs";
import { createHash } from "node:crypto";
import { artworkManager } from "./art-jobs.mjs";
import { attachArtwork } from "./artwork-cache.mjs";
import { gamePage, gameQuery, normalizeSearch as normalize } from "./game-search.mjs";
import { maxCpcBytes, programs } from "./app/disk.mjs";
import { emulatorSystems, validRom } from "./app/systems.mjs";
import { zipSingle } from "./app/zip.mjs";
import { constants } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import { systems, formatOf, playable } from "./formats.mjs";
import { openFolder, hidden } from "./scan-files.mjs";
import { metadata } from "./organiser.mjs";
import { libraryManager } from "./library-manager.mjs";
export { formatOf };

// Stable IDs: CPC and Amiga keep their historical form.
export const entryKey = (system, path) =>
  system === "cpc" ? path : system + "/" + path;
function paths(system) {
  const prefix = "REPLAY_" + system.toUpperCase();
  return {
    root: process.env[prefix + "_DIR"],
    index: process.env[prefix + "_INDEX"],
  };
}

export function configuration(system = "cpc") {
  if (!systems.includes(system))
    throw Error("Use one of: " + systems.join(", "));
  const { root, index } = paths(system);
  if (
    !root ||
    !index ||
    !isAbsolute(root) ||
    !isAbsolute(index) ||
    resolve(root) === "/"
  )
    throw Error("Set the " + system + " source and index to absolute paths");
  return { system, root: resolve(root), index: resolve(index) };
}

export function summary({ scannedAt, durationMs, paths, system = "cpc" }) {
  const formats = {};
  for (const path of paths) {
    const ext = formatOf(path, system);
    formats[ext] = (formats[ext] || 0) + 1;
  }
  return {
    scannedAt,
    durationMs,
    files: paths.length,
    disks: Object.keys(formats).reduce(
      (count, ext) => count + (playable(system, ext) ? formats[ext] : 0),
      0,
    ),
    formats,
  };
}

const diskNumber = /\s*\(disk (\d{1,2}) of (\d{1,2})\)/i;
// How far each pass may look past differences between the disks of a set. A
// disk's own label, such as (Boot), comes first. Then flags for a repaired or
// alternate copy. The crack and language must always agree.
const diskKeys = [
  (before, after) => before + "\0" + after,
  (before, after) => before + after.replace(/^(?:\s*\([^()]*\))+/, ""),
  (before, after) => {
    const name = before + after.replace(/^(?:\s*\([^()]*\))+/, "");
    const flags = (name.match(/\[[^\[\]]*\]/g) ?? [])
      .filter(flag => !/^\[(?:[abfmouv]\d*(?:[ +-].*)?|data disk|docs|!)\]$/.test(flag)).sort();
    return name.replace(/\s*\[[^\[\]]*\]/g, "") + "\0" + flags.join("");
  },
];
const badDisk = /\[b\d*(?: [^\]]*)?\]/i, changedDisk = /\[[afmouv]\d*(?:[ +-][^\]]*)?\]/ig;

// Only link complete sets. Exact names go first and must be unambiguous.
// Later passes use the disks left over, choosing the cleanest copy of each.
export function groupDisks(entries) {
  let waiting = [];
  for (const { path, item } of entries.values()) {
    if (item.format === "hdf") continue;
    const match = diskNumber.exec(path);
    if (!match) continue;
    const number = Number(match[1]),
      count = Number(match[2]);
    if (count < 2 || count > 20 || number < 1 || number > count) continue;
    const before = path.slice(0, match.index).toLowerCase();
    const after = path.slice(match.index + match[0].length, -(item.format.length + 1)).toLowerCase();
    waiting.push({ item, number, count, before, after,
      damage: 8 * Number(badDisk.test(after + before)) + (path.match(changedDisk)?.length ?? 0) });
  }
  let grouped = 0;
  for (const [pass, name] of diskKeys.entries()) {
    const groups = new Map();
    for (const disk of waiting) {
      const key = disk.count + "\0" + (pass ? "" : disk.item.format + "\0") + name(disk.before, disk.after);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(disk);
    }
    for (const disks of groups.values()) {
      const { count } = disks[0];
      if (disks.length < count || (!pass && disks.length > count)) continue;
      const best = [];
      for (const disk of disks) {
        const known = best[disk.number - 1];
        if (!known || disk.damage < known.damage) best[disk.number - 1] = disk;
      }
      if (best.filter(Boolean).length !== count) continue;
      const set = best.map(({ item, number }) => ({ id: item.id, number }));
      for (const { item } of best) item.set = set;
      grouped += count - 1;
    }
    waiting = waiting.filter(({ item }) => !item.set);
  }
  return entries.size - grouped;
}

async function loadIndex({ root, index, system }) {
  const data = JSON.parse(await readFile(index, "utf8"));
  if (
    (data.system ?? "cpc") !== system ||
    data.root !== root ||
    !Array.isArray(data.paths) ||
    !data.paths.length
  )
    throw Error("Invalid library index");
  const entries = new Map();
  for (const path of data.paths) {
    const format = formatOf(path, system);
    if (
      !format ||
      path
        .split("/")
        .some((part) => !part || part.startsWith(".") || part.startsWith("@"))
    )
      throw Error("Invalid media path");
    if (path.split("/").some(hidden)) continue;
    const name = basename(path);
    const id = createHash("sha256")
      .update(entryKey(system, path))
      .digest("hex")
      .slice(0, 32);
    const { region, genre, year, publisher, release } = metadata(path);
    const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const item = { id, name, format, playable: playable(system, format), folder, region, genre, year, ...(publisher && {publisher}), ...(release && {release}) };
    entries.set(id, { path, item, search: normalize(name) });
  }
  const info = summary(data);
  if (system === "amiga") info.games = groupDisks(entries);
  const artwork = await attachArtwork(system, entries);
  const coverage = { matched: 0, covers: 0, screens: 0 };
  if (artwork) {
    for (const { item } of entries.values()) {
      if (!item.art) continue;
      coverage.matched++;
      if (item.art.cover) coverage.covers++;
      if (item.art.screen) coverage.screens++;
    }
  }
  return { entries, info, artwork, coverage };
}

// The scanner replaces the index atomically. Search touches only local storage.
function cachedIndex(art, defaults) {
  let revision, current;
  return async (config) => {
    if (!config.root || !config.index || !isAbsolute(config.root) || !isAbsolute(config.index) ||
        resolve(config.root) === "/") throw Error("Invalid library configuration");
    let s = await stat(config.index);
    if (config.original) {
      // A later scheduled host scan supersedes an administrator's on-demand scan.
      const original = await stat(config.original).catch(() => null);
      if (original && original.mtimeMs >= s.mtimeMs) {
        s = original;
        config = { ...config, index: config.original };
      }
    }
    const key = [s.ino, s.mtimeMs, s.size].join("/");
    if (key !== revision) {
      revision = key;
      current = loadIndex(config).then(library => {
        library.revision = key;
        art.attach(config.system, library);
        library.defaults = defaults(config.system);
        return library;
      }).catch((error) => {
        if (revision === key) revision = undefined;
        throw error;
      });
    }
    return current;
  };
}

const validId = /^[a-f0-9]{32}$/;
function query(params, { entries, info }) {
  const q = params.get("q") || "";
  const filter = params.get("filter") ?? "disks";
  const limit = Number(params.get("limit") ?? 30);
  const offset = Number(params.get("offset") ?? 0);
  const ids = params.has("ids")
    ? new Set(params.get("ids") ? params.get("ids").split(",") : [])
    : null;
  if (
    q.length > 160 ||
    !["all", "disks", "games"].includes(filter) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (ids && (ids.size > 200 || [...ids].some((id) => !validId.test(id))))
  )
    return null;
  const words = normalize(q).split(" ").filter(Boolean);
  let total = 0;
  const items = [];
  for (const { item, search } of entries.values()) {
    if (
      (filter !== "all" && !item.playable) ||
      (filter === "games" && item.set && item.id !== item.set[0].id) ||
      (ids && !ids.has(item.id))
    )
      continue;
    if (words.length && !words.every((word) => search.includes(word))) continue;
    if (total++ >= offset && items.length < limit) items.push(item);
  }
  return { ...info, total, items };
}

// Walk by descriptor on Linux so even a renamed parent cannot redirect the read.
async function openDisk(root, path) {
  const { O_RDONLY, O_NONBLOCK, O_NOFOLLOW, O_DIRECTORY } = constants;
  const flags = O_RDONLY | O_NONBLOCK | O_NOFOLLOW;
  const parts = path.split("/");
  const name = parts.pop();
  let dir = await openFolder(root);
  try {
    for (const part of parts) {
      const child = await open(
        join("/proc/self/fd", String(dir.fd), part),
        flags | O_DIRECTORY,
      );
      await dir.close();
      dir = child;
    }
    return await open(join("/proc/self/fd", String(dir.fd), name), flags);
  } finally {
    await dir.close();
  }
}

async function readDisk({ root, system }, path) {
  const file = await openDisk(root, path);
  let stream;
  try {
    const info = await file.stat();
    const { size } = info;
    const format = formatOf(path, system);
    const emu = emulatorSystems.get(system);
    const unpack = format === "zip" && emu?.zip;
    const plain = emu && !unpack;
    if (!info.isFile() || size < (plain ? 1 : 256)) return null;
    const maxBytes = emu
      ? emu.maxBytes
      : system === "cpc"
        ? maxCpcBytes
        : format === "hdf"
          ? 16 * 1024 * 1024
          : 3 * 1024 * 1024;
    if (size > maxBytes) return null;
    const buffer = Buffer.alloc(plain ? Math.min(size, 512) : size);
    let pos = 0;
    while (pos < buffer.length) {
      const { bytesRead } = await file.read(
        buffer, pos, buffer.length - pos, pos,
      );
      if (!bytesRead) return null;
      pos += bytesRead;
    }
    if (plain) {
      if (!validRom(system, format, buffer, size)) return null;
      stream = file.createReadStream({ start: 0, end: size - 1 });
      return { stream, size, format };
    }
    if (unpack) {
      try {
        const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, size);
        const inner = await zipSingle(bytes, emu.extensions, emu.maxBytes);
        return validRom(system, inner.format, inner.bytes)
          ? { bytes: Buffer.from(inner.bytes), format: inner.format }
          : null;
      } catch {
        return null;
      }
    }
    if (system === "amiga") {
      const magic = buffer.toString("latin1", 0, 8);
      if (format === "dms") return magic.startsWith("DMS!") ? buffer : null;
      if (format === "hdf")
        return size % 512 === 0 &&
          (magic.startsWith("RDSK") || magic.startsWith("DOS"))
          ? buffer
          : null;
      // Flat ADFs have no required magic. Accept standard DD/HD geometry
      // or an extended UAE image, never a short fragment or arbitrary archive.
      if (magic === "UAE-1ADF" || magic === "UAE--ADF") return buffer;
      return [901120, 912384, 923648, 1802240].includes(size) ? buffer : null;
    }
    const signature = buffer.toString("latin1", 0, 34);
    if (
      !signature.startsWith("MV - CPC") &&
      !signature.startsWith("EXTENDED")
    )
      return null;
    // Only expand the old download limit for verified CPC layouts.
    if (size > 256 * 1024) {
      try {
        programs(new Uint8Array(buffer.buffer, buffer.byteOffset, size));
      } catch {
        return null;
      }
    }
    return buffer;
  } finally {
    if (!stream) await file.close();
  }
}

function facets(libraries) {
  const sets = { folder: new Set(), region: new Set(), genre: new Set(), year: new Set() };
  for (const [, library] of libraries) {
    for (const { item } of library.entries.values()) {
      if (!sets.folder.has(item.folder)) {
        let path = item.folder;
        sets.folder.add(path);
        while (path.includes("/")) {
          path = path.slice(0, path.lastIndexOf("/"));
          sets.folder.add(path);
        }
      }
      if (item.region) sets.region.add(item.region);
      if (item.genre) sets.genre.add(item.genre);
      if (item.year) sets.year.add(item.year);
    }
  }
  const collator = new Intl.Collator("en", { numeric: true });
  return Object.fromEntries(Object.entries(sets).map(([k, set]) => [k, [...set].sort(collator.compare)]));
}

export function libraryApi(options) {
  const readers = new Map();
  const readLibrary = system => readers.get(system)(librariesConfig.get(system));
  const manager = artworkManager(readers, readLibrary, options);
  const librariesConfig = new Map();
  for (const system of systems) {
    const { root, index } = paths(system);
    if (root || index) {
      librariesConfig.set(system, { root, index, system });
      readers.set(system, cachedIndex(manager, system => defaults.choices(system)));
    }
  }
  const managed = libraryManager(librariesConfig, readLibrary, system => {
    if (librariesConfig.has(system)) readers.set(system, cachedIndex(manager, system => defaults.choices(system)));
    else readers.delete(system);
  }, manager);
  const defaults = defaultVersions({ state: managed.state, readers, readLibrary });
  const services = { ...managed, readers, readLibrary, librariesConfig, readDisk };
  const club = clubApi(services);
  const health = healthApi(services);
  const discover = discoverApi(services);
  const setup = setupApi(services);
  const vault = vaultApi({ libraryState: managed.state, ...options });
  const kickstarts = kickstartApi(options);
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const fail = (code) => res.writeHead(code).end();

    if (["cross-site", "same-site"].includes(req.headers["sec-fetch-site"]))
      return fail(403);
    try {
      const json = (data) =>
        res
          .writeHead(res.statusCode, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify(data));
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/api/manage/health") return await health(req, res, url, json);
      if (url.pathname.startsWith("/api/club/")) return await club(req, res, url, json);
      if (url.pathname.startsWith("/api/vault/")) return await vault(req, res);
      if (url.pathname.startsWith("/api/versions/")) return await defaults.handle(req, res, url, json);
      if (/^\/api\/kickstarts(?:\/|$)/.test(url.pathname)) return await kickstarts(req, res, url, json);
      if (url.pathname === "/api/discover" || url.pathname === "/api/manage/discover")
        return await discover(req, res);
      if (url.pathname.startsWith("/api/manage/setup/") || url.pathname === "/api/setup/status")
        return await setup(req, res);
      if (url.pathname.startsWith("/api/manage/"))
        return await managed.handle(req, res, url, json);
      if (url.pathname.startsWith("/api/artwork/"))
        return await manager.handle(req, res, url.pathname.slice("/api/artwork/".length));
      if (req.method !== "GET") return fail(405);
      if (url.pathname === "/api/systems") return json([...readers.keys()]);
      if (url.pathname === "/api/games" || url.pathname === "/api/facets") {
        const search = gameQuery(url.searchParams, readers);
        if (!search) return fail(400);
        const selected = search.system === "all" ? [...readers.keys()] : [search.system];
        const results = await Promise.allSettled(selected.map(async system =>
          [system, await readLibrary(system)]));
        const libraries = [], unavailable = [];
        for (const [i, result] of results.entries()) {
          if (result.status === "fulfilled") libraries.push(result.value);
          else unavailable.push(selected[i]);
        }
        if (url.pathname === "/api/facets") return json(facets(libraries));
        return libraries.length ? json(gamePage(search, libraries, unavailable)) : fail(503);
      }
      const system = url.pathname.split("/")[2];
      if (!readers.has(system)) return fail(404);
      const config = librariesConfig.get(system);
      const library = await readers.get(system)(config);
      if (url.pathname === "/api/" + system + "/summary")
        return json({ ...library.info, artwork: library.coverage });
      if (url.pathname === "/api/" + system) {
        const page = query(url.searchParams, library);
        if (!page) return fail(400);
        return json(page);
      }
      const art = /^\/api\/[a-z0-9]+\/art\/([a-f0-9]{64})$/.exec(
        url.pathname,
      );
      if (art) {
        const image = manager.read(system, art[1]) ?? await library.artwork?.(art[1]);
        if (!image) return fail(404);
        return res
          .writeHead(200, {
            "Content-Type": image.type,
            "Cache-Control": "private, max-age=604800, immutable",
            "Content-Security-Policy": "default-src 'none'; sandbox",
          })
          .end(image.bytes);
      }
      const id = /^\/api\/[a-z0-9]+\/disk\/([a-f0-9]{32})$/.exec(
        url.pathname,
      )?.[1];
      const entry = library.entries.get(id);
      if (!entry?.item.playable) return fail(404);
      const read = await readDisk(config, entry.path);
      if (!read) return fail(422);
      if (read.stream) {
        const { stream, size, format } = read;
        try {
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": size,
            "X-Rom-Format": format,
          });
          await pipeline(
            stream,
            async function* (chunks) {
              yield* chunks;
              if (stream.bytesRead !== size) throw Error("Truncated ROM");
            },
            res,
          );
        } finally {
          stream.destroy();
        }
        return;
      }
      const { bytes, format } = Buffer.isBuffer(read)
        ? { bytes: read, format: entry.item.format }
        : read;
      res
        .writeHead(200, {
          "Content-Type": "application/octet-stream",
          "X-Rom-Format": format,
        })
        .end(bytes);
    } catch {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      fail(503);
    }
  };
}
