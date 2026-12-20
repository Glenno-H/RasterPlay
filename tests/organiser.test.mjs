import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { metadata, organiser, suggestSystem } from "../organiser.mjs";

async function fixture(t, { destinationEnabled = true, ...options } = {}) {
  const root = await mkdtemp(join(tmpdir(), "rasterplay-organiser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const destination = join(root, "destination");
  await Promise.all([mkdir(source), mkdir(destination)]);
  async function file(base, path, contents) {
    const location = join(base, path);
    await mkdir(dirname(location), { recursive: true });
    await writeFile(location, contents);
    return location;
  }
  const action = organiser({ source, destination: destinationEnabled ? destination : null, ...options });
  return { root, source, destination, file, action };
}

test("previews mixed media with pagination, folder hints, edits and ignored paths", async t => {
  const { source, destination, file, action } = await fixture(t);
  await file(source, "Racing/Nintendo NES/Alpha (USA) (1990).nes", "one");
  await file(source, "Nintendo Game Boy Color/Beta.gb", "color");
  await file(source, "Charlie.bin", "bin");
  await file(source, "delta.dsk", "dsk");
  await file(source, "_BIOS/firmware.nes", "bios");
  await file(source, "ArChIvE/old.nes", "archive");
  await file(source, "@eaDir/game.nes", "archive");
  await file(source, "#Recycle/game.nes", "archive");
  await file(source, "zeta.txt", "zeta");
  await symlink(destination, join(source, "linked"));
  const { planId, total, rows } = await action("preview", {
    limit: 1, folders: ["region", "genre", "year", "publisher", "custom", "alphabet"],
    overrides: { "Racing/Nintendo NES/Alpha (USA) (1990).nes": { publisher: "Acme", custom: "Favorites" } },
  });
  assert.equal(total, 5);
  assert.equal(rows[0].status, "ambiguous");
  const rest = await action("preview", { planId, offset: 1, limit: 10 });
  assert.equal(rest.rows[0].target, "gbc/Unknown/Unknown/Unknown/Unknown/Unknown/B/Beta.gb");
  assert.equal(rest.rows[1].target, "nes/USA/Racing/1990/Acme/Favorites/A/Alpha (USA) (1990).nes");
  assert.equal(rest.rows[2].system, "cpc");
  assert.equal(rest.rows[3].status, "unrecognised");
  assert.equal(suggestSystem("Sega - Mega Drive"), "megadrive");
  assert.equal(suggestSystem("Commodore - Amiga"), "amiga");
  assert.deepEqual(metadata("Adventure/Demo (Japan, USA) (Rev 2) [Publisher=Retro].adf"),
    { region: "Japan, USA", year: "", genre: "Adventure", publisher: "Retro", release: "Rev 2" });
});

test("copies free files, detects equal content and blocks sets, conflicts and symlinks", async t => {
  const { root, source, destination, file, action } = await fixture(t);
  await file(source, "Alpha.nes", "repeated");
  await file(source, "Beta.nes", "repeated");
  await file(destination, "nes/Existing.nes", "repeated");
  await file(source, "Charlie.nes", "charlie");
  await file(destination, "nes/Charlie.nes", "reserved");
  await file(source, "Deep/Delta.nes", "ready");
  await file(source, "Game (Disk 1 of 2).adf", "part one");
  await file(source, "Game (Disk 2 of 2).adf", "part two");
  await file(source, "Game Gear/Other.gg", "other");
  const outside = join(root, "outside");
  await mkdir(outside);
  await symlink(outside, join(destination, "gamegear"));
  const plan = await action("preview");
  assert.deepEqual(plan.summary, { duplicate: 2, conflict: 2, ready: 1, unsupported: 2 });
  const result = await action("apply", { planId: plan.planId });
  assert.equal(result.applied, 1);
  assert.deepEqual(result.errors, []);
  assert.equal(await readFile(join(destination, "nes/Delta.nes"), "utf8"), "ready");
  assert.equal(await readFile(join(source, "Deep/Delta.nes"), "utf8"), "ready");
  assert.deepEqual(await action("undo", { operationId: result.operationId }), { undone: 1, errors: [], remaining: 0 });
  await assert.rejects(readFile(join(destination, "nes/Delta.nes")), { code: "ENOENT" });
});

test("moves with explicit permission, safely restores, and protects updated files", async t => {
  const { source, destination, file, action } = await fixture(t, { canMove: true });
  const old = await file(source, "folder/Game.gba", "one");
  const { planId } = await action("preview");
  const move = await action("apply", { planId, move: true });
  assert.equal(move.mode, "move");
  assert.equal(move.moved, 1);
  await assert.rejects(readFile(old), { code: "ENOENT" });
  await writeFile(old, "replacement");
  assert.equal((await action("undo", { operationId: move.operationId })).remaining, 1);
  assert.equal(await readFile(old, "utf8"), "replacement");
  await rm(old);
  assert.equal((await action("undo", { operationId: move.operationId })).undone, 1);
  assert.equal(await readFile(old, "utf8"), "one");

  const preview = await action("preview");
  const copied = await action("apply", { planId: preview.planId });
  const output = join(destination, "gba/Game.gba");
  await writeFile(output, "new");
  assert.equal((await action("undo", { operationId: copied.operationId })).undone, 0);
  assert.equal(await readFile(output, "utf8"), "new");
});

test("guards replaced source parents and files changed after preview", async t => {
  const { root, source, destination, file, action } = await fixture(t, { canMove: true });
  const change = await file(source, "Changed.gba", "before");
  await file(source, "nested/Outside.nes", "local");
  await file(root, "outside/Outside.nes", "outside");
  const { planId } = await action("preview");
  await writeFile(change, "after");
  await rename(join(source, "nested"), join(source, "renamed"));
  await symlink(join(root, "outside"), join(source, "nested"));
  const apply = await action("apply", { planId, move: true });
  assert.equal(apply.applied, 0);
  assert.equal(apply.errors.length, 2);
  assert.equal(await readFile(join(root, "outside", "Outside.nes"), "utf8"), "outside");
  await assert.rejects(readFile(join(destination, "nes/Outside.nes")), { code: "ENOENT" });
  const exposed = organiser({ source: join(source, "nested"), destination });
  await assert.rejects(exposed("preview"), { statusCode: 409, message: "An approved folder or file could not be read safely" });
});

test("quota includes existing destination files and read-only sources refuse apply", async t => {
  const { source, destination, action, file } = await fixture(t, { maxBytes: 10 });
  await file(destination, "gba/Present.gba", "123456");
  await file(source, "New.gba", "abcdef");
  const plan = await action("preview");
  await assert.rejects(action("apply", { planId: plan.planId, move: true }), { statusCode: 403 });
  await assert.rejects(action("apply", { planId: plan.planId }), { message: "This preview exceeds the destination quota" });
  const readOnly = organiser({ source, destination: null, canMove: true });
  const browse = await readOnly("preview");
  assert.equal(browse.canApply, false);
  assert.equal(browse.canMove, false);
  await assert.rejects(readOnly("apply", { planId: browse.planId }), { statusCode: 403 });
});

test("an overlapping file created after preview is never overwritten", async t => {
  const { source, destination, action, file } = await fixture(t, { canMove: true });
  const input = await file(source, "Game.gba", "original");
  const { planId } = await action("preview");
  const occupied = await file(destination, "gba/Game.gba", "arrived");
  const result = await action("apply", { planId, move: true });
  assert.equal(result.applied, 0);
  assert.equal(result.errorCount, 1);
  assert.equal(await readFile(occupied, "utf8"), "arrived");
  assert.equal(await readFile(input, "utf8"), "original");
});

test("a conflict does not suppress another copy of that source content", async t => {
  const { source, destination, action, file } = await fixture(t);
  await file(source, "First.nes", "matching contents");
  await file(source, "Second.nes", "matching contents");
  await file(destination, "nes/First.nes", "other");
  const { rows } = await action("preview");
  assert.deepEqual(rows.map(row => row.status), ["conflict", "ready"]);
});

test("a playlist protects referenced media in another folder and ignores hidden folders", async t => {
  const { source, action, file } = await fixture(t);
  await file(source, "Playlists/collection.m3u", "../Nintendo NES/Referenced.nes\r\n");
  await file(source, "Nintendo NES/Referenced.nes", "media");
  await file(source, "Nintendo NES/Ready.nes", "separate game");
  await file(source, ".hidden/ignore.m3u", "../Nintendo NES/Ready.nes\n");
  const { rows } = await action("preview");
  assert.deepEqual(rows.map(row => [row.source, row.status]), [
    ["Nintendo NES/Ready.nes", "ready"],
    ["Nintendo NES/Referenced.nes", "unsupported"],
    ["Playlists/collection.m3u", "unsupported"],
  ]);
});

test("undo removes owned empty folders and leaves existing folders alone", async t => {
  const { source, destination, action, file } = await fixture(t);
  await mkdir(join(destination, "nes"));
  await file(source, "Alpha (USA).nes", "nes");
  await file(source, "Beta (Japan).gba", "gba");
  const { planId } = await action("preview", { folders: ["region"] });
  const result = await action("apply", { planId });
  assert.equal(result.applied, 2);
  assert.equal((await action("undo", { operationId: result.operationId })).undone, 2);
  assert.deepEqual(await readdir(destination), ["nes"]);
  assert.deepEqual(await readdir(join(destination, "nes")), []);
});
