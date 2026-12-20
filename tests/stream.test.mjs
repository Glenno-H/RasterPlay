import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdtempSync,
  openSync,
  closeSync,
  rmSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emulatorSystems } from "../app/systems.mjs";
import { localServer } from "../serve.mjs";

test("plain ROM downloads keep their size bound and reject truncated streams", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "replay-stream-"));
  const path = join(root, "game.z64");
  const index = join(root, "index.json");
  const size = 2 * 1024 * 1024;
  const maxBytes = emulatorSystems.get("n64").maxBytes;
  const header = Buffer.from([0x80, 0x37, 0x12, 0x40]);
  const tail = Buffer.from([42, 19, 93, 7]);

  writeFileSync(path, header);
  truncateSync(path, size);
  const fd = openSync(path, "r+");
  try {
    writeSync(fd, tail, 0, tail.length, size - tail.length);
  } finally {
    closeSync(fd);
  }
  writeFileSync(index, JSON.stringify({ root, system: "n64", paths: ["game.z64"] }));
  process.env.REPLAY_N64_DIR = root;
  process.env.REPLAY_N64_INDEX = index;
  const server = localServer();
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const page = await (await fetch(base + "/api/n64")).json();
  const url = base + "/api/n64/disk/" + page.items[0].id;

  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-length"), String(size));
  assert.equal(response.headers.get("x-rom-format"), "z64");
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.length, size);
  assert.deepEqual(bytes.subarray(0, header.length), header);
  assert.deepEqual(bytes.subarray(-tail.length), tail);

  truncateSync(path, maxBytes + 1);
  assert.equal((await fetch(url)).status, 422);

  truncateSync(path, maxBytes);
  const interrupted = await fetch(url);
  assert.equal(interrupted.status, 200);
  assert.equal(interrupted.headers.get("content-length"), String(maxBytes));
  const reader = interrupted.body.getReader();
  assert.equal((await reader.read()).done, false);
  truncateSync(path, 0);
  await assert.rejects(async () => {
    while (!(await reader.read()).done) {}
  }, TypeError);
  assert.equal((await fetch(url)).status, 422);
});
