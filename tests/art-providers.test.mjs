import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { catalogue, imageHosts, matchArtwork, prepareMatches, providers } from "../art-providers.mjs";

const image = (name, kind = "cover", hints = {}) => ({ id: kind + name, name, kind, ...hints });
const blob = (path, mode = "100644") => ({ path, type: "blob", mode });
const githubTree = (tree, truncated = false) => Response.json({ tree, truncated });

test("Libretro maps folders, includes Satellaview and skips links and nested files", async () => {
  const requested = [];
  const fetchImpl = async (url, options) => {
    requested.push(url);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    if (url.includes("Satellaview")) return githubTree([blob("Named_Titles/BS Town (Japan).png")]);
    return githubTree([
      blob("Named_Boxarts/Town (USA).png", "100755"),
      blob("Named_Snaps/Town & Country #3 (USA).png"),
      blob("Named_Logos/Town (USA).png"),
      blob("Named_Boxarts/shortcut.png", "120000"),
      blob("Named_Boxarts/nested/another.png"),
      blob("to-ignore/foo.png"),
    ]);
  };
  const records = await catalogue("libretro", "snes", { fetchImpl });
  assert.equal(requested.length, 2);
  assert.ok(requested.every(url => url.startsWith("https://api.github.com/repos/libretro-thumbnails/")));
  assert.deepEqual(records.map(({ kind }) => kind), ["cover", "screen", "logo", "title"]);
  assert.equal(records[1].url.split("/").at(-1), "Town%20%26%20Country%20%233%20(USA).png");
  assert.equal(new Set(records.map(({ id }) => id)).size, records.length);
  assert.ok(records.every(({ id, url }) => /^[a-f\d]{64}$/.test(id) && imageHosts.includes(new URL(url).hostname)));
  assert.equal(matchArtwork(records, ["BS Town (Japan).bs"]).title, records[3]);
  assert.deepEqual(matchArtwork(records, ["Town (USA).bs"]), {});
});

test("Libretro uses a public arcade DAT to match short ZIP names", async () => {
  const fetchImpl = async url => url.endsWith(".dat")
    ? new Response('game (\n\tname "Town (Midway)"\n\trom ( name town.zip size 123 )\n)\n')
    : githubTree([blob("Named_Snaps/Town (Midway).png"), blob("Named_Snaps/Town (older).png")]);
  const entries = await catalogue("libretro", "mame", { fetchImpl });
  assert.equal(matchArtwork(entries, ["town.zip"]).screen?.name, "Town (Midway)");
});

test("progetto-SNAPS limits downloaded artwork to arcade sets for the selected core", async () => {
  const snap = "a".repeat(40);
  const titles = "f".repeat(40);
  const fetchImpl = async url => {
    if (url.endsWith(".dat")) return new Response('game (\n\tname "Town"\n\trom ( name town.zip size 123 )\n)\n');
    if (url.endsWith("HEAD")) return githubTree([
      { path: "snap", type: "tree", sha: snap },
      { path: "titles", type: "tree", sha: titles },
    ]);
    return githubTree([blob("town.png"), blob("software/town.png"), blob("unknown.png")]);
  };
  const entries = await catalogue("progetto-snaps", "arcade", { fetchImpl });
  assert.deepEqual(entries.map(({ kind }) => kind), ["screen", "title"]);
  assert.equal(matchArtwork(entries, ["town.zip"]).screen?.url,
    "https://raw.githubusercontent.com/AntoPISA/MAME_SnapTitles/HEAD/snap/town.png");
});

test("Slot Art uses public CRC metadata for logos and discards arbitrary URLs", async () => {
  const fetchImpl = async url => url.endsWith(".dat")
    ? new Response([
      'game (\n\trom ( name "Town (USA).unh" size 1500 crc 1234ABCD )\n)',
      'game (\n\trom ( name "Town (Europe).nes" size 1516 crc 12345678 )\n)',
    ].join("\n"))
    : Response.json({
      "1234ABCD": { wheel: "NES/wheel/1234ABCD.png" },
      "12345678": { wheel: "https://invalid.test/file.png" },
    });
  const entries = await catalogue("slot-art", "nes", { fetchImpl });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, "logo");
  assert.equal(entries[0].name, "Town (USA)");
  assert.equal(matchArtwork(entries, ["Town (USA).nes"]).logo, entries[0]);
  assert.deepEqual(matchArtwork(entries, ["Town (Europe).nes"]), {});
});

test("catalogues reject unsupported systems, rate limits, truncation and oversized responses", async () => {
  assert.ok(!providers[0].systems.includes("c128"));
  await assert.rejects(catalogue("libretro", "__proto__"), /does not support/);
  await assert.rejects(catalogue("libretro", "gb", {
    fetchImpl: async () => new Response("limit", { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
  }), /rate limit/);
  await assert.rejects(catalogue("libretro", "gb", {
    fetchImpl: async () => githubTree([blob("Named_Boxarts/Town.png")], true),
  }), /incomplete/);
  await assert.rejects(catalogue("libretro", "gb", {
    fetchImpl: async () => new Response("large", { headers: { "content-length": "22000000" } }),
  }), /size limit/);
});

test("matching prefers the named region and retains edition boundaries", () => {
  const american = image("Town (USA)");
  const european = image("Town (Europe)");
  const worldwide = image("Town (World)");
  const demo = image("Town (USA) (Demo)");
  const sequel = image("Town 2 (USA)");
  const match = prepareMatches([american, european, worldwide, demo, sequel]);
  assert.equal(match(["Town (USA) (Rev A).nes"]).cover, american);
  assert.equal(match(["Town (Europe).nes"]).cover, european);
  assert.equal(match(["Town.nes"]).cover, worldwide);
  assert.equal(match(["Town (Japan).nes"]).cover, worldwide);
  assert.equal(match(["Town (USA) (Demo).nes"]).cover, demo);
  assert.deepEqual(match(["Town (USA) (Prototype).nes"]), {});
  assert.deepEqual(match(["Town 3 (USA).nes"]), {});
  assert.deepEqual(match(["Town (Germany) (Demo).nes"]), {});
});

test("matching handles TOSEC tags and discs, refuses equally plausible matches", () => {
  const art = image("Town, The", "cover");
  const discArt = image("The Town (USA) (Disc 1)", "screen");
  const discArt2 = image("The Town (USA) (Disc 2)", "screen");
  assert.equal(matchArtwork([art], ["/Games/Town, The (1989)(Foo)(Disk 1 of 2).dsk.gz"]).cover, art);
  assert.equal(matchArtwork([discArt, discArt2], ["The Town (USA) (Disc 1).chd", "The Town (USA) (Disc 2).chd"]).screen, discArt);
  assert.deepEqual(matchArtwork([image("Town (USA) (Rev A)"), image("Town (USA) (Rev B)")], ["Town (USA).nes"]), {});
});

function launchboxZip(xml, name = "Metadata.xml") {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, Buffer.from(name), deflateRawSync(Buffer.from(xml)), Buffer.from("PK next file")]);
}
const game = (id, name, platform, year) => `<Game><Name>${name}</Name><ReleaseYear>${year}</ReleaseYear>` +
  `<DatabaseID>${id}</DatabaseID><Platform>${platform}</Platform></Game>`;
const picture = (id, type, file, region = "") => `<GameImage><DatabaseID>${id}</DatabaseID><FileName>${file}</FileName>` +
  `<Type>${type}</Type>${region && `<Region>${region}</Region>`}</GameImage>`;

test("LaunchBox streams one archive for every system and matches dumps by game title", async () => {
  const xml = "<LaunchBox>\n" + game(1, "Zoé &amp; Friends: The Movie", "Commodore Amiga", 1991) +
    game(2, "Town II", "Amstrad CPC", 1987) + game(3, "Ignored", "Windows", 2020) +
    picture(1, "Fanart - Box - Front", "fan.jpg") + picture(1, "Box - Front", "us.jpg", "North America") +
    picture(1, "Box - Front", "eu.jpg", "Europe") + picture(1, "Clear Logo", "../logo.png") +
    picture(2, "Screenshot - Gameplay", "town.png") + picture(3, "Box - Front", "no.jpg") +
    "<GameAlternateName><AlternateName>Village 2</AlternateName><DatabaseID>2</DatabaseID></GameAlternateName></LaunchBox>";
  const bytes = launchboxZip(xml), shared = new Map(), requested = [];
  const fetchImpl = async (url, options) => {
    requested.push(url);
    assert.equal(options.redirect, "error");
    // Split awkwardly to prove that records may straddle any boundary.
    return new Response(new ReadableStream({ start(stream) {
      for (let i = 0; i < bytes.length; i += 7) stream.enqueue(bytes.subarray(i, i + 7));
      stream.close();
    } }));
  };
  const amiga = await catalogue("launchbox", "amiga", { fetchImpl, systems: ["cpc", "amiga", "doom"],
    share: (system, items) => shared.set(system, items) });
  assert.deepEqual(requested, ["https://gamesdb.launchbox-app.com/Metadata.zip"]);
  assert.deepEqual([...shared.keys()], ["cpc"]);
  assert.deepEqual(amiga.map(item => item.url.split("/").at(-1)), ["us.jpg", "eu.jpg", "fan.jpg"]);
  assert.ok(amiga.every(item => imageHosts.includes(new URL(item.url).host)));
  const cover = name => matchArtwork(amiga, [name]).cover?.url.split("/").at(-1);
  assert.equal(cover("Zoe & Friends - The Movie (1991)(Example)(Europe)[cr ABC][t +2](Disk 1 of 2).adf"), "eu.jpg");
  assert.equal(cover("Zoe & Friends - The Movie (USA)[a].adf"), "us.jpg");
  assert.equal(cover("Zoe & Friends - The Movie (1999)(Remake).adf"), undefined);
  assert.equal(cover("Zoe & Friends (1991)(Example).adf"), undefined);
  const cpc = prepareMatches(shared.get("cpc"));
  assert.equal(cpc(["Town 2 (UK) (1987) [Original].dsk"], "town2").screen.name, "Town II");
  assert.equal(cpc(["Village 2 (Thedog).dsk"], "village2").screen.name, "Town II");
  assert.deepEqual(cpc(["Town 2 (UK) [DEMO].dsk"], "town2\0demo"), {});

  for (const [bad, message] of [[launchboxZip(xml, "Other.xml"), /format has changed/],
    [launchboxZip(xml.replace("</LaunchBox>", "")), /incomplete/], [bytes.subarray(0, 200), /./]])
    await assert.rejects(catalogue("launchbox", "amiga", { fetchImpl: async () => new Response(bad) }), message);
});

test("Internet Archive lists CPC screenshots and drops unsafe identifiers", async () => {
  const docs = [{ identifier: "Town_1987_Example", title: "Town (1987)(Example)(fr)[cr ABC]" },
    { identifier: "../secret", title: "Town" }, { identifier: "list", title: ["Town"] }];
  const entries = await catalogue("archive", "cpc", { fetchImpl: async () => Response.json({ response: { docs } }) });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].url, "https://archive.org/services/img/Town_1987_Example");
  assert.equal(matchArtwork(entries, ["Town (E) (Side A).dsk"]).screen, entries[0]);
  await assert.rejects(catalogue("archive", "amiga"), /does not support/);
});

test("Satellaview dumps match broadcasts with the same number, and near ties are refused", () => {
  const broadcast = name => ({ ...image(name + " (Japan)", "screen"), satellaview: true });
  const press = [6, 7].map(month => broadcast(`GoodsPress - ${month} Gatsugou`));
  const tablets = [2, 3].map(week => broadcast(`BS Zelda no Densetsu - Inishie no Sekiban - Dai-${week}-wa`));
  const league = broadcast("BS F-Zero Grand Prix - Dai-4-shuu - Ace League");
  const belts = ["Gyuunyuu", "Ukulele"].map(name => broadcast(`Dandan Belt Conveyor - ${name} no Maki`));
  const retail = image("GoodsPress - 8 Gatsugou (Japan)", "screen");
  const match = prepareMatches([...press, ...tablets, league, ...belts, retail]);
  assert.equal(match(["BS Goods Press 7gatsu Gou (J).zip"]).screen, press[1]);
  assert.equal(match(["BS Zelda no Densetsu Kodai no Sekiban Dai 3 Hanashi (J) [b1+C].zip"]).screen, tablets[1]);
  assert.equal(match(["BS F-ZERO Grand Prix Ace League (J) [f1].zip"]).screen, league);
  assert.deepEqual(match(["BS Dan Dan Belt Conveyor Milk no Maki (J).zip"]), {});
  assert.deepEqual(match(["BS Goods Press 8gatsu Gou (J).zip"]), {});
  assert.deepEqual(match(["Goods Press 7gatsu Gou (J).zip"]), {});
});
