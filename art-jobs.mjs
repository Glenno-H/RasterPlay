// One shared queue per server. All provider requests originate from fixed
// catalogues. Browser requests can select entries but never supply URLs.
import { randomUUID } from "node:crypto";
import { setImmediate as yieldToServer, setTimeout as delay } from "node:timers/promises";
import { kinds, openArtStore } from "./art-store.mjs";
import { imageType, maxImageBytes } from "./artwork-cache.mjs";
import * as sources from "./art-providers.mjs";

const problem = (status, message) => Object.assign(Error(message), { status });
const normalize = s => s.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const active = job => ["running", "paused"].includes(job?.state);
const busy = () => problem(429, "Artwork requests are busy. Try again shortly.");

async function body(req) {
  const origin = process.env.REPLAY_PUBLIC_ORIGIN || (req.socket.encrypted ? "https://" : "http://") + req.headers.host;
  if (req.headers.origin !== origin || req.headers["x-rasterplay"] !== "1" ||
      !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
    throw problem(403, "Use the artwork controls on this server.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw problem(413, "Request too large.");
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw problem(400, "Invalid request.");
}

export function artworkManager(readers, read, {
  directory = process.env.REPLAY_ART_DIR, limit, fetchImpl = fetch,
  catalogue = sources.catalogue, providers = sources.providers,
} = {}) {
  let store, job, controller, requests = 0, searches = 0;
  let reason = "Set REPLAY_ART_DIR to a dedicated writable directory and restart the server.";
  if (directory) {
    try {
      store = openArtStore(directory, limit);
      job = store.load();
      if (job?.state === "running") {
        job.state = "paused";
        job.message = "Server restarted. Resume to continue.";
        store.save(job);
      }
    } catch {
      store = undefined;
      reason = "Check artwork directory permissions and Node.js SQLite support.";
      console.warn(reason);
    }
  }
  const status = () => ({
    enabled: !!store, reason: store ? undefined : reason, providers,
    job: job ? { ...job, revisions: undefined } : null, bytes: store?.bytes ?? 0, limit: store?.limit ?? 0,
  });
  const choices = (system, provider, wanted) => providers.filter(p =>
    (provider === "all" || p.id === provider) && p.systems.includes(system) &&
    p.kinds.some(kind => wanted.includes(kind)));

  // Coalesce overlapping searches. Expire unsuccessful catalogues too, to
  // avoid hammering a rate-limited API. Keep at most two large trees.
  const trees = new Map(), candidates = new Map();
  async function tree(id, system) {
    const key = id + "/" + system;
    let entry = trees.get(key);
    if (!entry || entry.until < Date.now()) {
      trees.delete(key);
      if (trees.size >= 2) {
        const free = [...trees].find(([, tree]) => !tree.pending);
        if (!free) throw busy();
        trees.delete(free[0]);
      }
      entry = { pending: true, until: Date.now() + 3600000 };
      entry.promise = store.catalogue(key, () => catalogue(id, system, { fetchImpl })).catch(error => {
        entry.until = Date.now() + (/rate limit|HTTP (403|429)/.test(error.message) ? 3600000 : 60000);
        throw error;
      }).finally(() => { entry.pending = false; });
      trees.set(key, entry);
    }
    return entry.promise;
  }
  async function download(url, signal) {
    const u = new URL(url);
    if (u.protocol !== "https:" || !sources.imageHosts.includes(u.host) || u.username || u.password)
      throw Error("Invalid source");
    if (requests >= 8) throw busy();
    requests++;
    try {
      const timeout = AbortSignal.timeout(18000);
      const response = await fetchImpl(url, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: "error",
        headers: { "User-Agent": "RasterPlay-Artwork" },
      });
      if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxImageBytes) {
        await response.body?.cancel();
        throw Error("Image unavailable (HTTP " + response.status + ")");
      }
      let length = 0;
      const chunks = [];
      for await (const chunk of response.body) {
        length += chunk.byteLength;
        if (length > maxImageBytes) throw Error("Image too large");
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks, length);
      if (!imageType(data)) throw Error("Invalid image");
      return data;
    } finally { requests--; }
  }

  async function run(current, signal) {
    let consecutive = 0, available = false, saved = current.downloaded;
    try {
      const libraries = [];
      for (const system of current.systems) {
        if (!readers.has(system)) throw problem(409, "Library configuration changed. Start a new download.");
        libraries.push([system, await read(system)]);
      }
      signal.throwIfAborted();
      current.total = libraries.reduce((n, [, library]) => n + library.entries.size, 0);
      let cursor = 0;
      for (const [system, library] of libraries) {
        // Use a stable cursor only for the lifetime of this snapshot. Recheck
        // after a scan so changes to the order never skip newly indexed games.
        const revision = library.revision;
        if (current.revisions?.[system] && current.revisions[system] !== revision)
          throw problem(409, "Library changed. Start a new download to check the updated index.");
        (current.revisions ??= {})[system] = revision;
        if (cursor + library.entries.size <= current.processed) {
          cursor += library.entries.size;
          continue;
        }
        current.system = system;
        const matchers = [];
        for (const p of choices(system, current.provider, current.kinds)) {
          try {
            const items = await tree(p.id, system);
            signal.throwIfAborted();
            matchers.push(sources.prepareMatches(items));
            available = true;
          } catch (error) {
            signal.throwIfAborted();
            current.failed++;
            current.message = p.name + " catalogue unavailable for " + system +
              (/rate limit|HTTP (403|429)/.test(error.message) ? ". Try again in an hour." : ". Try again later.");
          }
        }
        for (const { item } of library.entries.values()) {
          if (++cursor <= current.processed) continue;
          signal.throwIfAborted();
          const missing = current.kinds.filter(kind => !item.art?.[kind]);
          if (missing.length && matchers.length) {
            const matches = matchers.map(match => match([item.name]));
            for (const kind of missing) {
              const hit = matches.find(m => m[kind])?.[kind];
              if (!hit) continue;
              let data;
              if (!store.lookup(hit.url)) {
                try {
                  if (requests >= 7) await delay(300, null, { signal });
                  data = await download(hit.url, signal);
                  signal.throwIfAborted();
                  consecutive = 0;
                } catch (error) {
                  signal.throwIfAborted();
                  current.failed++;
                  if (++consecutive >= 5 || /rate limit|HTTP (403|429)/.test(error.message))
                    throw problem(502, "Provider unavailable or rate limited. Try again later.");
                  continue;
                }
              }
              // The scanner may have swapped its index during a long download.
              const latest = await read(system);
              signal.throwIfAborted();
              if (latest !== library)
                throw problem(409, "Library changed. Start a new download to check the updated index.");
              if (store.link(system, latest, item.id, kind, hit.url, data, false) && data)
                current.downloaded++;
            }
          }
          if (current.kinds.some(k => item.art?.[k])) current.matched++;
          current.processed = cursor;
          if (cursor % 100 === 0 || current.downloaded !== saved) {
            saved = current.downloaded;
            store.save(current);
            await yieldToServer();
          }
        }
        signal.throwIfAborted();
      }
      current.state = available || !current.failed ? "completed" : "failed";
      if (!current.message && current.failed) current.message = "Some images were unavailable. Retry missing images later.";
    } catch (error) {
      if (signal.aborted) return;
      current.state = "failed";
      current.message = error.quota || error.status ? error.message : "Check the library index and artwork storage.";
    }
    if (!signal.aborted) store.save(current);
  }

  function command(action, data, selected) {
    if (action === "start") {
      if (active(job)) throw problem(409, "Finish or cancel the current download first.");
      const { system, provider, kinds: wanted } = data;
      if (!Array.isArray(wanted) || !wanted.length || !wanted.every(k => kinds.includes(k)))
        throw problem(400, "Choose artwork types.");
      const systems = [...readers.keys()].filter(s => (selected ? selected.includes(s) : system === "all" || s === system) &&
        choices(s, provider, wanted).length);
      if (!systems.length) throw problem(400, "Choose a connected library and available provider.");
      job = { id: randomUUID(), systems, provider, kinds: [...new Set(wanted)], processed: 0,
        total: 0, downloaded: 0, matched: 0, failed: 0, system: systems[0] };
    } else {
      if (!active(job) || data.id !== job.id || (action === "resume" && job.state !== "paused") ||
          (action === "pause" && job.state !== "running"))
        throw problem(409, "The download has changed. Refresh its status.");
      controller?.abort();
    }
    job.state = ({ pause: "paused", cancel: "cancelled" })[action] ?? "running";
    job.message = "";
    store.save(job);
    if (job.state === "running") {
      controller = new AbortController();
      const current = job;
      run(current, controller.signal).catch(() => {
        current.state = "failed";
        current.message = "Unable to save artwork progress.";
      });
    }
    return status();
  }

  async function search({ system, provider, kind, q }) {
    if (typeof q !== "string" || q.length > 160 || !normalize(q)) throw problem(400, "Enter a game title.");
    const list = choices(system, provider, [kind]);
    if (!list.length) throw problem(400, "Choose an available provider.");
    if (searches >= 2) throw busy();
    searches++;
    try {
      const words = normalize(q.replace(/\.[a-z0-9]{1,6}$/i, "").replace(/\s*[(\[].*$/, "")).split(" ");
      const items = [];
      let success = false;
      for (const p of list) {
        let entries;
        try { entries = await tree(p.id, system); } catch { continue; }
        success = true;
        for (const entry of entries) {
          if (entry.kind !== kind) continue;
          const text = normalize(entry.name + " " + (entry.alias ?? ""));
          if (!words.every(word => text.includes(word))) continue;
          const { id, name } = entry;
          if (candidates.size >= 256) candidates.delete(candidates.keys().next().value);
          candidates.set(id, { ...entry, provider: p.id, system });
          items.push({ id, name, provider: p.id, kind, preview: "/api/artwork/preview/" + id });
          if (items.length >= 6) return { items };
        }
      }
      if (!success) throw problem(502, "Catalogue unavailable. Try again later.");
      return { items };
    } finally { searches--; }
  }
  async function edit(action, data) {
    const { system, game, kind, provider, id } = data;
    if (!readers.has(system) || !kinds.includes(kind)) throw problem(400, "Invalid system or artwork type.");
    if (action === "search") return search(data);
    const library = await read(system);
    if (!library.entries.has(game)) throw problem(404, "Game unavailable.");
    if (action === "clear") store.clear(system, library, game, kind);
    else {
      const entry = candidates.get(id);
      if (!entry || entry.system !== system || entry.kind !== kind || entry.provider !== provider)
        throw problem(400, "Search for the image again.");
      const bytes = store.lookup(entry.url) ? null : await download(entry.url);
      store.link(system, await read(system), game, kind, entry.url, bytes, true);
    }
    return { ok: true };
  }
  return {
    get enabled() { return !!store; },
    startCovers(selected) {
      if (!store) return "Artwork downloads are disabled.";
      if (active(job)) return "Another download is active. Start covers from Artwork later.";
      try {
        const { job } = command("start", { provider: "all", kinds: ["cover"] }, selected);
        return "Downloading missing covers for " + job.systems.length + " supported libraries.";
      } catch {
        return "Couldn't start covers. Check provider availability in Artwork.";
      }
    },
    attach(system, library) {
      try { store?.attach(system, library); }
      catch {
        controller?.abort();
        store = undefined;
        reason = "Check the artwork database and restart the server.";
        console.warn(reason);
      }
    },
    read(system, hash) {
      try { return store?.read(system, hash); }
      catch { return undefined; }
    },
    async handle(req, res, action) {
      const json = (value, code = 200) => res.writeHead(code, { "Content-Type": "application/json" })
        .end(JSON.stringify(value));
      try {
        if (action === "status" && req.method === "GET") return json(status());
        if (!store) throw problem(503, reason);
        if (req.method === "GET" && action.startsWith("preview/")) {
          const entry = candidates.get(action.slice(8));
          if (!entry) throw problem(404, "Search again.");
          const hash = store.lookup(entry.url);
          const data = (hash && store.read(entry.system, hash)?.bytes) || await download(entry.url);
          return res.writeHead(200, { "Content-Type": imageType(data),
            "Content-Security-Policy": "default-src 'none'; sandbox" }).end(data);
        }
        if (req.method !== "POST") throw problem(405, "Use the artwork controls.");
        const data = await body(req);
        if (["start", "pause", "resume", "cancel"].includes(action)) return json(command(action, data));
        if (["search", "apply", "clear"].includes(action)) return json(await edit(action, data));
        throw problem(404, "Unknown action.");
      } catch (error) {
        return json({ error: error.status || error.quota ? error.message : "Artwork unavailable. Try again later." },
          error.status ?? (error.quota ? 507 : 502));
      }
    },
  };
}
