// Work out which files are releases of one game. Filenames are the only
// evidence, so keep anything that could be a different game apart.
export function normalizeSearch(text) {
  return text.normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const roman = { ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9" };

// Spelling differences that never separate two games: "Gauntlet II" and
// "Gauntlet 2", "Fire & Forget" and "Fire and Forget", "Pac-Man" and "Pacman".
export function titleKey(title) {
  const words = normalizeSearch(title.replace(/\+\s*$/, " plus").replace(/\s*['’`´]n(?:['’`´]\s*|\s+)/gi, " n ")
    .replace(/(\p{L})['’`´](?=\p{L})/gu, "$1"))
    .split(" ").filter((word, i, all) => all.length < 2 || !/^(?:and|n)$/.test(word))
    .map(word => roman[word] ?? word);
  if (words.length > 1 && words[0] === "the") words.shift();
  // Keep gaps between numbers, so "1 23" and "12 3" stay different.
  return words.join(" ").replace(/(?<!\d) | (?!\d)/g, "");
}

const article = /^(.+),\s*(the|a|an|le|la|les|l'|der|die|das|el|los|las)$/i;
const releaseYear = /^(?:19|20)[\dx]{2}(?:-[\dx]{2}){0,2}$/i;
const region = /^(?:world|usa|europe|japan|asia|australia|brazil|canada|china|france|germany|italy|korea|netherlands|russia|spain|sweden|taiwan|uk|united kingdom|united states|[ujefgis])$/i;
const languages = /^(?:en|fr|de|it|es|ja|pt|nl|sv|da|fi|no|pl|ru|ko|zh|he|ar|cs|hu|tr|el|sp|gr|english|french|german|italian|spanish|japanese|dutch|danish|greek|polish|castellano|fran[cç]ais|frances|ingles)$/i;
const releaseVersion = /^(?:rev(?:ision)?[ ._-]*[a-z\d.]+|v\d+(?:\.[\da-z]+)*)$/i;
const dumpCode = /^(?:a|b|cr|f|h|m|o|p|t|tr|u|v)\d*(?:[ +-].+)?$/i;
const modifiedDump = /^(?:(?:cracked|trained|hacked)(?: by .+)?|hack|trainer(?: .+)?|alt(?:ernat(?:e|ive))?(?: \d+)?|bug ?fix(?:ed)?|bugs?)$/i;
const releaseNote = /^(?:original|retail(?: version)?|(?:[a-z]+ )+release|(?:[a-z]+ )?retail(?: version)?|\d{2,4}ko?|cngsoft|cp\/?m|pd|public domain|domaine public|freeware)$/i;
const cpcRelease = /^(?:version .+|(?:re)?release .+|crack.*|typed by .+|dump(?:ed)? by .+|gaps|weak sectors|kinoyhufo|nich|xor|cpc ?\+?|\d+\. .+|[a-f\d]{6,8}|\d{1,2}[-.]\d{1,2}[-.](?:\d{2}|\d{4}|xx)|the|-)$/i;
const edition = /^(?:(?:playable |rolling )?(?:demo|preview)|prototype|sample|beta|alpha)(?=$|[^a-z])/i;
// A repeated label still names different content when it says what is inside.
const contents = /\b(?:part|parte|partie|vol(?:ume)?|chapter|episode|level|mission|scenario|editor|construction|expansion|extension|music|title|data|intro|game|programs?|programme|system \d+|lenguaje|matem\S*|ciencias|sociales|geogra\S*|histoire|historia|sciences|math\S*|physique|chimie|fran[cç]ais \d.*)(?!\p{L})/iu;
// Magazines and books printed many listings called "Circle" or "Squash".
const printed = /\b(?:amstrad|amstar|schneider|magazine?|mag|computer|computing|hebdo\S*|weekly|micro\S*|megaocio|tilt|science|joystick|livre|book|program\S*|jeux|infos|attack|user|revue|basic|logistrad|sinclair|games for|tips)\b/i;
const extraDisk = /\b(?:save|data|docs?|scenario|boot|program)\b.*\bdis[ck]s?\b|^docs?$/i;
const sideTag = /^(?:side|face|cara|lado|seite)[ _-]*([a-h]|\d{1,2}[a-d]?)(?![a-z\d])/i;
const diskTag = /^(?:(?:dis[ck]|disque)[ _]*)?(\d{1,2})(?:[ _]*(?:of|de)[ _]*(\d{1,2}))?(?:([ab])(?![a-z]))?$/i;
const cpcSource = /^(?:utilitaire|utlitaire|compilation|discmag)$/i;
const mediaPart = /^(?:disk|disc|side|part|face|cara|lado|seite)\b/i;
const tags = /\(([^()]*)\)|\[([^\[\]]*)\]/g;

// Bring the CPC archive's other habits back to "Title (tag) (tag)".
function cpcName(stem, labels) {
  let name = stem;
  if (/__/.test(name)) {
    const [title, ...rest] = name.split(/__+/);
    name = title + rest.filter(Boolean).map(tag =>
      /^[(\[].*[)\]]$/.test(tag) ? " " + tag : " (" + tag.replace(/^\(|\)$/g, "") + ")").join("");
  } else {
    // "Game_TheDog" credits a cracker. "Game_Side_A" is a side.
    const credit = /^(.*[^_])_([^_()[\]]+)$/.exec(name);
    if (credit && (/[)\]]$/.test(credit[1]) || (/\p{L}{3}/u.test(credit[2]) &&
        !/^(?:cpc|the|new|demo|system)\b/i.test(credit[2]) && labels?.has(label(credit[2]))))) name = credit[1];
    name = name.replace(/(?:_(english|french|spanish|german))?_((?:side|face|cara|seite)_[a-d1-4])$/i,
      (matched, language, face) => (language ? " (" + language + ")" : "") + " (" + face + ")");
  }
  return name.replaceAll("_", " ")
    .replace(/([)\]]) ?(?:tom ?& ?jerry|tomjerry)$/i, "$1")
    .replace(/([)\]])[\s!.#-]+$/, "$1")
    .replace(/(\S)\((\d)\)$/, (matched, last, n) => /[)\]]/.test(last) || Number(n) > 1 ? last : matched)
    .replace(/\s+-\s+((?:side|face|cara|lado|seite)\s+[a-d1-4]|dis[ck]\s+\d{1,2}(?:[ab]| of \d{1,2}))$/i, " ($1)")
    .replace(/\((\d{1,2}) de (\d{1,2})\)\s*#([12])$/i, "(Disk $1 of $2) (Side $3)");
}

const stemOf = item => item.name.slice(0, -(item.format.length + 1)).trim();
const label = tag => normalizeSearch(tag);

// Thousands of cracker, magazine and publisher tags share the CPC archive.
// One that follows several different titles describes a release. A tag seen on
// one game only might be its subtitle, so it stays part of the title.
export function releaseLabels(items, system) {
  if (system !== "cpc") return new Set();
  const seen = new Map();
  for (const item of items) {
    const name = cpcName(stemOf(item));
    const title = titleKey(name.split(/\s*[(\[]/)[0]);
    for (const [, parens] of name.matchAll(tags)) {
      const key = parens && label(parens);
      if (!key || contents.test(parens) || edition.test(parens) || parens.includes("&")) continue;
      if (!seen.has(key)) seen.set(key, new Set());
      if (seen.get(key).size < 3) seen.get(key).add(title);
    }
  }
  return new Set([...seen].filter(([, titles]) => titles.size >= 3).map(([key]) => key));
}

function clean(text, fallback) {
  return normalizeSearch(text.trim().replace(article, "$2 $1")) || fallback;
}

export function describeRelease(item, system, labels) {
  const stem = stemOf(item);
  const cpc = system === "cpc", amiga = system === "amiga";
  const name = cpc ? cpcName(stem, labels) : stem;
  // TOSEC puts the publisher directly after the year. On the Amiga, everything
  // after that year describes the release, not the game.
  const dated = /\((?:19|20)[\dx]{2}(?:-[\dx]{2}){0,2}\)/i.exec(name);
  const publisher = /\((?:19|20)[\dx]{2}(?:-[\dx]{2}){0,2}\)\(([^()]+)\)/i.exec(name);
  const publisherAt = publisher && !mediaPart.test(publisher[1]) && !edition.test(publisher[1])
    ? publisher.index + publisher[0].length - publisher[1].length - 2 : -1;
  let preference = 0, side = "", disk = "", source = "", secondary = false, demoscene = false;
  const notes = [];

  const text = name.replace(tags, (matched, parens, brackets, at) => {
    const tag = (parens ?? brackets).trim();
    if (!tag || at === publisherAt) return "";
    const face = sideTag.exec(tag);
    if (face && !side) {
      side = face[1].toLowerCase();
      return " ";
    }
    const part = diskTag.exec(tag);
    if (part && !disk && Number(part[1]) > 0 && (part[2] || /^dis/i.test(tag))) {
      const [, n, total, letter] = part;
      if (total && (Number(total) < 2 || Number(n) > Number(total))) return matched;
      if (letter && side) return matched;
      disk = " disk " + Number(n) + (total ? " of " + Number(total) : "");
      if (letter) side = letter.toLowerCase();
      if (Number(n) > 1) secondary = true;
      return " ";
    }
    if (cpc && brackets && /^demo$/i.test(tag)) {
      demoscene = true;
      return "";
    }
    if (edition.test(tag)) return " " + tag.replace(/^(?:playable |rolling )?(?:demo|preview)/i, "demo") + " ";
    if (releaseYear.test(tag) || releaseVersion.test(tag)) return "";
    if (tag === "!" || /^original\b/i.test(tag)) {
      // Many CPC original dumps have unsupported track layouts. Keep them
      // available in Versions, but favour a regular disk for one-click play.
      preference += cpc && tag !== "!" ? -128 : 4;
      return "";
    }
    if (/^no funciona/i.test(tag)) preference -= 256;
    if (/^(?:weak sectors|gaps)$/i.test(tag)) preference -= 32;
    if ((brackets && dumpCode.test(tag)) || modifiedDump.test(tag) || /^hacked\b/i.test(tag)) {
      // A bad dump or a disk with a virus is the last one to start.
      preference -= brackets && /^[bv]\d*(?:$| )/i.test(tag) ? 64 : 16;
      return "";
    }
    if ((brackets || amiga) && extraDisk.test(tag) && !/^boot|^program/i.test(tag)) {
      secondary = true;
      return "";
    }
    if (amiga && (brackets || (dated && at > dated.index))) {
      if (/^(?:aga|cd32|cdtv)$/i.test(tag)) preference -= 8;
      return "";
    }
    if (amiga && /^(?:aga|ocs|ecs)$/i.test(tag)) {
      if (/aga/i.test(tag)) preference -= 8;
      return "";
    }
    if (releaseNote.test(tag) || (cpc && (cpcRelease.test(tag) || cpcSource.test(tag)))) return "";
    const values = tag.split(/\s*[,-]\s*/);
    if (values.every(value => region.test(value) || languages.test(value))) {
      if (/\bworld\b/i.test(tag)) preference += 3;
      else if (/\b(?:usa|europe|english|uk)\b/i.test(tag)) preference += 2;
      return "";
    }
    if (labels.has(label(tag)) && parens) return "";
    // "(Ocean) (1987)" and "(Anco, 1994, Amiga)" name the publisher, and later
    // tags describe that release. Leave lists of contents in the title.
    if (parens && !contents.test(tag) && !tag.includes("&")) {
      if (/^[^,]+, (?:19|20)\d{2}(?:, \w+)?$/.test(tag)) return "";
      if (cpc && !tag.includes(",") && dated && (at > dated.index ||
          /^\s*$/.test(name.slice(at + matched.length, dated.index)) ||
          /\b(?:soft|software|ltd)\b/i.test(tag))) {
        notes.push(label(tag));
        return "";
      }
    }
    if (cpc && brackets && printed.test(tag)) source ||= label(tag);
    // Square brackets hold dump, source and publisher notes in every set here.
    if (brackets && !contents.test(tag)) return "";
    return matched;
  });

  const fallback = normalizeSearch(stem) || item.name;
  // Program versions are releases too, but "Tempest 2000" is a title.
  const base = amiga ? text.replace(/\sv\d+\.\d[\w.]*(?=\s*$)/i, "") : text;
  const title = clean(base, fallback);
  const diskTitle = title + disk + (side ? " side " + side : "");
  const year = dated?.[0].slice(1, 5) ?? "";
  const key = titleKey(base.trim().replace(article, "$2 $1")) || fallback;
  // A version with a note of its own, such as "(Objects Disk)", never leads.
  if (notes.length) preference -= 128;
  if (item.set) preference += 32;
  else if (amiga && disk && !secondary) preference -= 64;
  // Even a cover on side B shouldn't make it the default boot disk.
  if (secondary) preference -= 512;
  if (side && !/^(?:1?a|1)$/.test(side)) preference -= 256;
  return { diskTitle, title, key, diskKey: key + disk + (side ? " side " + side : ""), preference,
    dated: !!dated, demoscene, listing: cpc && /\[(?:utilitaire|utlitaire|discmag|demo)\]/i.test(name),
    publisher: amiga && publisherAt >= 0 && /^\d{4}$/.test(year)
      ? { name: label(publisher[1].split(/\s*- /)[0].replace(/\bsoftware\b/i, "")), year: Number(year) } : null,
    note: notes.join(" "),
    source: source && /^\d{4}$/.test(year) ? { name: source, year } : null,
    compilation: /&/.test(text),
    mediaPart: !!disk || !!side || /[([](?:disk|disc|side)[ _]+|\b(?:disk|disc|side)[ _]+[a-z\d]$|#\d/i.test(text) };
}

const series = /demo|mag|dis[ck]|util|compil|collection|pack|vol|intro|music|meeting|games|slide|program/;

// The Hunt for Red October came out in 1987 and again, as a different game, in
// 1990. Publishers more than two years apart rarely share a game.
function separatePublishers(rows) {
  const titles = new Map();
  for (const { key, publisher } of rows) {
    if (!publisher) continue;
    if (!titles.has(key)) titles.set(key, new Map());
    const names = titles.get(key);
    if (!names.has(publisher.name)) names.set(publisher.name, []);
    names.get(publisher.name).push(publisher.year);
  }
  for (const [key, names] of titles) {
    const [[, main], ...others] = [...names].sort((a, b) => b[1].length - a[1].length || a[1][0] - b[1][0]);
    const apart = others.filter(([, years]) => years.every(year => main.every(other => Math.abs(year - other) > 2)));
    titles.set(key, new Set(apart.map(([name]) => name)));
  }
  for (const row of rows)
    if (row.publisher && titles.get(row.key).has(row.publisher.name)) move(row, row.key + "\0" + row.publisher.name);
}

function move(row, key) {
  row.diskKey = key + row.diskKey.slice(row.key.length);
  row.key = key;
}

// Some choices need the whole library. Adjust the keys once it is described.
export function settleTitles(rows) {
  separateListings(rows);
  separatePublishers(rows);
  // One title with many one-off labels is a series: "Alea Juegos (El Duende)".
  const notes = new Map();
  for (const { key, note } of rows)
    if (note) notes.set(key, (notes.get(key) ?? new Set()).add(note));
  for (const row of rows)
    if (row.note && notes.get(row.key).size > 3) move(row, row.key + "\0" + row.note);
  // A demoscene production can share its name with a game, as Batman Forever
  // does. An untagged copy with no such game around is the same production.
  const titles = new Set(rows.map(row => row.key));
  for (const row of rows)
    if (row.demoscene && titles.has(row.key + "demo")) move(row, row.key + "demo");
  const dated = new Set(rows.filter(row => !row.demoscene && row.dated).map(row => row.key));
  for (const row of rows)
    if (row.demoscene && dated.has(row.key)) move(row, row.key + "\0demo");
  // "Barbarian 1" is Barbarian when there is a "Barbarian 2" as well.
  // Numbered magazines, demos and utilities are a series from the first issue.
  const keys = new Set(rows.map(row => row.key));
  const listed = new Set(rows.filter(row => row.listing).map(row => row.key));
  for (const row of rows) {
    const first = /^(.*\p{L})1$/u.exec(row.key)?.[1];
    if (first && keys.has(first) && keys.has(first + "2") && !series.test(first) &&
        ![first, first + "1", first + "2"].some(key => listed.has(key))) move(row, first);
  }
}

// Two magazines that printed the same title in different years ran different
// listings. Those that share a year may have run the same one, so they stay
// together. Everything without a source stays with the main title.
function separateListings(rows) {
  const titles = new Map();
  for (const { key, source } of rows) {
    if (!source) continue;
    if (!titles.has(key)) titles.set(key, []);
    const groups = titles.get(key);
    const joined = groups.filter(({ names, years }) => names.has(source.name) || years.has(source.year));
    const group = { names: new Set([source.name]), years: new Set([source.year]) };
    for (const { names, years } of joined) {
      names.forEach(name => group.names.add(name));
      years.forEach(year => group.years.add(year));
    }
    titles.set(key, [...groups.filter(other => !joined.includes(other)), group]);
  }
  for (const row of rows) {
    const groups = row.source && titles.get(row.key);
    if (groups?.length > 1)
      move(row, row.key + "\0" + [...groups.find(({ names }) => names.has(row.source.name)).names].sort()[0]);
  }
}
