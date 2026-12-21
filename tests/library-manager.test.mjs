import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { localServer } from "../serve.mjs";
import { approve } from "../library-access.mjs";

async function fixture(t, { pairing = false, external = false } = {}) {
  const base = await mkdtemp(join(tmpdir(), "rp-library-"));
  const games = join(base, "Games"), state = join(base, "state"), sorted = join(base, "sorted");
  const rom = "Star (1992) (Japan).sfc";
  const file = join(games, "SNES", "RPG", "S", rom);
  const token = randomUUID();
  const env = { REPLAY_LIBRARY_ROOT: games, REPLAY_LIBRARY_STATE: state,
    REPLAY_LIBRARY_TOKEN: pairing ? "" : token, REPLAY_SORT_DIR: sorted };
  await mkdir(join(games, "SNES/RPG/S"), { recursive: true });
  for (const folder of ["_BiOs", "arCHIVE", "@eaDir", ".hidden", "Unsorted", "GBA"])
    await mkdir(join(games, folder));
  await mkdir(sorted);
  await writeFile(file, "sample");
  await writeFile(join(games, "SNES", "Plain.sfc"), "different");
  await symlink(base, join(games, "link"));
  const index = join(base, "external.json");
  if (external) {
    env.REPLAY_SNES_DIR = join(games, "SNES");
    env.REPLAY_SNES_INDEX = index;
    await writeFile(index, JSON.stringify({ root: env.REPLAY_SNES_DIR, system: "snes", paths: ["Plain.sfc"] }));
  }
  const old = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("REPLAY_")));
  for (const k of Object.keys(old)) delete process.env[k];
  Object.assign(process.env, env);
  let server, url, cookie = "";
  const stop = async () => {
    if (server) await new Promise(resolve => server.close(resolve));
  };
  const start = async (options) => {
    await stop();
    server = localServer(options);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = "http://127.0.0.1:" + server.address().port;
  };
  t.after(async () => {
    await stop();
    for (const k of Object.keys(process.env)) if (k.startsWith("REPLAY_")) delete process.env[k];
    Object.assign(process.env, old);
    await rm(base, { force: true, recursive: true });
  });
  await start();
  async function call(path, data, status = 200, extra = {}) {
    const headers = { Cookie: cookie, Origin: url, "Content-Type": "application/json", ...extra };
    const response = await fetch(url + "/api/" + (path.startsWith("/") ? path.slice(1) : "manage/" + path),
      { method: data === undefined ? "GET" : "POST", headers, body: JSON.stringify(data) });
    if (response.headers.has("set-cookie")) {
      assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
      cookie = response.headers.get("set-cookie").split(";")[0];
    }
    const content = await response.text();
    assert.equal(response.status, status, path + " " + content.slice(0, 120));
    return content ? JSON.parse(content) : {};
  }
  return { games, file, token, state, start, index, call, sorted };
}

const snes = { system: "snes", root: "games", folder: "SNES", autoScan: true };

test("keeps five previous portable layouts across a restart and skips index-only changes", async t => {
  const { call, games, start, token } = await fixture(t);
  await call("login", { token });
  await call("save", { libraries: [snes] });
  await call("rescan", { system: "snes" });
  assert.deepEqual((await call("setup/status")).backups, []);
  for (let number = 1; number <= 6; number++) {
    const folder = "SNES-" + number;
    await mkdir(join(games, folder));
    await writeFile(join(games, folder, "Demo.sfc"), "sample");
    await call("save", { libraries: [{ ...snes, folder }] });
  }
  await call("remove", { system: "snes" });
  const { backups } = await call("setup/status");
  assert.equal(backups.length, 5);
  await start();
  for (const [index, { id }] of backups.entries()) {
    const result = await call("setup/backup?id=" + id);
    assert.deepEqual(result, { schema: "rasterplay-library-layout", version: 1,
      libraries: [{ ...snes, folder: "SNES-" + (6 - index) }] });
  }
  await call("setup/backup?id=../libraries.json", undefined, 404);
});

test("management is restricted to paired sessions, approved subfolders and same-origin submissions", async t => {
  const { call, start, state, games } = await fixture(t, { pairing: true });
  assert.equal((await call("status")).pairing, true);
  await call("folders?root=games", undefined, 401);
  await call("pair", {}, 403, { Origin: "https://example.invalid" });
  const { code } = await call("pair", {});
  assert.equal((await call("status")).authenticated, false);
  await approve(state, code);
  await assert.rejects(approve(state, code));
  assert.equal((await call("status")).authenticated, true);
  await start();
  const list = await call("folders?root=games");
  assert.deepEqual(list.folders.map(item => item.name), ["GBA", "SNES", "Unsorted"]);
  assert.equal(list.folders[1].system, "snes");
  assert.equal(JSON.stringify(list).includes(games), false);
  for (const folder of ["", ".", "..", "/root", "SNES/../GBA", "_bios", "ARCHIVE", "SNES//S", "@eaDir"])
    await call("save", { libraries: [{ ...snes, folder }] }, 400);
  await call("folders?root=games&folder=link", undefined, 409);
  await call("save", { libraries: [{ ...snes, folder: "link" }] }, 409);
  await call("logout", {});
  await call("save", { libraries: [snes] }, 401);
});

test("bulk scans are atomic, restart restores folders, filtering preserves release identity, removal preserves files", async t => {
  const { call, start, games, token, file } = await fixture(t);
  await call("login", { token });
  const gba = { system: "gba", root: "games", folder: "GBA" };
  await call("save", { libraries: [snes, gba] }, 409);
  assert.deepEqual(await call("/systems"), []);
  await writeFile(join(games, "GBA", "Test.gba"), "sample");
  await call("save", { libraries: [snes, gba] });
  await start();
  const status = await call("status");
  assert.equal(status.libraries.find(item => item.system === "snes").autoScan, true);
  assert.deepEqual((await call("/facets")).folder, ["", "RPG", "RPG/S"]);
  const page = await call("/games?folder=RPG&region=Japan&year=1992&genre=RPG");
  assert.equal(page.total, 1);
  const item = page.items[0];
  assert.equal(item.folder, "RPG/S");
  assert.equal((await call("/games?collection=")).total, 0);
  assert.equal((await call("/games?collection=snes:" + item.id)).items[0].id, item.id);
  assert.equal((await call("/games?collection=gba:" + item.id)).total, 0);
  assert.equal((await call("/games?folder=&system=snes")).total, 1);
  await call("save", { libraries: [{ ...gba, folder: "SNES/RPG" }] }, 409);
  await rename(join(games, "SNES"), join(games, "temp"));
  await call("rescan", { system: "snes" }, 409);
  assert.equal((await call("/games?system=snes")).total, 2);
  await rename(join(games, "temp"), join(games, "SNES"));
  await call("remove", { system: "snes" });
  assert.deepEqual(await call("/systems"), ["gba"]);
  assert.equal(await readFile(file, "utf8"), "sample");
});

test("configured libraries keep their source and a newer scheduled index takes precedence", async t => {
  const { call, token, index } = await fixture(t, { external: true });
  await call("login", { token });
  await call("save", { libraries: [snes] }, 409);
  await call("remove", { system: "snes" }, 409);
  const before = await readFile(index, "utf8");
  assert.equal((await call("/games")).total, 1);
  await call("rescan", { system: "snes" });
  assert.equal((await call("/games")).total, 2);
  assert.equal(await readFile(index, "utf8"), before);
  await writeFile(index + ".new", before);
  await rename(index + ".new", index);
  assert.equal((await call("/games")).total, 1);
});

test("only the preview owner can copy or undo, read-only sources reject moves", async t => {
  const { call, token, sorted, file } = await fixture(t);
  await call("login", { token });
  const preview = await call("preview", { root: "games", folder: "SNES", folders: ["region", "alphabet"] });
  const { planId } = preview;
  assert.equal(preview.canMove, false);
  await call("apply", { planId, move: true }, 403);
  await call("apply", { planId }, 401, { Cookie: "" });
  const operation = await call("apply", { planId });
  assert.equal(operation.applied, 2);
  const target = join(sorted, preview.rows[0].target);
  assert.ok(await readFile(target));
  await call("undo", { operationId: operation.operationId });
  await assert.rejects(readFile(target), { code: "ENOENT" });
  assert.equal(await readFile(file, "utf8"), "sample");
});

test("an unavailable copy disk preserves shared mappings and recovers on restart", async t => {
  const { call, token, sorted, start } = await fixture(t);
  await mkdir(join(sorted, "NES"));
  await writeFile(join(sorted, "NES", "one.nes"), "fixture");
  await call("login", { token });
  await call("save", { libraries: [snes, { system: "nes", root: "sorted", folder: "NES" }] });
  await rename(sorted, sorted + "-offline");
  await start();
  assert.equal((await call("status")).canCopy, false);
  assert.deepEqual(await call("/systems"), ["snes"]);
  await call("rescan", { system: "snes" });
  await rename(sorted + "-offline", sorted);
  await start();
  assert.deepEqual((await call("/systems")).sort(), ["nes", "snes"]);
  process.env.REPLAY_LIBRARY_TOKEN = randomUUID();
  await start();
  assert.equal((await call("status")).authenticated, false);
});

test("optional cover download queues only the newly selected systems", async t => {
  const { call, token, state, start } = await fixture(t, { external: true });
  process.env.REPLAY_ART_DIR = join(state, "covers");
  await start({ catalogue: async () => [], fetchImpl: () => assert.fail("Unexpected download") });
  const status = await call("login", { token });
  assert.equal(status.artworkEnabled, true);
  const target = join(process.env.REPLAY_LIBRARY_ROOT, "GBA");
  await writeFile(join(target, "New.gba"), "sample");
  const result = await call("save", { libraries: [{ root: "games", folder: "GBA", system: "gba" }], artwork: true });
  assert.match(result.artworkMessage, /Downloading/);
  const { job } = await call("/artwork/status");
  assert.deepEqual(job.systems, ["gba"]);
});
