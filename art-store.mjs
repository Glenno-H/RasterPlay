// Keep downloads separate from the read-only imported artwork. Only a checked
// catalogue image can enter this store. Game paths never become cache paths.
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { createRequire } from "node:module";
import { mkdirSync, realpathSync, statfsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { digest, imageType, maxImageBytes } from "./artwork-cache.mjs";

export const kinds = ["cover", "screen", "title", "logo"];
const compress = promisify(gzip), expand = promisify(gunzip);
const MiB = 1024 * 1024;
const columns = { cover: "covers", screen: "screens", title: "titles", logo: "logos" };

function update(library, entry) {
  const { item, imported, automatic, overrides } = entry;
  const before = item.art;
  const art = { ...automatic, ...imported, ...overrides };
  const after = Object.keys(art).length ? art : undefined;
  if (after) item.art = after;
  else delete item.art;
  if (overrides && Object.keys(overrides).length) item.manual = Object.keys(overrides);
  else delete item.manual;
  library.coverage.matched += Number(!!after) - Number(!!before);
  for (const kind of kinds)
    library.coverage[columns[kind]] += Number(!!after?.[kind]) - Number(!!before?.[kind]);
}

export function openArtStore(directory, limit = 2048 * MiB) {
  if (!isAbsolute(directory) || resolve(directory) !== directory || directory === "/")
    throw Error("Choose a dedicated absolute artwork cache directory.");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // DynamicUser StateDirectory is a systemd-managed symlink into /var/lib/private.
  directory = realpathSync(directory);
  if (directory === "/") throw Error("Choose a dedicated artwork cache directory.");
  // Lazy import so the read-only player can run without SQLite.
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const db = new DatabaseSync(join(directory, "artwork.sqlite"));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    PRAGMA busy_timeout=2500;
    PRAGMA cache_size=-4096;
    CREATE TABLE IF NOT EXISTS images (
      hash TEXT PRIMARY KEY, data BLOB NOT NULL, size INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sources (
      url TEXT PRIMARY KEY, hash TEXT NOT NULL REFERENCES images(hash)
    );
    CREATE TABLE IF NOT EXISTS links (
      system TEXT, game TEXT, kind TEXT, manual INTEGER, hash TEXT NOT NULL REFERENCES images(hash),
      PRIMARY KEY (system,game,kind,manual)
    );
    CREATE INDEX IF NOT EXISTS by_hash ON links(system,hash);
    CREATE INDEX IF NOT EXISTS image_links ON links(hash);
    CREATE TABLE IF NOT EXISTS catalogues (key TEXT PRIMARY KEY, updated INTEGER, data BLOB);
    CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT);
  `);
  const q = s => db.prepare(s);
  const links = q("SELECT game,kind,manual,hash FROM links WHERE system=?");
  const known = q("SELECT hash FROM sources WHERE url=?");
  const has = q("SELECT 1 FROM images WHERE hash=?");
  const image = q("SELECT data FROM images WHERE hash=? AND EXISTS (SELECT 1 FROM links WHERE system=? AND hash=?)");
  const putImage = q("INSERT INTO images VALUES (?,?,?)");
  const putSource = q("INSERT OR REPLACE INTO sources VALUES (?,?)");
  const putLink = q("INSERT OR REPLACE INTO links VALUES (?,?,?,?,?)");
  const dropManual = q("DELETE FROM links WHERE system=? AND game=? AND kind=? AND manual=1");
  const manualLink = q("SELECT hash FROM links WHERE system=? AND game=? AND kind=? AND manual=1");
  const unused = q("SELECT size FROM images WHERE hash=? AND NOT EXISTS (SELECT 1 FROM links WHERE hash=images.hash)");
  const dropSources = q("DELETE FROM sources WHERE hash=?"), dropImage = q("DELETE FROM images WHERE hash=?");
  const savedTree = q("SELECT updated,data FROM catalogues WHERE key=?");
  const saveTree = q("INSERT OR REPLACE INTO catalogues VALUES (?,?,?)");
  const treeBytes = q("SELECT coalesce(sum(length(data)),0) AS n FROM catalogues");
  const evictTree = q("DELETE FROM catalogues WHERE key=(SELECT key FROM catalogues ORDER BY updated LIMIT 1)");
  const saveJob = q("INSERT OR REPLACE INTO jobs VALUES (1,?)");
  // Give the space back once no game uses a picture that somebody replaced.
  function release(hash) {
    const row = hash && unused.get(hash);
    if (!row) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      dropSources.run(hash);
      dropImage.run(hash);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    bytes -= row.size;
  }
  let bytes = q("SELECT coalesce(sum(size),0) AS n FROM images").get().n;
  return {
    limit, get bytes() { return bytes; },
    // Catalogue metadata has its own bounded budget. Reuse the last good
    // snapshot during outages, even across restarts. Never cache a failed fetch.
    async catalogue(key, load, maxAge = 86400000) {
      const row = savedTree.get(key);
      let previous;
      if (row) {
        try {
          previous = JSON.parse(await expand(row.data, { maxOutputLength: 32 * MiB }));
          if (row.updated > Date.now() - maxAge) return previous;
        } catch { /* Rebuild unreadable metadata from the original provider. */ }
      }
      let items;
      try { items = await load(); }
      catch (error) {
        if (previous) return previous;
        throw error;
      }
      await this.saveCatalogue(key, items);
      return items;
    },
    async saveCatalogue(key, items) {
      const disk = statfsSync(directory);
      if (disk.bavail * disk.bsize <= 600 * MiB) return;
      const data = JSON.stringify(items);
      if (Buffer.byteLength(data) > 32 * MiB) return;
      const compressed = await compress(data, { level: 1 });
      while (treeBytes.get().n + compressed.length > 64 * MiB) evictTree.run();
      saveTree.run(key, Date.now(), compressed);
    },
    // The last good list, whatever its age unless a limit is given.
    async snapshot(key, maxAge = Infinity) {
      const row = savedTree.get(key);
      if (!row || row.updated <= Date.now() - maxAge) return;
      try { return JSON.parse(await expand(row.data, { maxOutputLength: 32 * MiB })); }
      catch { /* An unreadable list is downloaded again. */ }
    },
    load() { return JSON.parse(q("SELECT data FROM jobs").get()?.data || "null"); },
    save(job) { saveJob.run(JSON.stringify(job)); },
    attach(system, library) {
      Object.assign(library.coverage, { titles: 0, logos: 0 });
      for (const {game,kind,manual,hash} of links.iterate(system)) {
        const entry = library.entries.get(game);
        if (!entry || !kinds.includes(kind)) continue;
        if (!Object.hasOwn(entry,"imported")) entry.imported = entry.item.art;
        (entry[manual ? "overrides" : "automatic"] ??= {})[kind] = hash;
        update(library, entry);
      }
    },
    lookup(url) { return known.get(url)?.hash; },
    read(system, hash) {
      const row = image.get(hash, system, hash);
      if (!row) return;
      const data = Buffer.from(row.data);
      const type = imageType(data);
      if (type && digest(data) === hash) return { type, bytes: data };
    },
    link(system, library, game, kind, url, data, manual) {
      const entry = library.entries.get(game);
      if (!entry || (!manual && entry.item.art?.[kind])) return false;
      const prior = known.get(url)?.hash;
      if (!prior && (!data || !imageType(data) || data.length > maxImageBytes))
        throw Error("Invalid artwork");
      const hash = prior ?? digest(data);
      const fresh = !prior && !has.get(hash);
      if (fresh) {
        const disk = statfsSync(directory);
        if (bytes + data.length > limit || disk.bavail * disk.bsize < 512 * MiB + data.length)
          throw Object.assign(Error("Artwork storage limit reached. Existing images are safe."), { quota: true });
      }
      const replaced = manual ? manualLink.get(system, game, kind)?.hash : undefined;
      db.exec("BEGIN IMMEDIATE");
      try {
        if (fresh) putImage.run(hash, data, data.length);
        if (!prior) putSource.run(url, hash);
        putLink.run(system, game, kind, Number(manual), hash);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      if (fresh) bytes += data.length;
      if (replaced !== hash) release(replaced);
      if (!Object.hasOwn(entry, "imported")) entry.imported = entry.item.art;
      (entry[manual ? "overrides" : "automatic"] ??= {})[kind] = hash;
      update(library, entry);
      return true;
    },
    clear(system, library, game, kind) {
      const entry = library.entries.get(game);
      if (!entry?.overrides?.[kind]) return;
      const replaced = manualLink.get(system, game, kind)?.hash;
      dropManual.run(system, game, kind);
      release(replaced);
      delete entry.overrides[kind];
      update(library, entry);
    },
  };
}
