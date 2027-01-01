// Synthetic fixtures only: these tests never use or claim to test real
// Commodore firmware. A test-only digest hook lets the browser and Node
// exercise the same validation and profile paths without ROM dumps.
import test from "node:test";
import assert from "node:assert/strict";
import {
  KICKSTARTS,
  findKickstarts,
  kickstartSearchError,
  legacyA500,
  identifyKickstart,
  validateKickstart,
  validateLegacyA500,
} from "../app/kickstart.mjs";

const magic = "RasterPlay synthetic Kickstart fixture v1; not firmware";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const marker = encoder.encode(magic);

function synthetic(rom, { id = rom.id, size = rom.size } = {}) {
  const bytes = new Uint8Array(size);
  bytes.fill(0x5a);
  bytes.set(marker);
  bytes.set(encoder.encode(id), 128);
  assert.ok(128 + id.length < size);
  return bytes;
}

function syntheticDigest(bytes) {
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (decoder.decode(value.slice(0, marker.length)) !== magic)
    return new Uint8Array(20);
  const id = decoder.decode(value.slice(128, 168));
  if (!/^[0-9a-f]{40}$/.test(id)) throw Error("Invalid fixture identity");
  return Uint8Array.from(id.match(/../g), (pair) => parseInt(pair, 16));
}

const originalDigest = globalThis.__rasterplayTestKickstartDigest;
globalThis.__rasterplayTestKickstartDigest = syntheticDigest;
test.after(() => {
  if (originalDigest)
    globalThis.__rasterplayTestKickstartDigest = originalDigest;
  else delete globalThis.__rasterplayTestKickstartDigest;
});

test("recognises all nine allowlisted dumps by synthetic content, independent of filename", async () => {
  assert.equal(KICKSTARTS.length, 9);
  for (const rom of KICKSTARTS) {
    const identified = await identifyKickstart(synthetic(rom));
    assert.deepEqual(identified, { ...rom });
    const validated = await validateKickstart(synthetic(rom));
    assert.equal(validated.id, rom.id);
    assert.equal(validated.filename, rom.filename);
  }
});

test("rejects unknown, wrongly sized and non-fixture bytes", async () => {
  const rom = KICKSTARTS[0];
  const unknown = synthetic(rom, { id: "0".repeat(40) });
  assert.equal(await identifyKickstart(unknown), null);
  await assert.rejects(validateKickstart(unknown), /not a recognised/);
  const wrongSize = synthetic(rom, { size: 131072 });
  assert.equal(await identifyKickstart(wrongSize), null);
  await assert.rejects(validateKickstart(wrongSize), /256 KiB or 512 KiB/);
  assert.equal(await identifyKickstart(new Uint8Array(rom.size)), null);
  await assert.rejects(validateLegacyA500(synthetic(rom)), /1\.3 revision 34\.005/);
});

test("validates the one-off A500 Kickstart 1.3 picker by content", async () => {
  const bytes = synthetic(legacyA500);
  assert.equal((await validateLegacyA500(bytes)).id, legacyA500.id);
  assert.equal((await validateLegacyA500(bytes)).puaeModel, "A500");
});

const id = "d".repeat(32);
const prefsData = new Map();
globalThis.localStorage = {
  getItem: (key) => prefsData.get(key) ?? null,
  setItem: (key, value) => prefsData.set(key, value),
  removeItem: (key) => prefsData.delete(key),
  key: (index) => [...prefsData.keys()][index] ?? null,
  get length() {
    return prefsData.size;
  },
};
const preferences = await import(
  "../app/preferences.mjs?kickstart-tests"
);
const {
  validated,
  getPreferences,
  savePreferences,
  amigaFirmwareChoice,
  automaticKickstarts,
  neededKickstart,
  rememberKickstart,
  amigaProfile,
  amigaGameName,
} = preferences;
test.after(() => delete globalThis.localStorage);

const kickstart = (filename) =>
  KICKSTARTS.find((rom) => rom.filename === filename);

test("validates global and per-game firmware and curated option scopes", () => {
  const a1200 = kickstart("kick40068.A1200");
  const prefs = validated({
    amigaKickstart: a1200.id,
    amigaVideo: "NTSC",
    amigaCpuModel: "68030",
    amigaCpuCompatibility: "exact",
    amigaImmediateBlits: "immediate",
    amigaCollision: "full",
    overrides: {
      [id]: {
        name: "Game",
        model: "A1200",
        chip: "4",
        speed: "100",
        format: "adf",
        kickstart: legacyA500.id,
        amigaVideo: "PAL",
        amigaCpuCompatibility: "normal",
      },
    },
  });
  assert.equal(prefs.amigaKickstart, a1200.id);
  assert.equal(prefs.amigaVideo, "NTSC");
  assert.equal(prefs.overrides[id].kickstart, legacyA500.id);
  assert.equal(prefs.overrides[id].amigaVideo, "PAL");
  assert.equal(prefs.overrides[id].format, "adf");
  assert.equal(prefs.overrides[id].amigaCpuModel, undefined);
  const bad = validated({
    amigaKickstart: "unknown",
    amigaCpuCompatibility: "auto",
    overrides: {
      [id]: {
        name: "Bad",
        model: "A500",
        chip: "1",
        speed: "400",
        kickstart: "unknown",
        amigaCollision: "invalid",
      },
    },
  });
  assert.equal(bad.amigaKickstart, "auto");
  assert.equal(bad.amigaCpuCompatibility, "memory");
  assert.equal(bad.overrides[id].kickstart, undefined);
  assert.equal(bad.overrides[id].amigaCollision, undefined);
});

test("library firmware follows its model and rejects explicit mismatches", () => {
  const a1200 = kickstart("kick40068.A1200");
  const a4000 = kickstart("kick40068.A4000");
  const a500 = kickstart("kick34005.A500");
  const item = { id, name: "Plain Game", format: "adf" };
  assert.ok(savePreferences({ amigaKickstart: a1200.id }));
  assert.equal(amigaFirmwareChoice(item), a1200.id);
  const automatic = amigaProfile({
    item,
    rom: new Uint8Array(8),
    kickstart: a1200,
    firmwareSource: "library",
  });
  assert.equal(automatic.model, "A1200");
  assert.equal(automatic.puaeModel, "A1200");
  assert.equal(automatic.firmwareError, "");
  const mismatch = amigaProfile({
    item: { ...item, name: "Custom" },
    rom: new Uint8Array(8),
    kickstart: a1200,
    firmwareSource: "library",
  });
  assert.ok(savePreferences({ overrides: {
    [id]: { name: item.name, model: "A500", chip: "auto", speed: "400" },
  } }));
  const explicit = amigaProfile({
    item,
    rom: new Uint8Array(8),
    kickstart: a1200,
    firmwareSource: "library",
  });
  assert.match(explicit.firmwareError, /for Amiga 1200/);
  assert.equal(mismatch.firmwareError, "");
  assert.ok(savePreferences({
    amigaKickstart: a4000.id,
    overrides: {},
  }));
  const a4000Profile = amigaProfile({
    item,
    rom: new Uint8Array(8),
    kickstart: a4000,
    firmwareSource: "library",
  });
  assert.equal(a4000Profile.model, "A4000");
  assert.equal(a4000Profile.puaeModel, "A4030");
  const aga = amigaProfile({
    item: { ...item, name: "AGA Game" },
    rom: new Uint8Array(8),
    kickstart: a500,
    firmwareSource: "library",
  });
  assert.match(aga.firmwareError, /AGA game needs an Amiga 1200 or 4000/);
});

test("legacy one-off A500 1.3 still overrides a per-game model", () => {
  assert.ok(savePreferences({
    overrides: {
      [id]: { name: "Custom", model: "A1200", chip: "1", speed: "100" },
    },
  }));
  const item = { id, name: "Custom", format: "adf" };
  const profile = amigaProfile({ item, rom: new Uint8Array(8) });
  assert.equal(profile.model, "A500");
  assert.equal(profile.firmwareSource, "one-off");
  assert.equal(profile.firmwareError, "");
});

test("gameName preserves AROS and legacy -13 names and isolates firmware/options", () => {
  assert.ok(savePreferences({ overrides: {}, amigaKickstart: "aros" }));
  const item = { id, name: "Plain Game", format: "adf" };
  const aros = amigaProfile({ item });
  assert.equal(amigaGameName(item, aros), id);
  const oneOff = amigaProfile({ item, rom: new Uint8Array(8) });
  assert.equal(amigaGameName(item, oneOff), id + "-13");

  const a500 = kickstart("kick34005.A500");
  const libraryA500 = amigaProfile({
    item,
    rom: new Uint8Array(8),
    kickstart: a500,
    firmwareSource: "library",
  });
  assert.equal(amigaGameName(item, libraryA500), id + "-13");

  const a1200 = kickstart("kick40068.A1200");
  const libraryA1200 = amigaProfile({
    item,
    rom: new Uint8Array(8),
    kickstart: a1200,
    firmwareSource: "library",
  });
  assert.match(amigaGameName(item, libraryA1200), /-fw-kick40068_A1200$/);

  const plain = amigaProfile({ item });
  const changed = {
    ...plain,
    video: "NTSC",
    cpuModel: "68030",
    cpuCompatibility: "exact",
    immediateBlits: "immediate",
    collision: "full",
  };
  assert.match(amigaGameName(item, changed), /-opts-NTSC\.68030\.exact\.immediate\.full$/);
  assert.equal(
    amigaGameName(item, { ...aros, playerId: "a".repeat(32) }),
    id + "-" + "a".repeat(32),
  );
});

test("cross-player reference updates retain unrelated preferences", async () => {
  const { updateKickstartReferences } = await import(
    "../app/kickstart.mjs?reference-tests"
  );
  const oldId = legacyA500.id;
  const newId = kickstart("kick40068.A1200").id;
  const player = "b".repeat(32);
  prefsData.clear();
  prefsData.set("replay.preferences.v1", JSON.stringify({
    amigaKickstart: oldId,
    view: "list",
    overrides: {
      [id]: { name: "One", kickstart: oldId },
      ["e".repeat(32)]: { name: "Two", kickstart: newId },
    },
  }));
  prefsData.set("rasterplay.players.v1", JSON.stringify({
    active: player,
    list: [{ id: player, name: "Sam" }],
  }));
  prefsData.set("rasterplay." + player + ".preferences.v1", JSON.stringify({
    amigaKickstart: oldId,
    view: "shelf",
  }));
  assert.equal(await updateKickstartReferences(oldId, newId), true);
  const first = JSON.parse(prefsData.get("replay.preferences.v1"));
  const second = JSON.parse(
    prefsData.get("rasterplay." + player + ".preferences.v1"),
  );
  assert.equal(first.amigaKickstart, newId);
  assert.equal(first.overrides[id].kickstart, newId);
  assert.equal(first.overrides["e".repeat(32)].kickstart, newId);
  assert.equal(first.view, "list");
  assert.equal(second.amigaKickstart, newId);
  assert.equal(second.view, "shelf");
  assert.equal(await updateKickstartReferences(oldId, "aros"), true);
  assert.equal(JSON.parse(prefsData.get("replay.preferences.v1")).amigaKickstart, newId);
});
// Stored entries are enough here; deflate is covered by the ZIP reader tests.
function storedZip(entries) {
  const parts = [], directory = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const title = encoder.encode(name);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(title.length, 26);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(title.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, title, data);
    directory.push(central, title);
    offset += 30 + title.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}
const key = Uint8Array.from({ length: 2069 }, (_, i) => (i * 7 + 13) & 255);
const amigaForever = (rom) =>
  Buffer.concat([encoder.encode("AMIROMTYPE1"), synthetic(rom).map((byte, i) => byte ^ key[i % key.length])]);
const ids = (search) => search.found.map(({ rom }) => rom.id);

test("a folder adds plain, zipped and Amiga Forever ROMs once each and skips the rest", async () => {
  const [a, b, c, d] = KICKSTARTS;
  const large = new File([], "games/huge.adf");
  Object.defineProperty(large, "size", { value: 901120 });
  large.arrayBuffer = () => assert.fail("Read a file that cannot be a ROM");
  const progress = [];
  const search = await findKickstarts([
    large,
    new File([synthetic(a)], "kick.rom"),
    new File([synthetic(a)], "copy of kick.bin"),
    new File([storedZip([["docs/readme.txt", encoder.encode("hi")], ["b.rom", synthetic(b)], ["c.rom", synthetic(c)]])], "roms.zip"),
    // The key can come after the ROM it opens.
    new File([amigaForever(d)], "amiga-os.rom"),
    new File([key], "rom.key"),
    new File([synthetic(a, { id: "0".repeat(40) })], "patched.rom"),
    new File([encoder.encode("not a zip")], "broken.zip"),
  ], (...step) => progress.push(step));
  assert.deepEqual(ids(search), [a, b, c, d].map((rom) => rom.id));
  assert.deepEqual(search.found[3].bytes, synthetic(d));
  assert.deepEqual(search.unknown, ["patched.rom"]);
  assert.deepEqual(search.unreadable, ["broken.zip"]);
  assert.deepEqual(search.needKey, []);
  assert.deepEqual(progress.at(-1), [7, 8]);
});

test("a ZIP can hold an Amiga Forever ROM with its key", async () => {
  const zip = storedZip([["rom/amiga-os-130.rom", amigaForever(legacyA500)], ["rom/rom.key", key]]);
  assert.deepEqual(ids(await findKickstarts([new File([zip], "af.zip")])), [legacyA500.id]);
});

test("a search that finds nothing says what to do", async () => {
  const say = async (...files) => kickstartSearchError(await findKickstarts(files));
  const locked = new File([amigaForever(legacyA500)], "amiga-os-130.rom");
  assert.match(await say(locked), /rom\.key file at the same time/);
  assert.match(await say(locked, new File([key.map((byte) => byte ^ 1)], "rom.key")), /not a recognised/);
  assert.match(await say(new File([synthetic(legacyA500, { id: "0".repeat(40) })], "a.rom")), /not a recognised/);
  assert.match(await say(new File([encoder.encode("no")], "a.zip")), /could not be read/);
  assert.match(await say(new File([encoder.encode("no")], "a.txt")), /No Kickstart ROM found/);
});

test("automatic firmware suits the game and never causes a firmware error", () => {
  const names = (item, prefs = {}) => automaticKickstarts({ id, format: "adf", ...item }, validated(prefs))
    .map((rom) => KICKSTARTS.find((known) => known.id === rom).filename);
  assert.deepEqual(names({ name: "Battle Game (1988)(Someone)" }).slice(0, 3),
    ["kick34005.A500", "kick33180.A500", "kick37175.A500"]);
  assert.equal(names({ name: "Battle Game" }).length, KICKSTARTS.length);
  assert.deepEqual(names({ name: "Big Game (AGA)" }),
    ["kick40068.A1200", "kick39106.A1200", "kick40068.A4000", "kick39106.A4000"]);
  assert.equal(names({ name: "Hard Disk", format: "hdf" })[0], "kick40068.A1200");
  assert.ok(!names({ name: "Hard Disk", format: "hdf" }).includes("kick34005.A500"));
  const override = (model) => ({ overrides: { [id]: { name: "x", model, chip: "auto", speed: "400" } } });
  assert.deepEqual(names({ name: "Game" }, override("A600")), ["kick40063.A600", "kick37350.A600"]);
  // An AGA game on an A500 has no suitable firmware, so nothing is offered.
  assert.deepEqual(names({ name: "Game AGA" }, override("A500")), []);
  for (const model of ["auto", "A500", "A500PLUS", "A600", "A1200", "A4000"])
    for (const item of [{ name: "Game" }, { name: "Game AGA" }, { name: "Disk", format: "hdf" }])
      for (const prefs of [{ amigaModel: model }, override(model)]) {
        const game = { id, format: "adf", ...item }, preferences = validated(prefs);
        for (const rom of automaticKickstarts(game, preferences))
          assert.equal(amigaProfile({ item: game, rom: new Uint8Array(8), firmwareSource: "library",
            kickstart: KICKSTARTS.find((known) => known.id === rom), preferences }).firmwareError, "");
      }
});

test("a game that needs another Kickstart gets it, unless the player chose one", () => {
  const rom = (filename) => KICKSTARTS.find((known) => known.filename === filename).id;
  const game = (name, format = "adf") => ({ id, name, format });
  assert.equal(neededKickstart(game("Super Trail (1995)(H. Hoffmann)(De).adf")), "3.1");
  assert.equal(neededKickstart(game("games/super trail (1995)(H. Hoffmann)(De).ADF")), "3.1");
  // Another copy may well work, so only the tested one counts.
  assert.equal(neededKickstart(game("Super Trail (1995)(H. Hoffmann)(De)[a].adf")), "");
  assert.equal(neededKickstart(game("Starways (1988)(Diamond).adf")), "1.2");
  assert.equal(neededKickstart(game("Krusty's Super Fun House (1992)(Virgin)[cr PDX].adf")), "3.1");
  assert.equal(neededKickstart(game("Street Game (1988)[KS1.2].adf")), "1.2");
  assert.equal(neededKickstart(game("Car Game (1989)[cr X][KS 1.2].adf")), "1.2");
  assert.equal(neededKickstart(game("Pink (1994)[KS2.0 or CLI - 'x' on KS1.3].adf")), "2.0");
  assert.equal(neededKickstart(game("Tricks (1994)[TKS1.2].adf")), "");
  assert.equal(neededKickstart({}), "");

  const order = (name, prefs) => automaticKickstarts(game(name), validated(prefs))
    .map((known) => KICKSTARTS.find((one) => one.id === known).filename);
  assert.deepEqual(order("A [KS1.2]").slice(0, 2), ["kick33180.A500", "kick34005.A500"]);
  assert.deepEqual(order("A [KS2.0]").slice(0, 2), ["kick37175.A500", "kick37350.A600"]);
  assert.deepEqual(order("A [KS3.1]").slice(0, 3), ["kick40068.A1200", "kick40068.A4000", "kick40063.A600"]);
  // With no 3.0 at hand, 3.1 is closer than 1.3.
  assert.ok(order("A [KS3.0]").indexOf("kick40068.A1200") < order("A [KS3.0]").indexOf("kick34005.A500"));
  assert.equal(order("A [KS1.2]", { amigaKickstart: rom("kick37175.A500") })[1], "kick37175.A500");
  assert.equal(order("A [KS1.2]").length, KICKSTARTS.length);
  assert.deepEqual(order("A [KS1.2]", { amigaModel: "A600" }), ["kick40063.A600", "kick37350.A600"]);

  const choice = (name, prefs) => amigaFirmwareChoice(game(name), validated(prefs));
  const old = rom("kick34005.A500"), late = rom("kick40068.A1200");
  assert.equal(choice("A", { amigaKickstart: old }), old);
  assert.equal(choice("A [KS1.3]", { amigaKickstart: old }), old);
  assert.equal(choice("A [KS1.2]", { amigaKickstart: old }), "auto");
  assert.equal(choice("A [KS1.2]", { amigaKickstart: "aros" }), "aros");
  const own = (more) => ({ [id]: { name: "A", model: "auto", chip: "auto", speed: "400", ...more } });
  assert.equal(choice("A [KS1.2]", { overrides: own({ kickstart: late }) }), late);
  // A machine chosen for one game no longer clashes with the default ROM.
  assert.equal(choice("A", { amigaKickstart: old, overrides: own({ model: "A1200" }) }), "auto");
  assert.equal(choice("A", { amigaKickstart: old, overrides: own({ model: "A500" }) }), old);
});

test("remembers a Kickstart for one game without touching its other settings", async () => {
  const late = KICKSTARTS.find((known) => known.filename === "kick40068.A1200").id;
  const item = { id, name: "Game (1990).adf", format: "adf" };
  prefsData.clear();
  assert.ok(savePreferences({ chip: "2", speed: "800" }));
  assert.ok(await rememberKickstart(item, late));
  assert.deepEqual(getPreferences().overrides[id],
    { name: item.name, model: "auto", chip: "2", speed: "800", format: "adf", kickstart: late });
  assert.ok(await rememberKickstart(item, "auto"));
  assert.deepEqual(getPreferences().overrides, {});
  assert.ok(savePreferences({ overrides: { [id]: { name: "Mine", model: "A500", chip: "4", speed: "100", amigaVideo: "NTSC" } } }));
  assert.ok(await rememberKickstart(item, late));
  assert.ok(await rememberKickstart(item, "auto"));
  assert.deepEqual(getPreferences().overrides[id],
    { name: "Mine", model: "auto", chip: "4", speed: "100", amigaVideo: "NTSC" });
  // This release needs 2 MB, with or without a chosen Kickstart.
  const manager = { id, name: "1st Division Manager (1992)(Codemasters)[cr Nemesis].adf", format: "adf" };
  prefsData.clear();
  assert.ok(await rememberKickstart(manager, late));
  assert.equal(amigaProfile({ item: manager }).chip, "4");
  prefsData.clear();
});

test("an unchosen AROS default becomes automatic, a chosen one stays", () => {
  const item = { id, name: "Game", format: "adf" };
  prefsData.clear();
  prefsData.set("replay.preferences.v1", JSON.stringify({ amigaKickstart: "aros", view: "list" }));
  assert.equal(getPreferences().amigaKickstart, "auto");
  assert.ok(savePreferences({ view: "shelf" }));
  assert.equal(getPreferences().amigaKickstart, "auto");
  assert.ok(savePreferences({ amigaKickstart: "aros" }));
  assert.ok(savePreferences({ view: "list" }));
  assert.equal(getPreferences().amigaKickstart, "aros");
  // A 1.3 default steps aside for AGA games, but a per-game choice does not.
  assert.ok(savePreferences({ amigaKickstart: legacyA500.id }));
  assert.equal(amigaFirmwareChoice(item), legacyA500.id);
  assert.equal(amigaFirmwareChoice({ ...item, name: "Game AGA" }), "auto");
  assert.ok(savePreferences({ overrides: { [id]: { name: "Game AGA", model: "auto", chip: "auto", speed: "400", kickstart: legacyA500.id } } }));
  assert.equal(amigaFirmwareChoice({ ...item, name: "Game AGA" }), legacyA500.id);
});

test("the shared server library accepts only known ROMs from its own pages", async (t) => {
  const { createServer } = await import("node:http");
  const { mkdtemp, readdir, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { libraryApi } = await import("../library.mjs");
  const base = await mkdtemp(join(tmpdir(), "rasterplay-kickstarts-"));
  const directory = join(base, "kickstarts");
  const start = async (options) => {
    const server = createServer(libraryApi({ libraryState: join(base, "state"), ...options }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    return "http://127.0.0.1:" + server.address().port;
  };
  t.after(() => rm(base, { recursive: true, force: true }));
  const off = await start({ kickstartDirectory: "" });
  assert.deepEqual(await (await fetch(off + "/api/kickstarts")).json(), { enabled: false, roms: [] });

  const url = await start({ kickstartDirectory: directory });
  const post = (path, body, headers = {}) => fetch(url + "/api/kickstarts/" + path, {
    method: "POST", body, headers: { Origin: url, "Content-Type": "application/octet-stream", ...headers },
  });
  const rom = synthetic(legacyA500);
  assert.equal((await post("add", rom, { Origin: "http://other.example" })).status, 403);
  assert.equal((await post("add", rom, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await post("add", synthetic(legacyA500, { id: "0".repeat(40) }))).status, 422);
  assert.equal((await post("add", new Uint8Array(524289))).status, 413);
  assert.deepEqual(await readdir(directory), []);
  assert.equal((await post("add", rom)).status, 200);
  assert.equal((await post("add", rom)).status, 200);
  await writeFile(join(directory, "notes.txt"), "ignored");
  const list = await (await fetch(url + "/api/kickstarts")).json();
  assert.equal(list.enabled, true);
  assert.deepEqual(list.roms.map(({ id }) => id), [legacyA500.id]);
  const read = await fetch(url + "/api/kickstarts/" + legacyA500.id);
  assert.deepEqual(new Uint8Array(await read.arrayBuffer()), rom);
  assert.equal((await fetch(url + "/api/kickstarts/" + legacyA500.id, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  for (const path of ["../notes.txt", "%2e%2e%2fnotes.txt", "f".repeat(40)])
    assert.equal((await fetch(url + "/api/kickstarts/" + path)).status, 404);
  assert.equal((await post("remove/" + "f".repeat(40))).status, 404);
  assert.equal((await post("remove/" + legacyA500.id)).status, 200);
  assert.deepEqual(await readdir(directory), ["notes.txt"]);
});
