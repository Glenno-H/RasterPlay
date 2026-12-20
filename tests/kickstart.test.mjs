// Synthetic fixtures only: these tests never use or claim to test real
// Commodore firmware. A test-only digest hook lets the browser and Node
// exercise the same validation and profile paths without ROM dumps.
import test from "node:test";
import assert from "node:assert/strict";
import {
  KICKSTARTS,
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
  assert.equal(bad.amigaKickstart, "aros");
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