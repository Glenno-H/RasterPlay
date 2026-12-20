import test from "node:test";
import assert from "node:assert/strict";
import { defaultKeys, validated } from "../app/preferences.mjs";

const id = "b".repeat(32);
test("rejects invalid settings, duplicate shortcuts and malformed game overrides", () => {
  const data = validated({
    view: "wat",
    start: "recent",
    history: false,
    speed: 800,
    chip: "16",
    artwork: 0,
    keys: { ...defaultKeys, play: "A", search: "a" },
    overrides: {
      [id]: { model: "A500", name: "Game", speed: "999", chip: "1" },
    },
  });
  assert.deepEqual(data, { ...validated(), history: false });
  assert.deepEqual(validated(null), validated());
});

test("validates CPC emulator settings, including all RVMPlayer controls", () => {
  const custom = {
    ...validated(),
    cpcStart: "ask",
    cpcVideoMode: "tv",
    cpcVolume: 35,
    cpcDelayInitial: 240,
    cpcWarpFrames: 0,
    cpcShowPause: false,
    cpcShowVideo: false,
    cpcShowVolume: false,
  };
  assert.deepEqual(validated(custom), custom);
  for (const patch of [
    { cpcVideoMode: "crt" },
    { cpcVolume: -1 },
    { cpcVolume: 101 },
    { cpcVolume: 12.5 },
    { cpcDelayInitial: 0 },
    { cpcDelayInitial: 1001 },
    { cpcWarpFrames: -1 },
    { cpcWarpFrames: 2501 },
    { cpcShowPause: "no" },
  ]) {
    const key = Object.keys(patch)[0];
    assert.deepEqual(
      validated({ ...custom, ...patch })[key],
      validated()[key],
      key,
    );
  }
});

test("preserves legacy keys and isolates profiles across open tabs", async (t) => {
  const store = new Map([["replay.view", "list"]]);
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  };
  t.after(() => delete globalThis.localStorage);
  const first = await import("../app/preferences.mjs?first");
  assert.equal(first.getPreferences().view, "list");
  assert.equal(first.getPreferences().system, "all");
  assert.equal(first.profileKey("cpc.favourites"), "replay.cpc.favourites");
  assert.equal(first.updatePlayers("add", " Sam "), "");
  assert.ok(first.updatePlayers("add", "sam"));
  const sam = first.players().list[1];
  assert.equal(sam.name, "Sam");
  assert.equal(first.updatePlayers("switch", "", sam.id), "");
  const second = await import("../app/preferences.mjs?second");
  assert.equal(second.playerId, sam.id);
  assert.equal(first.playerId, "default");
  assert.equal(second.getPreferences().view, "shelf");
  assert.notEqual(
    first.profileKey("amiga.recent"),
    second.profileKey("amiga.recent"),
  );
  assert.ok(
    second.savePreferences({ speed: "800", amigaModel: "A600", chip: "2" }),
  );
  assert.ok(
    second.savePreferences({
      cpcStart: "ask",
      cpcVideoMode: "tv",
      cpcVolume: 35,
      cpcDelayInitial: 240,
      cpcWarpFrames: 0,
      cpcShowPause: false,
      cpcShowVideo: false,
      cpcShowVolume: false,
    }),
  );
  assert.deepEqual(second.cpcProfile(), {
    videoMode: "tv",
    volume: 35,
    showPause: false,
    showVideo: false,
    showVolume: false,
    delayInitial: 240,
    warpFrames: 0,
  });
  assert.equal(first.cpcProfile().videoMode, "hd");
  const item = { id, name: "Test.adf", format: "adf" };
  assert.equal(first.amigaProfile({ item }).model, "auto");
  assert.equal(second.amigaProfile({ item }).model, "A600");
  item.name = "Test (AGA).adf";
  assert.equal(second.amigaProfile({ item }).model, "auto");
  assert.equal(second.amigaProfile({ item }).chip, "auto");
  item.name = "1st Division Manager (1992)(Codemasters)[cr Nemesis].adf";
  assert.equal(second.amigaProfile({ item }).chip, "4");
  const custom = { model: "A1200", speed: "100", chip: "1", name: item.name };
  assert.ok(second.savePreferences({ overrides: { [id]: custom } }));
  const chosen = second.amigaProfile({ item });
  assert.equal(chosen.model, "A1200");
  assert.equal(chosen.speed, "100");
  assert.equal(chosen.chip, "1");
  assert.equal(
    second.amigaProfile({ item, rom: new Uint8Array() }).model,
    "A500",
  );
  assert.equal(first.amigaProfile({ item }).chip, "4");
  store.set("rasterplay.players.v1", "bad JSON");
  assert.equal(first.players().active, "default");
  globalThis.localStorage = {
    getItem() {
      throw Error();
    },
    setItem() {
      throw Error();
    },
  };
  assert.equal(first.savePreferences({ view: "list" }), false);
  assert.deepEqual(first.getPreferences(), validated());
});

test("upgrades the old CPC startup default and preserves explicit choices", async (t) => {
  let stored = JSON.stringify({
    system: "cpc",
    density: "compact",
    cpcVideoMode: "tv",
    overrides: { [id]: { model: "A500", name: "Game", speed: "400", chip: "1" } },
  });
  globalThis.localStorage = {
    getItem: (key) => key === "replay.preferences.v1" ? stored : null,
    setItem: (key, value) => {
      assert.equal(key, "replay.preferences.v1");
      stored = value;
    },
  };
  t.after(() => delete globalThis.localStorage);
  const { getPreferences, savePreferences, updatePreferences } = await import(
    "../app/preferences.mjs?startup"
  );
  const upgraded = getPreferences();
  assert.equal(upgraded.system, "all");
  assert.equal(upgraded.density, "compact");
  assert.equal(upgraded.cpcVideoMode, "tv");
  assert.equal(upgraded.overrides[id].model, "A500");
  assert.ok(await updatePreferences({ system: "cpc" }));
  assert.ok(savePreferences({ view: "list" }));
  assert.equal(getPreferences().system, "cpc");
  assert.ok(await updatePreferences(validated()));
  assert.equal(getPreferences().system, "all");
  for (const system of ["amiga", "nes"]) {
    stored = JSON.stringify({ system });
    assert.equal(getPreferences().system, system);
  }
});
