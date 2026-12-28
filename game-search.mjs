import { describeRelease, normalizeSearch, releaseLabels, settleTitles } from "./titles.mjs";
export { normalizeSearch };

const validId = /^[a-f0-9]{32}$/;
const filters = new Set(["games", "disks", "all"]);
const collator = new Intl.Collator("en", { numeric: true });
const indexes = new WeakMap();

export function gameQuery(params, readers) {
  const system = params.get("system") ?? "all";
  const q = params.get("q") ?? "";
  const filter = params.get("filter") ?? "games";
  const limit = Number(params.get("limit") ?? 30);
  const offset = Number(params.get("offset") ?? 0);
  const rawIds = params.get("ids");
  const ids = rawIds === null ? null : [...new Set(rawIds ? rawIds.split(",") : [])];
  const order = params.get("order");
  const versions = params.get("versions");
  const members = params.get("collection");
  const collection = members === null ? null : new Set(members ? members.split(",") : []);
  const facets = ["folder", "region", "genre", "year"].filter(k => params.has(k))
    .map(k => [k, params.get(k)]);
  if (
    (collection && (collection.size > 200 ||
      [...collection].some(ref => !/^[a-z0-9]+:[a-f0-9]{32}$/.test(ref)))) ||
    facets.some(([key, value]) => value.length > (key === "folder" ? 4096 : 255)) ||
    (system !== "all" && !readers.has(system)) || q.length > 160 ||
    !filters.has(filter) || !Number.isSafeInteger(offset) || offset < 0 ||
    !Number.isInteger(limit) || limit < 1 || limit > 100 ||
    (ids && (ids.length > 200 || ids.some(id => !validId.test(id)))) ||
    (order !== null && (order !== "recent" || !ids)) ||
    (versions !== null && (!validId.test(versions) || ids))
  ) return null;
  return { system, q: normalizeSearch(q), filter, limit, offset, ids, order, versions, collection, facets };
}

function addGroup(groups, title, row) {
  const known = groups.get(title);
  if (known) known.push(row);
  else groups.set(title, [row]);
}

function indexed(system, library) {
  const known = indexes.get(library);
  if (known) return known;
  const byId = new Map(), games = new Map(), disks = new Map(), all = new Map();
  const items = [...library.entries.values()].map(entry => entry.item);
  const labels = releaseLabels(items, system);
  const rows = [...library.entries.values()].map(({ item, search }) =>
    ({ item, search, system, library, ...describeRelease(item, system, labels) }));
  settleTitles(rows);
  for (const row of rows) {
    const { item } = row;
    row.words = row.title.split(" ");
    row.diskWords = row.diskTitle === row.title ? row.words : row.diskTitle.split(" ");
    byId.set(item.id, row);
    addGroup(all, row.diskKey, row);
    if (!item.playable) continue;
    addGroup(disks, row.diskKey, row);
    if (!item.set || item.set[0].id === item.id) addGroup(games, row.key, row);
  }
  const index = { byId, games, disks, all, sorted: new Map(), system, info: library.info, defaults: library.defaults };
  indexes.set(library, index);
  return index;
}

function oneEdit(word, token) {
  if (Math.abs(word.length - token.length) > 1) return false;
  let first = 0;
  while (first < word.length && word[first] === token[first]) first++;
  if (word.length < token.length) return word.slice(first) === token.slice(first + 1);
  if (word.length > token.length) return word.slice(first + 1) === token.slice(first);
  return word.slice(first + 1) === token.slice(first + 1) ||
    (word[first] === token[first + 1] && word[first + 1] === token[first] &&
      word.slice(first + 2) === token.slice(first + 2));
}

function scorer(q, filter) {
  if (!q) return () => 0;
  const words = q.split(" ").map(word => ({
    word,
    typo: word.length >= 4 && !/\p{N}/u.test(word),
    seen: new Map(),
  }));
  return row => {
    const title = filter === "games" ? row.title : row.diskTitle;
    if (title === q) return 0;
    const part = row.mediaPart && (filter !== "games" || row.title === row.diskTitle);
    const penalty = (row.compilation ? 100 : 0) + (part ? 4 : 0);
    if (title.startsWith(q)) return 1 + penalty;
    if (title.includes(q)) return 2 + penalty;
    const tokens = filter === "games" ? row.words : row.diskWords;
    let loose = 0;
    let fuzzy = false;
    function similar(word, token, seen) {
      if (seen.has(token)) return seen.get(token);
      const matches = !/\p{N}/u.test(token) && oneEdit(word, token);
      if (seen.size < 2048) seen.set(token, matches);
      return matches;
    }
    for (const { word, typo, seen } of words) {
      if (title.includes(word)) continue;
      if (row.search.includes(word)) {
        loose += 1;
        continue;
      }
      if (!typo) return -1;
      if (!tokens.some(token => similar(word, token, seen))) return -1;
      fuzzy = true;
    }
    if (!fuzzy) return 3 + loose + penalty;
    const starts = words.every(({ word, typo, seen }, i) =>
      tokens[i] && (word === tokens[i] || (typo && similar(word, tokens[i], seen))));
    return (starts ? (words.length === tokens.length ? 10 : 11) : 12) + loose + penalty;
  };
}

function releaseScore({ item, preference }) {
  const art = item.art;
  return preference + (art?.cover ? 96 : art?.screen ? 80 : art?.title || art?.logo ? 64 : 0);
}

// Someone picked this version to start first. For a disk set, that covers every
// disk in it. The server attaches the live choices to each library.
function chosen({ item, library }) {
  const ids = library.defaults?.ids;
  return Boolean(ids?.size && (ids.has(item.id) || (item.set && ids.has(item.set[0].id))));
}

function compareRelease(a, b) {
  return chosen(b) - chosen(a) || releaseScore(b) - releaseScore(a) ||
    collator.compare(a.item.name, b.item.name) || compareId(a, b);
}

function compareId(a, b) {
  return a.item.id < b.item.id ? -1 : a.item.id === b.item.id ? 0 : 1;
}

function makeItem(row, versionCount) {
  return { ...row.item, system: row.system, versionCount };
}

// Another version's picture is better than a blank card. Versions still shows
// what each file has of its own.
function makeCard(row, rows) {
  const card = makeItem(row, rows.length);
  if (rows.length < 2) return card;
  const art = Object.assign({}, ...rows.toSorted(compareRelease).reverse().map(({ item }) => item.art), row.item.art);
  return Object.keys(art).length ? { ...card, art } : card;
}

// Discovery uses the same release grouping and representatives as the shelf.
export function* discoveryEntries(system, library) {
  const index = indexed(system, library);
  for (const [title, rows] of index.games) {
    yield { title, releases: [...rows].sort(compareRelease).map(row => row.item) };
  }
}

export function discoveryTitle(system, library, id) {
  return indexed(system, library).byId.get(id)?.key;
}

// Every indexed file of the game that this file belongs to.
export function versionIds(system, library, id) {
  const { byId } = indexed(system, library);
  const key = byId.get(id)?.key;
  return key === undefined ? [] : [...byId.values()].filter(row => row.key === key).map(row => row.item.id);
}

function compareTitle(a, b) {
  return collator.compare(a.title, b.title) ||
    collator.compare(a.system, b.system) ||
    (a.title < b.title ? -1 : a.title > b.title ? 1 : 0);
}

// Sort each library once per mode. The representative is chosen from current
// artwork only when its group is displayed.
function sortedGroups(index, filter) {
  if (!index.sorted.has(filter)) {
    const groups = [];
    for (const rows of index[filter].values()) {
      if (filter === "all") {
        for (const row of rows) groups.push({ title: row.diskTitle, system: index.system, row });
      } else {
        const title = filter === "games" ? rows[0].title : rows[0].diskTitle;
        groups.push({ title, system: index.system, rows });
      }
    }
    groups.sort((a, b) => compareTitle(a, b) || (filter === "all" &&
      (collator.compare(a.row.item.name, b.row.item.name) || compareId(a.row, b.row))));
    index.sorted.set(filter, groups);
  }
  return index.sorted.get(filter);
}

function defaultPage(page, query, indexes) {
  const { filter, offset, limit } = query;
  const lists = indexes.map(index => ({ groups: sortedGroups(index, filter), cursor: 0 }));
  page.total = lists.reduce((count, { groups }) => count + groups.length, 0);
  const end = Math.min(offset + limit, page.total);
  for (let i = 0; i < end; i++) {
    let next, group;
    for (const list of lists) {
      const candidate = list.groups[list.cursor];
      if (candidate && (!group || compareTitle(candidate, group) < 0)) {
        next = list;
        group = candidate;
      }
    }
    next.cursor++;
    if (i < offset) continue;
    if (group.row) {
      page.items.push(makeItem(group.row, 1));
    } else {
      let best = group.rows[0];
      for (const row of group.rows) {
        if (compareRelease(row, best) < 0) best = row;
      }
      page.items.push(makeCard(best, group.rows));
    }
  }
  return page;
}

export function gamePage(query, libraries, unavailable) {
  const { q, filter, limit, offset, ids, order, versions } = query;
  const indexes = libraries.map(([system, library]) => indexed(system, library));
  const page = { items: [], total: 0, files: 0, disks: 0, games: 0,
    systems: indexes.length, unavailable };
  for (const index of indexes) {
    page.files += index.info.files;
    page.disks += index.disks.size;
    page.games += index.games.size;
  }
  const restricted = query.collection || query.facets?.length;
  const matches = row => {
    if (!restricted) return true;
    if (query.collection && !query.collection.has(row.system + ":" + row.item.id)) return false;
    return !query.facets?.some(([k, v]) => row.item[k] !== v &&
      !(k === "folder" && v && row.item.folder.startsWith(v + "/")));
  };
  if (versions) {
    for (const index of indexes) {
      const row = index.byId.get(versions);
      if (!row) continue;
      const releases = (filter === "games"
        ? index.games.get(row.key)
        : index.disks.get(row.diskKey))?.filter(matches);
      if (releases) {
        page.total = releases.length;
        page.items = [...releases].sort(compareRelease).slice(offset, offset + limit)
          .map(release => ({ ...makeItem(release, releases.length), ...(chosen(release) && { default: true }) }));
        page.canSetDefault = Boolean(index.defaults?.enabled);
      }
      break;
    }
    return page;
  }

  if (!q && !ids && !restricted) return defaultPage(page, query, indexes);

  const ranking = [];
  const score = scorer(q, ids ? "all" : filter);
  const record = (row, title, rank, rows) => {
    ranking.push({ row, title, system: row.system, rank, rows });
  };
  if (ids) {
    for (const id of ids) {
      for (const index of indexes) {
        const row = index.byId.get(id);
        if (!row || !matches(row)) continue;
        const rank = score(row);
        if (rank >= 0) record(row, row.diskTitle, rank, [row]);
        break;
      }
    }
  } else {
    for (const index of indexes) {
      for (const entries of index[filter].values()) {
        const group = restricted ? entries.filter(matches) : entries;
        if (filter === "all") {
          for (const row of group) {
            const rank = score(row);
            if (rank >= 0) record(row, row.diskTitle, rank, [row]);
          }
          continue;
        }
        let best, leadRank, bestRank = Infinity;
        for (const row of group) {
          const rank = score(row);
          if (rank < 0) continue;
          bestRank = Math.min(bestRank, rank);
          // A chosen version leads whenever it matches. Otherwise the closest
          // name does. Either way the card keeps the group's best position.
          const order = best ? chosen(best) - chosen(row) || rank - leadRank || compareRelease(row, best) : -1;
          if (order < 0) {
            best = row;
            leadRank = rank;
          }
        }
        if (best) record(best, filter === "games" ? best.title : best.diskTitle, bestRank, group);
      }
    }
  }
  if (order !== "recent") ranking.sort((a, b) => a.rank - b.rank ||
    compareTitle(a, b) ||
    collator.compare(a.row.item.name, b.row.item.name) || compareId(a.row, b.row));

  if (q && !ids && indexes.length > 1) {
    // For equally relevant titles, show one match from each machine first.
    // Apply before slicing so adjacent pages never repeat or drop a result.
    for (let start = 0; start < ranking.length;) {
      const seen = new Set();
      const first = [], rest = [];
      let end = start;
      while (end < ranking.length && ranking[end].rank === ranking[start].rank) {
        const hit = ranking[end++];
        (seen.has(hit.system) ? rest : first).push(hit);
        seen.add(hit.system);
      }
      for (const hit of first) ranking[start++] = hit;
      for (const hit of rest) ranking[start++] = hit;
    }
  }
  page.total = ranking.length;
  page.items = ranking.slice(offset, offset + limit).map(({ row, rows }) => makeCard(row, rows));
  return page;
}
