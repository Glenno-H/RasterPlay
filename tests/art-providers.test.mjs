import assert from "node:assert/strict";
import { test } from "node:test";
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
