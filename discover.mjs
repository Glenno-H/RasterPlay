import { randomInt, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { discoveryEntries, discoveryTitle, normalizeSearch } from "./game-search.mjs";
import { gameTitle } from "./app/artwork.mjs";
import { problem } from "./library-access.mjs";
import { wikidataLookup } from "./discover-wikidata.mjs";
import { hardwareTimeline } from "./discover-hardware.mjs";

const referencePattern = /^[a-z0-9]+:[a-f0-9]{32}$/;
const key = (item) => item.system + ":" + item.id;
const fields = {
  title: 160, description: 4000, developer: 160, publisher: 160,
  genre: 100, region: 100, year: 4, players: 40, series: 160, source: 240,
};
const maximumBytes = 4 * 1024 * 1024;
const str = (value) => typeof value === "string";
const record = (value) => value && typeof value === "object" && !Array.isArray(value);

function metadata(value) {
  if (!record(value)) throw problem(400, "Invalid metadata entry.");
  const result = {};
  for (const [field, limit] of Object.entries(fields)) {
    if (value[field] === undefined) continue;
    if (!str(value[field]) || value[field].length > limit)
      throw problem(400, "Invalid metadata field: " + field);
    const cleaned = value[field].trim();
    if (field === "year" && cleaned && !/^(?:19|20)\d{2}$/.test(cleaned))
      throw problem(400, "Enter a four-digit release year.");
    if (cleaned) result[field] = cleaned;
  }
  return result;
}

export function mergeDiscoveryItem(item, system, imported) {
  return { ...item, system, title: gameTitle(item), ...imported };
}

async function readRequest(req) {
  const origin = process.env.REPLAY_PUBLIC_ORIGIN || (req.socket.encrypted ? "https://" : "http://") + req.headers.host;
  if (req.headers.origin !== origin || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || ""))
    throw problem(403, "Open Discover on this server.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maximumBytes) throw problem(413, "Metadata imports are limited to 4 MiB.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks)); }
  catch { throw problem(400, "The metadata file must contain JSON."); }
}

function supportsPlayers(value, filter) {
  // Accept release data such as "1-4", "1 to 4 players", and "2+".
  const match = /^(\d{1,2})(?:\s*(?:[-–—]|to)\s*(\d{1,2}))?\s*(\+)?(?:\s+players?)?$/i
    .exec(value || "");
  if (!match) return false;
  const maximum = Number(match[2] || match[1]);
  return filter === "solo" ? maximum === 1 && !match[3] : maximum >= Number(filter);
}

function related(entry, catalog) {
  const scores = [];
  const title = normalizeSearch(entry.title);
  const prefix = title.replace(/ (?:\d+|ii|iii|iv|v)$/, "");
  for (const item of catalog) {
    if (key(item) === key(entry)) continue;
    const next = normalizeSearch(item.title);
    const seriesMatch = entry.series && item.series && normalizeSearch(entry.series) === normalizeSearch(item.series);
    const titleMatch = next === title || (prefix.length > 3 &&
      (next.startsWith(prefix + " ") || prefix === next));
    // Alternate releases already appear in Versions.
    if (titleMatch && item.system === entry.system && next === title) continue;
    const genreMatch = entry.genre && item.genre && normalizeSearch(entry.genre) === normalizeSearch(item.genre);
    const publisherMatch = entry.publisher && item.publisher &&
      normalizeSearch(entry.publisher) === normalizeSearch(item.publisher);
    const score = (seriesMatch ? 12 : 0) + (titleMatch ? 8 : 0) + (genreMatch ? 4 : 0) +
      (publisherMatch ? 3 : 0);
    if (score) scores.push({ item, score });
  }
  return scores.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, 8).map(({ item }) => item);
}

export function discoverApi({ readers, readLibrary, state, authorize, lookup = wikidataLookup }) {
  const file = state && join(state, "discovery.json");
  let importQueue = Promise.resolve();
  let lookingUp = false;
  let lastLookup = 0;
  let stored;
  let loading;
  const catalogues = new WeakMap();

  const available = async (system) => {
    const ids = system && system !== "all" ? [system] : [...readers.keys()];
    return (await Promise.allSettled(ids.map(async id => [id, await readLibrary(id)])))
      .filter(result => result.status === "fulfilled").map(result => result.value);
  };

  async function overrides() {
    if (!file) return stored ??= {};
    if (stored) return stored;
    loading ??= readFile(file, "utf8").then(text => {
      const parsed = JSON.parse(text);
      if (!record(parsed)) throw Error("Invalid metadata store");
      return parsed;
    }).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return {};
    });
    try {
      const initial = await loading;
      return stored ??= initial;
    }
    finally { loading = undefined; }
  }

  function listing(system, library, imported) {
    const cache = catalogues.get(library);
    const revision = library.defaults?.revision;
    if (cache?.imported === imported && cache.revision === revision) return cache.groups;
    const groups = [...discoveryEntries(system, library)].map(({ title, releases }) => {
      const active = releases.map(item => imported[system + ":" + item.id]).find(Boolean);
      const shared = active && Object.fromEntries(Object.entries(active).filter(([field]) => field !== "region"));
      const versions = releases.map(base => mergeDiscoveryItem(base, system, {
        ...shared, ...imported[system + ":" + base.id],
      }));
      return { title, versions, imported: shared };
    });
    if (imported === stored) catalogues.set(library, { imported, revision, groups });
    return groups;
  }

  function present(item, library) {
    if (!item) return null;
    const updated = library.entries.get(item.id)?.item;
    if (!updated) return item;
    return { ...item, art: updated.art };
  }

  async function save(body) {
    if (body?.version !== 1 || !record(body.games))
      throw problem(400, 'Use a JSON document with "version": 1 and a "games" object.');
    const changes = Object.entries(body.games);
    if (!changes.length) throw problem(400, "The file contains no games.");
    const imported = { ...await overrides() };
    const systems = new Map(await available());
    for (const [ref, value] of changes) {
      if (!referencePattern.test(ref)) throw problem(400, "Invalid game reference.");
      const [system, id] = ref.split(":");
      if (!systems.get(system)?.entries.has(id))
        throw problem(400, "Game is unavailable in the indexed library: " + ref);
      if (value === null) delete imported[ref];
      else imported[ref] = metadata(value);
    }
    const content = JSON.stringify(imported);
    if (Buffer.byteLength(content) > maximumBytes)
      throw problem(413, "The metadata store would exceed 4 MiB.");
    const temp = file + "." + randomUUID();
    try {
      await writeFile(temp, content, { mode: 0o600, flag: "wx" });
      await rename(temp, file);
    } finally { await unlink(temp).catch(() => {}); }
    stored = imported;
    return { updated: changes.length };
  }

  return async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const manage = url.pathname === "/api/manage/discover";
    if (!manage && url.pathname !== "/api/discover") return false;
    const json = (data, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store",
        "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
      }).end(JSON.stringify(data));
      return true;
    };
    try {
      if (["cross-site", "same-site"].includes(req.headers["sec-fetch-site"]))
        throw problem(403, "Open Discover on this server.");
      if (manage) {
        if (req.method !== "POST") throw problem(405, "Use POST to import metadata.");
        if (!file || !(await authorize?.(req, res, "status")))
          throw problem(403, "Sign into library management to import metadata.");
        const body = await readRequest(req);
        if (body?.lookup !== undefined) {
          if (!str(body.lookup) || !body.lookup.trim() || body.lookup.length > 160)
            throw problem(400, "Enter a title up to 160 characters.");
          if (lookingUp || Date.now() - lastLookup < 1000)
            throw problem(429, "Wait for the current Wikidata lookup to finish.");
          lookingUp = true;
          try { return json({ candidates: await lookup(body.lookup.trim()) }); }
          finally { lookingUp = false; lastLookup = Date.now(); }
        }
        const job = importQueue.then(() => save(body));
        importQueue = job.catch(() => {});
        return json(await job);
      }
      if (req.method !== "GET") throw problem(405, "Use GET to browse discovery.");
      const p = url.searchParams;
      const action = p.get("action") || "catalogue";
      if (action === "hardware") return json({ entries: hardwareTimeline });
      const system = p.get("system") || "all";
      const id = p.get("id");
      if ((system !== "all" && !readers.has(system)) ||
          (id !== null && !/^[a-f0-9]{32}$/.test(id))) throw problem(400, "Unknown game reference.");
      const imported = await overrides();
      if (action === "download") {
        if (id) {
          if (system === "all") throw problem(400, "Choose a game system.");
          const library = await readLibrary(system);
          const item = library.entries.get(id)?.item;
          if (!item) throw problem(404, "Game no longer exists.");
          const defaultEntry = mergeDiscoveryItem(item, system);
          const data = Object.fromEntries(Object.keys(fields)
            .filter(field => typeof defaultEntry[field] === "string" && defaultEntry[field])
            .map(field => [field, defaultEntry[field]]));
          res.setHeader("Content-Disposition", 'attachment; filename="game-metadata.json"');
          return json({ version: 1, games: { [key({ id, system })]: { ...data, ...imported[system + ":" + id] } } });
        }
        res.setHeader("Content-Disposition", 'attachment; filename="rasterplay-metadata.json"');
        return json({ version: 1, games: imported });
      }
      if (action === "details") {
        if (!id || system === "all") throw problem(400, "Choose a game first.");
        const library = await readLibrary(system);
        const base = library.entries.get(id)?.item;
        if (!base) throw problem(404, "Game no longer exists.");
        const title = discoveryTitle(system, library, id);
        const group = listing(system, library, imported).find(row => row.title === title);
        const item = mergeDiscoveryItem(base, system, { ...group?.imported, ...imported[system + ":" + id] });
        const versions = (group?.versions || []).map(item => item.id);
        if (!versions.includes(id)) versions.unshift(id);
        const libraries = await available();
        const selection = new Map(libraries);
        const other = libraries.flatMap(([name, lib]) =>
          listing(name, lib, imported).map(row => row.versions[0]));
        return json({
          item, related: related(item, other).map(item => present(item, selection.get(item.system))),
          versionTotal: versions.length,
          versions: versions.slice(0, 100).map(ref => mergeDiscoveryItem(library.entries.get(ref).item,
            system, { ...group?.imported, ...imported[system + ":" + ref] })),
        });
      }
      if (!["catalogue", "surprise", "timeline"].includes(action))
        throw problem(400, "Unknown discovery view.");
      const genre = p.get("genre");
      const region = p.get("region");
      const decade = p.get("decade");
      const after = p.get("after");
      const players = p.get("players");
      const hiddenGems = p.get("gems") === "1";
      const omitSystems = new Set((p.get("omitSystems") || "").split(",").filter(Boolean));
      const offset = Number(p.get("offset") || 0);
      const exclude = new Set((p.get("exclude") || "").split(",").filter(Boolean));
      if ([genre, region].some(value => value?.length > 100) ||
          (decade && !/^(?:19|20)\d0$/.test(decade)) ||
          (after && !/^(?:19|20)\d\d$/.test(after)) || !Number.isSafeInteger(offset) || offset < 0 ||
          (players && !["solo", "2", "4"].includes(players)) || omitSystems.size > 100 ||
          [...omitSystems].some(name => !/^[a-z0-9]{1,24}$/.test(name)) ||
          exclude.size > 200 || [...exclude].some(ref => !referencePattern.test(ref)))
        throw problem(400, "Invalid discovery filters.");
      const libraries = await available(system);
      if (!libraries.length && readers.size) throw problem(503, "The selected libraries are unavailable.");
      const selection = new Map(libraries);
      const display = item => present(item, selection.get(item?.system));
      const genres = new Set(), regions = new Set(), decades = new Set();
      const matches = [];
      const timeline = new Map();
      for (const [name, library] of libraries) {
        for (const { versions } of listing(name, library, imported)) {
          const excluded = omitSystems.has(name) || versions.some(item => exclude.has(key(item)));
          let match;
          for (const item of versions) {
            const era = item.year && item.year.slice(0, 3) + "0";
            if (era && /^(?:19|20)\d0$/.test(era)) decades.add(era);
            if (item.genre) genres.add(item.genre);
            if (item.region) regions.add(item.region);
            if (match || excluded || (players && !supportsPlayers(item.players, players)) ||
                (hiddenGems && !item.description && !library.entries.get(item.id)?.item.art?.screen) ||
                (genre && genre !== item.genre) || (region && region !== item.region) ||
                (decade && decade !== era) || (after && !(Number(item.year) >= Number(after)))) continue;
            match = item;
          }
          if (!match) continue;
          matches.push(match);
          if (action === "timeline" && /^(?:19|20)\d{2}$/.test(match.year)) {
            if (!timeline.has(match.year)) timeline.set(match.year, 0);
            timeline.set(match.year, timeline.get(match.year) + 1);
          }
        }
      }
      const facets = { genres: [...genres].sort(), regions: [...regions].sort(), decades: [...decades].sort() };
      const years = [...timeline.keys()].sort().map(year => ({ year, count: timeline.get(year) }));
      if (action === "surprise")
        return json({ item: display(matches.length ? matches[randomInt(matches.length)] : null), facets });
      if (action === "timeline") {
        const yr = p.get("year");
        if (yr && !/^(?:19|20)\d{2}$/.test(yr)) throw problem(400, "Invalid release year.");
        const dated = matches.filter(item => yr ? item.year === yr : timeline.has(item.year));
        dated.sort((a, b) => a.year.localeCompare(b.year) || a.title.localeCompare(b.title));
        return json({ items: dated.slice(offset, offset + 30).map(display), total: dated.length, facets, years });
      }
      matches.sort((a, b) => a.title.localeCompare(b.title));
      return json({ items: matches.slice(offset, offset + 30).map(display), total: matches.length, facets });
    } catch (error) {
      return json({ message: error.statusCode ? error.message : "Discovery data is unavailable." }, error.statusCode || 503);
    }
  };
}
