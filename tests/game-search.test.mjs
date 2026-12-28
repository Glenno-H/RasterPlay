import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoveryEntries, gamePage, normalizeSearch } from "../game-search.mjs";
import { groupDisks, libraryApi } from "../library.mjs";

const amiga = [
  "Star Quest (Disk 1 of 2).adf",
  "Star Quest (Disk 2 of 2).adf",
  "Star Quest (Disk 1 of 2) [a].adf",
  "Star Quest (Disk 2 of 2) [a].adf",
  "Star Quest (Disk 1 of 3).adf",
  "Star Quest (AGA).hdf",
];
const cpc = ["Star Quest (1986)(Ocean).dsk", "Star Quest (1986)(Ocean).cdt"];
const nes = [
  "Star Quest (World).nes",
  "Star Quest (Japan).nes",
  "Star Quest 2 (USA).nes",
  "Star Quest 10 (USA).nes",
  "Star Quest (The Lost City).nes",
  "Café, The (USA).nes",
];

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "replay-game-search-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const indexes = new Map();
  for (const [system, files] of Object.entries({ amiga, cpc, nes, snes: [] })) {
    const key = "REPLAY_" + system.toUpperCase();
    const names = [key + "_DIR", key + "_INDEX"];
    const previous = names.map(name => process.env[name]);
    const root = join(dir, system);
    const index = root + ".json";
    process.env[names[0]] = root;
    process.env[names[1]] = index;
    t.after(() => names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    }));
    indexes.set(system, async paths => {
      const replacement = index + ".tmp";
      await writeFile(replacement, JSON.stringify({ root, system, paths }));
      await rename(replacement, index);
    });
    await indexes.get(system)(files);
  }
  const api = libraryApi();
  const server = createServer(api);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (params = {}, endpoint = "/api/games") =>
    fetch("http://127.0.0.1:" + server.address().port + endpoint + "?" + new URLSearchParams(params));
  return {
    request,
    get: async params => {
      const response = await request(params);
      assert.equal(response.status, 200);
      return response.json();
    },
    reload: (system, files) => indexes.get(system)(files),
  };
}

test("global game search groups releases by system and preserves sequels and media distinctions", async t => {
  const { get, request, reload } = await fixture(t);
  const games = await get();
  assert.deepEqual(games.unavailable, ["snes"]);
  assert.equal(games.systems, 3);
  assert.equal(games.files, 14);
  assert.equal(games.disks, 10);
  assert.equal(games.games, 7);
  assert.equal(games.total, games.games);
  assert.equal(games.items.filter(item => item.versionCount === 2).length, 1);
  assert.ok(games.items.some(item => item.name === "Star Quest (World).nes"));
  assert.equal(games.items.find(item => item.system === "amiga").versionCount, 4);
  assert.ok(games.items.some(item => item.name === "Star Quest (The Lost City).nes"));
  assert.ok(games.items.findIndex(item => item.name === "Star Quest 2 (USA).nes") <
    games.items.findIndex(item => item.name === "Star Quest 10 (USA).nes"));
  const first = await get({ limit: 3 });
  const next = await get({ limit: 3, offset: 3 });
  assert.deepEqual([...first.items, ...next.items], games.items.slice(0, 6));

  assert.equal((await get({ system: "amiga", filter: "disks" })).total, 4);
  assert.equal((await get({ system: "amiga", filter: "all" })).total, 6);
  assert.equal((await get({ filter: "all" })).total, 14);
  assert.equal((await request({ system: "snes" })).status, 503);
  assert.equal((await request({ system: "unknown" })).status, 400);
  assert.equal((await request({ ids: "bogus" })).status, 400);
  assert.equal((await request({ limit: 101 })).status, 400);
  assert.equal((await (await request({}, "/api/amiga")).json()).total, 6);

  await reload("nes", ["Replacement.nes"]);
  assert.deepEqual((await get({ system: "nes" })).items.map(item => item.name), ["Replacement.nes"]);
  await reload("snes", ["Recovered.sfc"]);
  assert.deepEqual((await get()).unavailable, []);
});

test("ranked search handles adjacent transpositions, accents, short queries, exact IDs and version pages", async t => {
  const { get } = await fixture(t);
  const typo = await get({ q: "satr qeust", system: "nes" });
  assert.equal(typo.total, 4);
  assert.equal(typo.items[0].name, "Star Quest (World).nes");
  assert.equal((await get({ q: "str", system: "nes" })).total, 0);
  assert.equal((await get({ q: "the cafe", system: "nes" })).total, 1);
  assert.equal((await get({ q: "cdt" })).total, 0);
  const file = (await get({ q: "cdt", filter: "all" })).items[0];
  assert.equal(file.playable, false);
  const release = (await get({ q: "star quest", system: "nes" })).items[0];
  const versions = await get({ q: "ignored search", versions: release.id, limit: 1 });
  assert.equal(versions.total, 2);
  assert.equal(versions.items[0].id, release.id);
  const alternate = (await get({ versions: release.id, offset: 1 })).items[0];
  assert.match(alternate.name, /Japan/);
  const ids = [alternate.id, "a".repeat(32), file.id, release.id].join(",");
  const saved = await get({ ids, order: "recent" });
  assert.deepEqual(saved.items.map(item => item.id), [alternate.id, file.id, release.id]);
  assert.deepEqual(saved.unavailable, ["snes"]);
  assert.deepEqual((await get({ ids, q: "Japan" })).items.map(item => item.id), [alternate.id]);
});

test("the library chooses a current art-bearing playable representative without caching artwork", () => {
  const entries = new Map();
  for (const [id, suffix, playable] of [["1", "World", true], ["2", "Japan", true], ["3", "USA", false]]) {
    const name = "Star Quest (" + suffix + ").rom";
    entries.set(id, { item: { id, name, playable, format: "rom" }, search: normalizeSearch(name) });
  }
  const library = { entries, info: { files: 3, disks: 2 } };
  const browse = () => gamePage({ q: "", filter: "games", offset: 0, limit: 5 }, [["nes", library]], []);
  assert.equal(browse().items[0].id, "1");
  entries.get("3").item.art = { cover: "unsupported" };
  entries.get("2").item.art = { screen: "screen" };
  assert.equal(browse().items[0].id, "2");
  assert.equal(browse().items[0].art.screen, "screen");
  assert.equal(browse().items[0].versionCount, 2);
  delete entries.get("2").item.art;
  assert.equal(browse().items[0].id, "1");
});


test("fuzzy titles outrank compilations and common release labels form one game", () => {
  const names = [
    "Ace 2 & Batman The Movie (cracked by Team).dsk",
    "Batman (UK) (1986) [Original].dsk",
    "Batman (F) (G) (Spain Release) (128K) (CPM).dsk",
    "Batman (UK retail version) (Trainer) (alt 1).dsk",
    "Batman (Hacked) (CNGSOFT).dsk",
    "Batman (Demo).dsk",
    "Batman (Disk 2).dsk",
  ];
  const entries = new Map(names.map((name, i) => {
    const id = String(i);
    return [id, { item: { id, name, format: "dsk", playable: true }, search: normalizeSearch(name) }];
  }));
  const result = gamePage({ q: "batamn", filter: "games", offset: 0, limit: 10 },
    [["cpc", { entries, info: { files: entries.size } }]], []);
  assert.equal(result.total, 3);
  assert.equal(result.items[0].name, names[2]);
  assert.equal(result.items[0].versionCount, 5);
  assert.equal(result.items.at(-1).name, names[0]);
});

test("a plain CPC disk wins over a tagged original and prefix hits span machines before pagination", () => {
  const source = (system, names) => [system, {
    info: { files: names.length },
    entries: new Map(names.map((name, i) => {
      const id = system + i;
      const item = { id, name, format: name.split(".").at(-1), playable: true };
      if (i === 0) item.art = { cover: "hash" };
      return [id, { item, search: normalizeSearch(name) }];
    })),
  }];
  const libs = [
    source("cpc", ["Example (UK) (1986) [Original].dsk", "Example (UK) (1986).dsk",
      "Example 0.dsk", "Example 2.dsk", "Example 3.dsk"]),
    source("n64", ["Example Returns.z64"]),
  ];
  const page = offset => gamePage({ q: "example", filter: "games", offset, limit: 3 }, libs, []);
  assert.equal(page(0).items[0].name, "Example (UK) (1986).dsk");
  assert.deepEqual(page(0).items.map(item => item.system), ["cpc", "cpc", "n64"]);
  assert.deepEqual(page(3).items.map(item => item.name), ["Example 2.dsk", "Example 3.dsk"]);
});

test("side labels stack per game while disk, file and saved-ID views stay exact", async t => {
  const { get, reload } = await fixture(t);
  const sides = [
    "Signal (F) (Face A) (1987) [Original] [UTILITAIRE] (GAPS).dsk",
    "Signal (F) (Face B) (1987) [Original] [UTILITAIRE] (GAPS).dsk",
    "signal (French) (Side A).dsk",
    "signal (French) (Side B).dsk",
  ];
  await reload("cpc", [...sides, "Signal 2.dsk", "Signal (Demo).dsk",
    "Signal (Part 2).dsk", "Signal (Side Story).dsk",
    "Double [cara A] (1990).dsk", "Double (F) (Face B) (1990) [Amstar & CPC].dsk"]);
  await reload("nes", ["Signal.nes"]);
  const all = await get({ q: "signal" });
  assert.equal(all.total, 6);
  const stack = all.items.find(i => i.versionCount === 4);
  assert.equal(stack.name, sides[2]);
  const cpcPage = params => get({ system: "cpc", ...params });
  assert.equal((await cpcPage({})).items.find(i => i.id === stack.id).versionCount, 4);
  assert.equal((await cpcPage({ q: "double" })).items[0].versionCount, 2);
  const versions = await cpcPage({ versions: stack.id });
  assert.deepEqual(new Set(versions.items.map(i => i.name)), new Set(sides));
  const secondary = versions.items.find(i => i.name === sides[3]);
  assert.equal((await cpcPage({ q: "signal side b" })).items[0].id, secondary.id);
  assert.equal((await cpcPage({ ids: secondary.id })).items[0].name, secondary.name);
  assert.equal((await cpcPage({ versions: secondary.id })).total, 4);
  assert.equal((await cpcPage({ versions: stack.id, year: "1987" })).total, 2);
  const diskPage = await cpcPage({ versions: stack.id, filter: "disks" });
  assert.deepEqual(new Set(diskPage.items.map(i => i.name)), new Set([sides[0], sides[2]]));
  const files = await cpcPage({ filter: "all" });
  assert.equal(files.total, 10);
  assert.equal(files.items.filter(i => sides.includes(i.name)).length, 4);
});

test("secondary sides cannot displace the boot side just because they have artwork", () => {
  const names = ["Example (1988)(Face A) [Original].dsk", "Example [Side B].dsk"];
  const entries = new Map(names.map((name, i) => {
    const item = { id: String(i), name, format: "dsk", playable: true };
    if (i) item.art = { cover: "cover" };
    return [item.id, { item, search: normalizeSearch(name) }];
  }));
  const games = gamePage({ filter: "games", q: "", limit: 30, offset: 0 },
    [["cpc", { entries, info: { files: 2 } }]], []);
  assert.equal(games.total, 1);
  assert.equal(games.items[0].name, names[0]);
});

test("CPC stacks include explicit trailing and numbered media, preserving other titles", async t => {
  const { get, reload } = await fixture(t);
  const formats = ["- Side A", "- Side B", "__Side_A", "__Side_B", "(F) - Face 1", "(F) - Face 2", "(E) - Disk 1A",
    "(E) - Disk 1B", "(Disk 1 of 2)", "(Disk 2 of 2)", "(1 de 2) #1", "(2 de 2) #2",
    "(1 de 2)", "(2 de 2)", "(2 de 2) !", "(Side A)", "(Cara B)", "(Disk 2)"];
  const files = formats.map(label => "Signal " + label + ".dsk");
  const distinct = ["Signal 2", "Signal - Side Arms", "Signal (Disk 3 of 2)",
    "Signal (Objects Disk)", "Signal (1 de 2) & Second Game", "Signal #3"];
  await reload("cpc", [...files, ...distinct.map(name => name + ".dsk")]);
  const library = await get({ system: "cpc" });
  assert.equal(library.total, distinct.length + 1);
  const stack = library.items.find(i => i.versionCount === files.length);
  assert.ok(stack);
  const versions = await get({ system: "cpc", versions: stack.id });
  assert.deepEqual(new Set(versions.items.map(i => i.name)), new Set(files));
  assert.doesNotMatch(stack.name, /Side B|Face 2|Disk 1B|Disk 2|2 de 2/);
  const disk = versions.items.find(i => i.name.includes("Disk 2 of 2"));
  const exact = await get({ system: "cpc", versions: disk.id, filter: "disks" });
  assert.equal(exact.total, 3);
  assert.ok(exact.items.every(i => !i.set));
});

function stacks(system, names) {
  const entries = new Map(names.map((name, i) => {
    const item = { id: String(i), name, format: name.split(".").at(-1), playable: true };
    return [item.id, { path: name, item, search: normalizeSearch(name) }];
  }));
  if (system === "amiga") groupDisks(entries);
  const library = [[system, { entries, info: { files: names.length } }]];
  const page = gamePage({ q: "", filter: "games", offset: 0, limit: 100 }, library, []);
  return { entries, items: page.items, groups: page.items.map(({ id }) =>
    gamePage({ filter: "games", versions: id, offset: 0, limit: 100 }, library, []).items
      .map(item => item.name.replace(/\.[^.]+$/, "")).sort()).sort((a, b) => a[0] < b[0] ? -1 : 1) };
}
const cpcStacks = names => stacks("cpc", names.map(name => name + ".dsk")).groups;

test("a tag shared by several games is a release label, a tag on one game is its subtitle", () => {
  const groups = cpcStacks(["Alpha", "Alpha (Thedog)", "Beta (Thedog)", "Gamma (Thedog)", "Gamma",
    "Alpha (The Lost City)", "Alpha_TheDog", "Beta (Lenguaje)", "Alpha (Lenguaje)", "Gamma (Lenguaje)"]);
  assert.deepEqual(groups, [["Alpha", "Alpha (Thedog)", "Alpha_TheDog"], ["Alpha (Lenguaje)"],
    ["Alpha (The Lost City)"], ["Beta (Lenguaje)"], ["Beta (Thedog)"], ["Gamma", "Gamma (Thedog)"], ["Gamma (Lenguaje)"]]);
});

test("spelling, numerals and archive naming styles join one game but sequels stay apart", () => {
  assert.equal(cpcStacks(["Gauntlet II (UK)", "Gauntlet 2", "Gauntlet_2__(2014-02-01)__FRENCH__CNGSOFT",
    "Gauntlet #2 (Ocean) (1987)", "Gauntlet II(2)"]).length, 1);
  assert.equal(cpcStacks(["Ghosts'n Goblins", "Ghosts 'N' Goblins (UK)", "Ghosts and Goblins", "Ghosts & Goblins"]).length, 1);
  assert.equal(cpcStacks(["Pac-Man", "Pac Man (UK)", "Pacman [Original]"]).length, 1);
  assert.equal(cpcStacks(["Last V8, The", "The Last V8 (1985)_Tom&Jerry"]).length, 1);
  assert.equal(cpcStacks(["Turbo", "Turbo 2", "Turbo_4", "Turbo +"]).length, 4);
  assert.deepEqual(cpcStacks(["Barbarian", "Barbarian 1 (UK)", "Barbarian 2", "Raster Demo", "Raster Demo 1", "Raster Demo 2", "Solo", "Solo 1"]),
    [["Barbarian", "Barbarian 1 (UK)"], ["Barbarian 2"], ["Raster Demo"], ["Raster Demo 1"], ["Raster Demo 2"], ["Solo"], ["Solo 1"]]);
});

test("demos, magazine listings and named series are different programs with the same title", () => {
  assert.equal(cpcStacks(["Batman Forever (UK) (1995)", "Batman Forever (S) (1997) [DEMO]"]).length, 2);
  assert.equal(cpcStacks(["Eternal (UK) (1995) [DEMO]", "Eternal (Side A)"]).length, 1);
  assert.equal(cpcStacks(["Circle (UK) (1984) [Popular Computing Weekly]", "Circle (UK) (1990) [Amstrad Computer User]"]).length, 2);
  // Only the magazines that share a year stay together.
  assert.equal(cpcStacks(["Snake (F) (1985) [Hebdogiciel]", "Snake (UK) (1985) [Your Computer]", "Snake (S) (1991) [MegaOcio]"]).length, 2);
  assert.equal(cpcStacks(["Metro (UK) (1984) [Amstrad Action]", "Metro (English)"]).length, 1);
  assert.equal(cpcStacks(["Diablo", "Rehenes", "Duende", "Torreon"].map(name => "Alea (" + name + ") (1988)")).length, 4);
});

test("Amiga releases stack, and Play gets a full disk set before a stray disk", () => {
  const names = ["(AGA)[cr FLT](Disk 1 of 2)(Boot)", "(AGA)[cr FLT](Disk 2 of 2)(1)", "[cr PDX](Disk 1 of 2)",
    "[cr PDX](Disk 2 of 2)[a]", "[cr PDX](Disk 2 of 2)[b]", "(De)[v Lamer](Disk 1 of 2)", "[cr SKR](Disk 2 of 3)[a]", "(Save Disk)"]
    .map(tags => "Star Quest v1.2 (1993)(Example)" + tags + ".adf");
  const { entries, items, groups } = stacks("amiga", [...names, "Star Quest (demo) (1993)(Example).adf",
    "Star Quest (Example, 1993, Amiga).adf", "Star Quest + (1994)(Example).adf"]);
  assert.equal(items.length, 3);
  assert.deepEqual(groups.map(group => group.length).sort(), [1, 1, 7]);
  assert.deepEqual(entries.get("0").item.set.map(disk => disk.id), ["0", "1"]);
  // The alternate copy completes the set. The bad dump and other cracks don't.
  assert.deepEqual(entries.get("2").item.set.map(disk => disk.id), ["2", "3"]);
  assert.equal(entries.get("4").item.set, undefined);
  assert.equal(entries.get("6").item.set, undefined);
  assert.equal(items.find(item => item.versionCount === 7).id, "2");
});

test("Amiga games from different publishers years apart keep their own cards", () => {
  const { groups } = stacks("amiga", ["(1987)(Argus Press)", "(1990)(Grandslam)[cr QTX]", "(1990)(Grandslam)",
    "(1991)(Grandslam Software)(De)", "(1992)(Budget - Grandslam)"].map(tags => "Hunt, The " + tags + ".adf"));
  assert.deepEqual(groups.map(group => group.length), [1, 4]);
});

test("a stack borrows artwork from its other versions without changing what Play starts", () => {
  const entries = new Map(["Example (Side A).dsk", "Example (Side B).dsk"].map((name, i) => [String(i), {
    item: { id: String(i), name, format: "dsk", playable: true, ...(i && { art: { cover: "cover" } }) }, search: normalizeSearch(name) }]));
  const libraries = [["cpc", { entries, info: { files: 2 } }]];
  const [card] = gamePage({ q: "", filter: "games", offset: 0, limit: 5 }, libraries, []).items;
  assert.equal(card.id, "0");
  assert.deepEqual(card.art, { cover: "cover" });
  assert.equal(gamePage({ filter: "games", versions: "0", offset: 0, limit: 5 }, libraries, []).items[0].art, undefined);
  assert.equal(entries.get("0").item.art, undefined);
});

test("a chosen version leads the shelf, search and disk views until it's cleared", () => {
  const file = (id, name, extra) => [id, { item: { id, name, format: "adf", playable: true, ...extra }, search: normalizeSearch(name) }];
  const set = ["s1", "s2"].map((id, i) => ({ id, number: i + 1 }));
  const entries = new Map([
    file("a", "Castle Clash (1988)(Interplay)[cr Group One].adf", { art: { cover: "cover" } }),
    file("b", "Castle Clash (1988)(Interplay)[cr QTX].adf"),
    file("s1", "Castle Clash (1988)(Interplay)[cr Sets](Disk 1 of 2).adf", { set }),
    file("s2", "Castle Clash (1988)(Interplay)[cr Sets](Disk 2 of 2).adf", { set }),
  ]);
  const defaults = { ids: new Set(), revision: 0, enabled: true };
  const library = { entries, info: { files: 4 }, defaults };
  const page = query => gamePage({ q: "", filter: "games", offset: 0, limit: 9, ...query }, [["amiga", library]], []);
  const lead = query => page(query).items[0].id;
  const usual = [lead(), lead({ q: "castle clash" })];
  assert.equal(page().total, 1);
  assert.equal(page({ versions: "a" }).canSetDefault, true);
  assert.equal(page({ versions: "a" }).items.some(item => "default" in item), false);

  defaults.ids = new Set(["b"]);
  assert.deepEqual([lead(), lead({ q: "castle clash" }), lead({ versions: "a" })], ["b", "b", "b"]);
  // A borrowed picture still fills the card, and a search for another release still finds it.
  assert.deepEqual(page().items[0].art, { cover: "cover" });
  assert.equal(lead({ q: "castle clash group one" }), "a");
  assert.deepEqual(page({ versions: "a" }).items.map(item => item.default), [true, undefined, undefined]);
  assert.equal([...discoveryEntries("amiga", library)][0].releases[0].id, "b");

  defaults.ids = new Set(["s1"]);
  assert.equal(lead(), "s1");
  assert.ok(page({ filter: "disks" }).items.some(item => item.id === "s2"));

  defaults.ids = new Set(["missing"]);
  assert.deepEqual([lead(), lead({ q: "castle clash" })], usual);
});
