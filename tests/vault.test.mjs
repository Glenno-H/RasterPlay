import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseBackup } from "../app/player-plus-store.mjs";
import { maxOnlineVault, vaultApi } from "../vault.mjs";

const checkpoint = {
  system: "nes",
  id: "a".repeat(32),
  title: "Example",
  variant: "fceumm-1",
  local: false,
  updated: Date.now(),
  screenshot: "data:image/webp;base64,UklGRg==",
  state: "AQI=",
};
const backup = { version: 1, checkpoints: [checkpoint] };

test("parses backups and rejects invalid checkpoint metadata", () => {
  assert.deepEqual(parseBackup(backup), [{ ...checkpoint, disk: undefined }]);
  for (const invalid of [
    { ...backup, version: 2 },
    { ...backup, checkpoints: [checkpoint, checkpoint] },
    ...[
      { id: "../../secret" }, { system: ["nes"] }, { disk: -1 },
      { screenshot: "data:image/svg+xml;base64,AAAA" }, { state: "AB/" },
      { updated: Date.now() + 7200000 },
    ].map(change => ({ ...backup, checkpoints: [{ ...checkpoint, ...change }] })),
  ]) assert.throws(() => parseBackup(invalid));
  assert.equal(parseBackup({ ...backup, checkpoints: [
    { ...checkpoint, state: Buffer.alloc(12 * 1024 ** 2).toString("base64") },
  ] }).length, 1);
});

test("vault requires same-origin POST and keeps codes, revisions, and deletion private", async t => {
  const directory = await mkdtemp(join(tmpdir(), "rasterplay-vault-"));
  const route = vaultApi({ libraryState: directory });
  const server = createServer(async (req, res) => {
    if (!(await route(req, res))) res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await rm(directory, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const request = (name, value, overrides = {}) => fetch(origin + "/api/vault/" + name, {
    method: "POST", body: JSON.stringify(value),
    headers: { "Content-Type": "application/json", Origin: origin, ...overrides },
  });
  assert.equal((await fetch(origin + "/api/vault/create")).status, 405);
  assert.equal((await request("create", { backup }, { Origin: "https://other.example" })).status, 403);
  assert.equal((await request("create", { backup }, { "Sec-Fetch-Site": "same-site" })).status, 403);
  assert.equal((await request("create", { backup }, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await request("create", { backup: null })).status, 400);

  const created = await request("create", { backup });
  assert.equal(created.status, 200);
  assert.equal(created.headers.get("cache-control"), "no-store");
  const { code, revision } = await created.json();
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(revision, 1);
  const storage = join(directory, "save-vault");
  const [file] = await readdir(storage);
  assert.match(file, /^[a-f0-9]{64}\.json$/);
  assert.equal((await stat(join(storage, file))).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(join(storage, file), "utf8"), new RegExp(code));
  assert.equal((await request("download", { code: "A".repeat(43) })).status, 404);
  assert.equal((await request("download", { code: "../other" })).status, 400);

  const results = await Promise.all([
    request("upload", { code, revision, backup }),
    request("upload", { code, revision, backup }),
  ]);
  const statuses = results.map(result => result.status).sort();
  assert.equal(statuses[0], 200);
  assert.ok([409, 429].includes(statuses[1]));
  assert.equal((await request("upload", { code, revision, backup })).status, 409);
  assert.deepEqual((await (await request("download", { code })).json()).backup, backup);
  assert.equal((await request("delete", { code })).status, 200);
  assert.equal((await request("download", { code })).status, 404);
  assert.deepEqual(await readdir(storage), []);

  const oversized = await fetch(origin + "/api/vault/create", {
      method: "POST", body: "x".repeat(maxOnlineVault + 1),
      headers: { "Content-Type": "application/json", Origin: origin },
    });
  assert.equal(oversized.status, 413);

  const big = { ...backup, checkpoints: [
    { ...checkpoint, state: Buffer.alloc(12 * 1024 ** 2).toString("base64") },
  ] };
  const bigCreate = await request("create", { backup: big });
  assert.equal(bigCreate.status, 200);
  const largeVault = await bigCreate.json();
  const download = await request("download", { code: largeVault.code });
  assert.equal(download.status, 200);
  assert.ok(Number(download.headers.get("content-length")) > 16 * 1024 ** 2);
  // A stalled client can't allow another large response to enter the process.
  assert.equal((await request("download", { code: largeVault.code })).status, 429);
  await download.body.cancel();
  let next;
  for (let attempt = 0; attempt < 25; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    next = await request("delete", { code: largeVault.code });
    if (next.status !== 429) break;
  }
  assert.equal(next.status, 200);

  const quota = join(storage, "1".repeat(64) + ".json");
  await writeFile(quota, "");
  await truncate(quota, 126 * 1024 ** 2);
  assert.equal((await request("create", { backup })).status, 507);
});
