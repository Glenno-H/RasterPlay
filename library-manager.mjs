import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { opendir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { libraryAccess, problem } from "./library-access.mjs";
import { formatOf, systems } from "./formats.mjs";
import { descriptor, hidden, openFolder, scanFiles } from "./scan-files.mjs";
import { organiser, suggestSystem } from "./organiser.mjs";

const day = 86400000;
const overlaps = (a, b) => a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
const invalid = message => problem(400, message);
const method = new Set(["login", "pair", "logout", "save", "rescan", "remove", "preview", "apply", "undo"]);
export const layoutSchema = "rasterplay-library-layout";

function portableLayout(records) {
  const libraries = [...records].filter(item => !item.external && item.root === "games")
    .map(({ system, root, folder, autoScan }) => ({ system, root, folder, autoScan: autoScan === true }))
    .sort((a, b) => a.system.localeCompare(b.system));
  return { schema: layoutSchema, version: 1, libraries };
}

async function writeState(path, data) {
  const temp = path + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally { await unlink(temp).catch(() => {}); }
}

async function body(req) {
  const origin = process.env.REPLAY_PUBLIC_ORIGIN || (req.socket.encrypted ? "https://" : "http://") + req.headers.host;
  if (req.headers.origin !== origin || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
    throw problem(403, "Use the manager on this server.");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512 * 1024) throw problem(413, "Too many overrides. Choose a smaller folder.");
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {}
  throw invalid("Invalid request.");
}

function initialise(configs) {
  const env = process.env;
  const games = env.REPLAY_LIBRARY_ROOT || (existsSync("games") ? resolve("games") : "");
  if (!games) return;
  const state = env.REPLAY_LIBRARY_STATE || resolve(".rasterplay");
  const sorted = env.REPLAY_SORT_DIR;
  const roots = new Map([["games", resolve(games)]]);
  const sources = [resolve(games), ...[...configs.values()].filter(c => c.root).map(c => resolve(c.root))];
  if (![games, state].every(path => isAbsolute(path) && resolve(path) !== "/") ||
      sources.some(root => overlaps(root, resolve(state)))) throw Error("Unsafe library paths.");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  // DynamicUser StateDirectory can be a systemd-managed symlink.
  const directory = realpathSync(state);
  if (directory === "/" || sources.some(root => overlaps(root, directory))) throw Error("Unsafe library paths.");
  const maxBytes = Number(env.REPLAY_SORT_MAX_BYTES || 2 * 1024 ** 3);
  if (sorted) {
    try {
      const target = realpathSync(sorted);
      if (!isAbsolute(sorted) || target === "/" || !Number.isSafeInteger(maxBytes) || maxBytes < 1 ||
          [...sources, directory].some(source => overlaps(source.toLowerCase(), target.toLowerCase())))
        throw Error("Unsafe destination.");
      roots.set("sorted", target);
    } catch {
      console.warn("Organised storage unavailable. Keeping the library manager in preview mode.");
    }
  }
  return { state: directory, roots, maxBytes, canMove: roots.has("sorted") && env.REPLAY_ALLOW_MOVE === "1" };
}

async function folders(path, parent) {
  const dir = await openFolder(path);
  const folders = [];
  let loose = 0;
  try {
    for await (const entry of await opendir(descriptor(dir))) {
      if (hidden(entry.name)) continue;
      if (entry.isDirectory()) folders.push({ name: entry.name,
        folder: join(parent, entry.name), system: suggestSystem(entry.name) });
      if (entry.isFile()) loose++;
    }
  } finally { await dir.close(); }
  const sort = new Intl.Collator("en", { numeric: true });
  folders.sort((a, b) => sort.compare(a.name, b.name));
  return { folders, loose };
}

export function libraryManager(configs, read, refresh, art) {
  const disabled = { handle(req, res, url, json) {
    if (url.pathname !== "/api/manage/status" || req.method !== "GET") res.statusCode = 403;
    return json({ enabled: false, authenticated: false });
  } };
  let settings;
  try { settings = initialise(configs); }
  catch { console.warn("Check library manager storage and folder permissions."); }
  if (!settings) return disabled;
  const { roots, state, maxBytes, canMove } = settings;
  const authenticate = libraryAccess(state, process.env.REPLAY_LIBRARY_TOKEN);
  const pairing = !process.env.REPLAY_LIBRARY_TOKEN;
  const external = new Map(configs);
  const registry = join(state, "libraries.json");
  const backupPath = join(state, "library-layout-backups.json");
  let entries = new Map();
  const inactive = new Map();
  const pathFor = (root, folder, allowTop = false) => {
    if (!roots.has(root) || typeof folder !== "string" || folder.length > 4096 ||
        (!allowTop || folder !== "") && folder.split("/").some(part => !part || hidden(part)))
      throw invalid("Choose a subfolder inside the games directory.");
    return join(roots.get(root), folder);
  };
  function activate(system, entry) {
    if (!entry) {
      configs.delete(system);
    } else {
      const root = entry.external ? external.get(system).root : pathFor(entry.root, entry.folder);
      const index = join(state, entry.file);
      configs.set(system, { system, root, index,
        original: entry.external ? external.get(system).index : undefined });
    }
    refresh(system);
  }
  try {
    const records = JSON.parse(readFileSync(registry, "utf8"));
    for (const record of records) {
      const { system, external: provided, file } = record;
      if (!systems.includes(system) || !/^[a-f0-9-]{36}\.json$/.test(file)) throw Error();
      if (provided ? external.get(system)?.root !== record.source : external.has(system)) continue;
      if (!provided && (!roots.has(record.root) || pathFor(record.root, record.folder) !== record.source)) {
        // Keep the mapping if an optional disk was offline during startup.
        inactive.set(system, record);
        continue;
      }
      entries.set(system, record);
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("Library registry could not be loaded. Preserving the saved configuration.");
      return disabled;
    }
  }
  for (const [system, record] of entries) activate(system, record);

  const layout = () => portableLayout([...inactive.values(), ...entries.values()]);
  async function readBackups() {
    try { return JSON.parse(await readFile(backupPath, "utf8")); }
    catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async function commit(changes) {
    const next = new Map(entries);
    for (const [system, entry] of changes) entry ? next.set(system, entry) : next.delete(system);
    const records = [...inactive.values()].filter(item => !changes.has(item.system)).concat([...next.values()]);
    const previousLayout = layout();
    const previousJSON = JSON.stringify(previousLayout);
    if (previousLayout.libraries.length && previousJSON !== JSON.stringify(portableLayout(records))) {
      const backups = await readBackups();
      if (previousJSON !== JSON.stringify(backups[0]?.layout)) {
        backups.unshift({ id: randomUUID(), createdAt: new Date().toISOString(), layout: previousLayout });
        await writeState(backupPath, backups.slice(0, 5));
      }
    }
    await writeState(registry, records);
    const previous = entries;
    entries = next;
    for (const [system, record] of changes) {
      activate(system, record);
      const file = (previous.get(system) ?? inactive.get(system))?.file;
      inactive.delete(system);
      if (file) await unlink(join(state, file)).catch(() => {});
    }
  }

  async function save(requests, rescan = false) {
    if (!Array.isArray(requests) || !requests.length || requests.length > systems.length)
      throw invalid("Choose at least one system folder.");
    const changes = new Map();
    const occupied = new Map([...configs].map(([id, ref]) => [id, ref.root?.toLowerCase()]));
    for (const request of requests) {
      const { root, folder, system, autoScan } = request || {};
      if (!systems.includes(system) || changes.has(system)) throw invalid("Choose a different system for each folder.");
      const provided = external.has(system);
      if (provided && !rescan) throw problem(409, "That system is configured by the server.");
      const source = provided ? external.get(system).root : pathFor(root, folder);
      if (!source || !isAbsolute(source) || source === "/") throw invalid("Unavailable game folder.");
      if (!provided && [...occupied].some(([id, path]) => id !== system && path && overlaps(path, source.toLowerCase())))
        throw problem(409, "That folder overlaps another system. Choose separate folders.");
      occupied.set(system, source.toLowerCase());
      changes.set(system, { system, source, external: provided, root: provided ? undefined : root,
        folder: provided ? undefined : folder, autoScan: !provided && autoScan === true, file: randomUUID() + ".json" });
    }
    // Never expose a partial batch. Every scan must finish before the registry changes.
    try {
      for (const entry of changes.values()) {
        const data = await scanFiles(entry.source, entry.system, formatOf).catch(error => {
          throw problem(409, error.message === "No " + entry.system + " files found"
            ? "No matching files for " + entry.system + ". Check the selected folder and system."
            : "Could not scan " + entry.system + ". Check its folder and permissions.");
        });
        entry.scannedAt = data.scannedAt;
        await writeFile(join(state, entry.file), JSON.stringify(data), { flag: "wx", mode: 0o600 });
      }
      await commit(changes);
    } catch (error) {
      for (const entry of changes.values()) await unlink(join(state, entry.file)).catch(() => {});
      throw error;
    }
  }
  async function status() {
    const libraries = [];
    for (const [system, config] of configs) {
      const record = entries.get(system);
      const item = { system, external: external.has(system), root: record?.root, folder: record?.folder,
        autoScan: !!record?.autoScan, online: false };
      try {
        const { info } = await read(system);
        item.scannedAt = info.scannedAt;
        item.files = info.files;
        item.online = (await stat(config.root)).isDirectory();
      } catch {}
      libraries.push(item);
    }
    return { enabled: true, authenticated: true, libraries, maxBytes, artworkEnabled: art.enabled,
      canCopy: roots.has("sorted"), canMove,
      roots: [...roots.keys()].map(id => ({ id, name: id === "games" ? "Games" : "Organised copies",
        destination: id === "sorted" })) };
  }

  let busy = false;
  async function exclusive(fn) {
    if (busy) throw problem(409, "A library job is in progress. Try again shortly.");
    busy = true;
    try { return await fn(); } finally { busy = false; }
  }
  const timer = setInterval(async () => {
    for (const entry of entries.values()) {
      if (!entry.autoScan || Date.now() - Date.parse(entry.scannedAt) < day || busy) continue;
      try { await exclusive(() => save([entry], true)); }
      catch { console.warn("Refresh failed for " + entry.system + ". Keeping its last index."); }
    }
  }, 3600000);
  timer.unref();

  // Only allow the current authenticated browser to apply a preview or undo its own copies.
  const plans = new Map(), operations = new Map();
  async function sort(action, data, owner) {
    for (const map of [plans, operations]) for (const [id, item] of map)
      if (item.until < Date.now()) map.delete(id);
    if (action === "preview" && !data.planId) {
      if (data.root !== "games") throw invalid("Select a games folder.");
      const source = pathFor(data.root, data.folder, true);
      const dir = await openFolder(source);
      await dir.close();
      const sort = organiser({ source, destination: roots.get("sorted") ?? null, canMove, maxBytes });
      const result = await sort(action, data);
      for (const [id, plan] of plans) if (plan.owner === owner) plans.delete(id);
      if (plans.size >= 3) throw problem(429, "Too many previews. Try again later.");
      plans.set(result.planId, { sort, owner, until: Date.parse(result.expiresAt) });
      return result;
    }
    const undo = action === "undo";
    const entry = undo ? operations.get(data.operationId) : plans.get(data.planId);
    if (!entry || entry.owner !== owner) throw problem(409, "This plan has expired. Preview the files again.");
    if (action === "apply" && operations.size >= 12) throw problem(429, "Wait for an earlier undo log to expire.");
    const result = await entry.sort(action, data);
    if (action === "apply") {
      plans.delete(data.planId);
      if (result.operationId) operations.set(result.operationId, { ...entry, until: Date.now() + 3600000 });
    }
    if (undo && !result.errors?.length) operations.delete(data.operationId);
    return result;
  }

  async function handle(req, res, url, json) {
    const action = url.pathname.slice("/api/manage/".length);
    try {
      if (req.method !== "GET" && req.method !== "POST" ||
          !(method.has(action) || ["status", "folders"].includes(action)) ||
          (req.method === "POST") !== method.has(action)) throw problem(405, "Invalid action.");
      const data = req.method === "POST" ? await body(req) : {};
      const auth = await authenticate(req, res, action, data);
      if (action === "pair") return json(auth);
      if (!auth) {
        if (action === "status" || action === "logout") return json({ enabled: true, authenticated: false, pairing });
        throw problem(401, "Sign in to manage shared libraries.");
      }
      if (action === "folders") {
        const path = url.searchParams.get("folder") ?? "";
        return json(await folders(pathFor(url.searchParams.get("root"), path, true), path));
      }
      if (["preview", "apply", "undo"].includes(action))
        return json(await exclusive(() => sort(action, data, req.headers.cookie.match(/(?:^|;\s*)rp_library=([a-f0-9]{64})/)[1])));
      if (action === "save") {
        await exclusive(() => save(data.libraries));
        const result = await status();
        if (data.artwork === true) result.artworkMessage = art.startCovers(data.libraries.map(l => l.system));
        return json(result);
      }
      if (action === "rescan" || action === "remove") {
        const id = data.system;
        if (!configs.has(id)) throw invalid("Unknown library.");
        if (action === "rescan") await exclusive(() => save([entries.get(id) ?? { system: id }], true));
        else {
          if (external.has(id)) throw problem(409, "This library is managed by the server.");
          await exclusive(() => commit(new Map([[id, null]])));
        }
      }
      return json(await status());
    } catch (error) {
      res.statusCode = error.statusCode ?? 409;
      return json({ error: error.statusCode ? error.message : "Unable to access the folder or save library changes." });
    }
  }
  return {
    handle, state, authorize: authenticate, status, layout, readBackups,
    save: (requests, { replace = true } = {}) => exclusive(() => {
      if (!replace && requests.some(entry => configs.has(entry.system) || inactive.has(entry.system)))
        throw problem(409, "A selected system already has a library.");
      return save(requests);
    }),
  };
}
