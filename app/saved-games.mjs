// Preserve each player's existing per-machine keys. Older versions recorded
// order within a machine but no timestamps across machines.
import { profileKey } from "./preferences.mjs";

const memory = new Map();
const valid = /^[a-f0-9]{32}$/;
function read(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    const list = JSON.parse(localStorage.getItem(profileKey(key)));
    if (Array.isArray(list)) return list;
  } catch {}
  return [];
}
function write(key, list) {
  try {
    localStorage.setItem(profileKey(key), JSON.stringify(list));
    memory.delete(key);
    return true;
  } catch {
    memory.set(key, list);
    return false;
  }
}
function keys(key, limit) {
  return [...new Set(read(key).filter(id => typeof id === "string" && valid.test(id)))].slice(0, limit);
}
const keyFor = (system, id) => system + ":" + id;
const recentLimit = 30;
export function remember(system, id) {
  const add = (key, value) => write(key, [value, ...read(key).filter(v => v !== value)].slice(0, recentLimit));
  add(system + ".recent", id);
  add("all.recent", keyFor(system, id));
}
export function favouritesFor(system) {
  return new Set(keys(system + ".favourites", 200));
}
export function saveFavourites(system, ids) {
  return write(system + ".favourites", [...ids]);
}

function history(systems) {
  const legacy = systems.map(system =>
    keys(system + ".recent", recentLimit).map(id => keyFor(system, id)));
  const known = new Set(legacy.flat());
  const ordered = new Set(read("all.recent").filter(value => known.has(value)));
  for (let i = 0; i < recentLimit; i++)
    for (const list of legacy) if (list[i]) ordered.add(list[i]);
  return [...ordered].slice(0, recentLimit);
}

// Scope IDs to their source library and keep private lists out of large URLs.
// Only the player's own saved rows are fetched. The main search stays paged.
export async function savedGames(systems, filter, q, favourites, signal, legacyCpc = false) {
  const recent = filter === "recent" ? history(systems) : null;
  const pages = await Promise.all(systems.map(async system => {
    const ids = recent
      ? recent.filter(key => key.startsWith(system + ":")).map(key => key.split(":")[1])
      : [...favourites.get(system)];
    const items = [];
    let stats;
    for (let offset = 0; offset < Math.max(1, ids.length); offset += 100) {
      const params = new URLSearchParams({
        system, q, filter: "all", ids: ids.slice(offset, offset + 100).join(","), limit: 100,
      });
      const response = await fetch((legacyCpc ? "/api/cpc?" : "/api/games?") + params, { signal });
      if (response.status === 503) return { unavailable: [system], items: [] };
      if (!response.ok) throw Error();
      stats = await response.json();
      if (legacyCpc) {
        stats.games = stats.disks;
        for (const item of stats.items) item.system = system;
      }
      items.push(...stats.items);
    }
    return { ...stats, items };
  }));
  const available = pages.filter(page => !page.unavailable?.length);
  if (!available.length) throw Error();
  const sum = field => available.reduce((total, page) => total + page[field], 0);
  const items = available.flatMap(page => page.items);
  if (recent) {
    const rank = item => recent.indexOf(keyFor(item.system, item.id));
    items.sort((a, b) => rank(a) - rank(b));
  } else {
    const sorter = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    items.sort((a, b) => sorter.compare(a.name, b.name));
  }
  return {
    items, total: items.length, systems: available.length, files: sum("files"),
    games: sum("games"), disks: sum("disks"), unavailable: pages.flatMap(p => p.unavailable ?? []),
  };
}
