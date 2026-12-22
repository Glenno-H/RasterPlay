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

export function normalizeSearch(text) {
  return text.normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const releaseYear = /^(?:19|20)[\dx]{2}(?:-\d{2}){0,2}$/i;
const region = /^(?:world|usa|europe|japan|asia|australia|brazil|canada|china|france|germany|italy|korea|netherlands|russia|spain|sweden|taiwan|uk|united kingdom|united states|[ujefgis])$/i;
const languages = /^(?:en|fr|de|it|es|ja|pt|nl|sv|da|fi|no|pl|ru|ko|zh|he|ar|cs|hu|tr|english|french|german|italian|spanish|japanese)$/i;
const releaseVersion = /^(?:rev(?:ision)?[ ._-]*[a-z\d.]+|v\d+(?:\.[\da-z]+)*)$/i;
const dumpCode = /^(?:a|b|cr|f|h|o|p|t|tr|u)\d*(?: .+)?$/i;
const modifiedDump = /^(?:(?:cracked|trained|hacked)(?: by .+)?|trainer|alt(?:ernat(?:e|ive))?(?: \d+)?|bugs?)$/i;
const releaseNote = /^(?:original|retail(?: version)?|(?:[a-z]+ )+release|(?:uk|usa|us|europe|japan|spain|france|germany|italy) retail(?: version)?|\d{2,4}k|cngsoft|cp\/?m)$/i;
const cpcRelease = /^(?:version (?:basic [0-9.]+|6128|464)|crack(?:ponx)?|gaps|kinoyhufo|nich|xor|cpc)$/i;
const mediaPart = /^(?:disk|disc|side|part|face|cara|lado|seite)\b/i;
// Only explicit media tags are stackable. Leave untagged numbers, parts,
// subtitles and incomplete Amiga sets in the title.
const sideTag = /^(?:side|face|cara|lado|seite)[ _-]+([a-d]|[1-4])(?: of [2-4])?$/i;
const cpcSource = /^(?:utilitaire|amstar & cpc|pc amstrad international)$/i;
const distinctEdition = /^(?:demo|prototype|sample|beta|alpha|aga|ocs|ecs|cd32|cdtv)\b/i;

// CPC disks remain independently launchable, even in a stack. Only interpret
// numbered disks with a total or an explicit side, never a lone sequel number.
function cpcMedia(stem) {
  return stem
    .replace(/_+((?:side|face|cara|lado|seite)_[a-d1-4])$/i, " ($1)")
    .replace(/\s+-\s+((?:side|face|cara|lado|seite)\s+[a-d1-4]|dis[ck]\s+\d{1,2}(?:[ab]| of \d{1,2}))$/i, " ($1)")
    .replace(/\((\d{1,2}) de (\d{1,2})\)(?:\s*#([12]))?$/i,
      (_, n, total, side) => "(Disk " + n + " of " + total + ")" + (side ? " (Side " + side + ")" : ""));
}

function normalizedTitle(label, fallback) {
  const title = label.trim().replace(/^(.+),\s*(the|a|an)$/i, "$2 $1");
  return normalizeSearch(title) || fallback;
}

function describe(item, system) {
  const stem = item.name.slice(0, -(item.format.length + 1)).trim();
  // TOSEC commonly puts a publisher directly after the release year.
  const source = system === "cpc" ? cpcMedia(stem) : stem;
  const labeled = source.replace(/\((?:19|20)[\dx]{2}(?:-\d{2}){0,2}\)\(([^()]+)\)/i,
    (matched, publisher) => mediaPart.test(publisher) || distinctEdition.test(publisher) ? matched : "");
  let preference = 0, side = "", disk = "";
  const label = labeled.replace(/\(([^()]+)\)|\[([^\[\]]+)\]/g, (matched, parens, brackets) => {
    const tag = (parens ?? brackets).trim();
    const face = sideTag.exec(tag);
    if (face && !side) {
      side = face[1].toLowerCase();
      return " ";
    }
    if (system === "cpc") {
      if (brackets && cpcSource.test(tag)) return "";
      const part = /^dis[ck]\s+(\d{1,2})(?: of (\d{1,2})|([ab]))$/i.exec(tag);
      if (part && !disk && Number(part[1]) > 0) {
        const [, n, total, letter] = part;
        if (total && (Number(total) < 2 || Number(n) > Number(total))) return matched;
        if (letter && side) return matched;
        disk = " disk " + n + (total ? " of " + total : "");
        if (letter) side = letter.toLowerCase();
        if (Number(n) > 1) preference -= 512;
        return " ";
      }
    }
    if (releaseYear.test(tag) || releaseVersion.test(tag)) return "";
    if (tag === "!" || /^original$/i.test(tag)) {
      // Many CPC original dumps have unsupported track layouts. Keep them
      // available in Versions, but favour a regular disk for one-click play.
      preference += system === "cpc" && tag !== "!" ? -128 : 4;
      return "";
    }
    if ((brackets && dumpCode.test(tag)) || modifiedDump.test(tag)) {
      preference -= 16;
      return "";
    }
    if (releaseNote.test(tag) || (system === "cpc" && cpcRelease.test(tag))) return "";
    const values = tag.split(/\s*,\s*/);
    if (values.every(value => region.test(value) || languages.test(value))) {
      if (/\bworld\b/i.test(tag)) preference += 3;
      else if (/\b(?:usa|europe|english|uk)\b/i.test(tag)) preference += 2;
      return "";
    }
    return matched;
  });
  const fallback = normalizeSearch(stem) || item.name;
  const baseTitle = normalizedTitle(label, fallback);
  const diskTitle = baseTitle + disk + (side ? " side " + side : "");
  const title = item.set
    ? normalizedTitle(label.replace(/\(disk \d{1,2} of \d{1,2}\)/i, ""), fallback)
    : baseTitle;
  // Even a cover on side B shouldn't make it the default boot disk.
  if (side && side !== "a" && side !== "1") preference -= 256;
  return { diskTitle, title, preference, compilation: /&/.test(label),
    mediaPart: !!disk || !!side || /[([](?:disk|disc|side)[ _]+|\b(?:disk|disc|side)[ _]+[a-z\d]$|#\d/i.test(label) };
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
  for (const { item, search } of library.entries.values()) {
    const row = { item, search, system, ...describe(item, system) };
    row.words = row.title.split(" ");
    row.diskWords = row.diskTitle === row.title ? row.words : row.diskTitle.split(" ");
    byId.set(item.id, row);
    addGroup(all, row.diskTitle, row);
    if (!item.playable) continue;
    addGroup(disks, row.diskTitle, row);
    if (!item.set || item.set[0].id === item.id) addGroup(games, row.title, row);
  }
  const index = { byId, games, disks, all, sorted: new Map(), system, info: library.info };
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

function compareRelease(a, b) {
  return releaseScore(b) - releaseScore(a) ||
    collator.compare(a.item.name, b.item.name) || compareId(a, b);
}

function compareId(a, b) {
  return a.item.id < b.item.id ? -1 : a.item.id === b.item.id ? 0 : 1;
}

function makeItem(row, versionCount) {
  return { ...row.item, system: row.system, versionCount };
}

// Discovery uses the same release grouping and representatives as the shelf.
export function* discoveryEntries(system, library) {
  const index = indexed(system, library);
  for (const [title, rows] of index.games) {
    yield { title, releases: [...rows].sort(compareRelease).map(row => row.item) };
  }
}

export function discoveryTitle(system, library, id) {
  return indexed(system, library).byId.get(id)?.title;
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
    for (const [title, rows] of index[filter]) {
      if (filter === "all") {
        for (const row of rows) groups.push({ title, system: index.system, row });
      } else {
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
      page.items.push(makeItem(best, group.rows.length));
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
        ? index.games.get(row.title)
        : index.disks.get(row.diskTitle))?.filter(matches);
      if (releases) {
        page.total = releases.length;
        page.items = [...releases].sort(compareRelease).slice(offset, offset + limit)
          .map(release => makeItem(release, releases.length));
      }
      break;
    }
    return page;
  }

  if (!q && !ids && !restricted) return defaultPage(page, query, indexes);

  const ranking = [];
  const score = scorer(q, ids ? "all" : filter);
  const record = (row, title, rank, count) => {
    ranking.push({ row, title, system: row.system, rank, count });
  };
  if (ids) {
    for (const id of ids) {
      for (const index of indexes) {
        const row = index.byId.get(id);
        if (!row || !matches(row)) continue;
        const rank = score(row);
        if (rank >= 0) record(row, row.diskTitle, rank, 1);
        break;
      }
    }
  } else {
    for (const index of indexes) {
      for (const [title, entries] of index[filter]) {
        const group = restricted ? entries.filter(matches) : entries;
        if (filter === "all") {
          for (const row of group) {
            const rank = score(row);
            if (rank >= 0) record(row, title, rank, 1);
          }
          continue;
        }
        let best, bestRank = Infinity;
        for (const row of group) {
          const rank = score(row);
          if (rank < 0 || rank > bestRank) continue;
          if (rank < bestRank || compareRelease(row, best) < 0) {
            best = row;
            bestRank = rank;
          }
        }
        if (best) record(best, title, bestRank, group.length);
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
  page.items = ranking.slice(offset, offset + limit).map(({ row, count }) => makeItem(row, count));
  return page;
}
