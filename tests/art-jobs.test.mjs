import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { localServer } from "../serve.mjs";
import { digest } from "../artwork-cache.mjs";

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const other = Buffer.concat([pixel, Buffer.of(1)]);
const url = "https://raw.githubusercontent.com/example/cover.png";
const options = { provider: "libretro", system: "n64", kinds: ["cover"] };
const records = ["Town (USA)", "House"].map((name, i) =>
  ({ id: digest(name), name, kind: "cover", url: i ? url + ".second" : url }));

async function fixture(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), "artwork-test-"));
  const index = join(dir, "games.json");
  const paths = ["a/Town (USA).z64", "b/Town (USA).z64", "Unknown.z64"];
  const before = { ...process.env };
  process.env.REPLAY_N64_DIR = dir;
  process.env.REPLAY_N64_INDEX = index;
  await writeFile(index, JSON.stringify({ root: dir, paths, system: "n64" }));
  let server, base, catalogues = 0, downloads = 0;
  const listen = async () => {
    server = localServer({
      directory: join(dir, "cache"),
      catalogue: async () => { catalogues++; return records; },
      fetchImpl: async (address, init) => {
        downloads++;
        assert.equal(init.redirect, "error");
        return new Response(address === url ? pixel : other);
      },
      ...overrides,
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + server.address().port;
  };
  const close = () => new Promise(resolve => server.close(resolve));
  t.after(async () => {
    await close();
    for (const key of ["REPLAY_N64_DIR", "REPLAY_N64_INDEX"])
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    await rm(dir, { recursive: true, force: true });
  });
  await listen();
  const request = (path, init) => fetch(base + "/api/" + path, init);
  const get = async path => (await request(path)).json();
  const post = async (action, data, code = 200, headers = {}) => {
    const response = await request("artwork/" + action, {
      method: "POST", body: JSON.stringify(data),
      headers: { origin: base, "X-RasterPlay": "1", "Content-Type": "application/json", ...headers },
    });
    assert.equal(response.status, code, action);
    return response.json();
  };
  const finish = async () => {
    for (let i = 0; i < 150; i++) {
      const status = await get("artwork/status");
      if (status.job?.state !== "running") return status;
      await delay(10);
    }
    assert.fail("Queue stalled");
  };
  return { get, post, finish, request, rescan: () => writeFile(index, JSON.stringify({ root: dir, paths: [...paths, "new.z64"], system: "n64" })), counts: () => [catalogues, downloads],
    restart: async () => { await close(); await listen(); } };
}

test("shared artwork queue deduplicates files, caches catalogues and restores manual choices", async t => {
  const { post, finish, get, request, counts, restart } = await fixture(t);
  await post("start", { ...options, system: "all", provider: "all" });
  const { job, bytes } = await finish();
  assert.equal(job.state, "completed");
  assert.equal(job.processed, 3);
  assert.equal(job.matched, 2);
  assert.equal(job.downloaded, 1);
  assert.equal(bytes, pixel.length);
  const game = (await get("n64")).items[0];
  assert.equal(game.art.cover, digest(pixel));
  assert.equal((await get("n64/summary")).artwork.covers, 2);
  assert.deepEqual(Buffer.from(await (await request("n64/art/" + game.art.cover)).arrayBuffer()), pixel);
  await restart();
  await post("start", options);
  assert.equal((await finish()).job.downloaded, 0);
  assert.deepEqual(counts(), [1, 1]);
  const target = { system: "n64", game: game.id, kind: "cover", provider: "libretro" };
  const results = await post("search", { ...target, q: "House" });
  const hit = results.items[0];
  assert.equal(hit.name, "House");
  assert.equal(hit.url, undefined);
  assert.equal((await request(hit.preview.slice(5))).headers.get("content-type"), "image/png");
  await post("apply", { ...target, id: url }, 400);
  await post("apply", { ...target, id: hit.id });
  await restart();
  assert.equal((await get("n64")).items[0].art.cover, digest(other));
  assert.deepEqual((await get("n64")).items[0].manual, ["cover"]);
  await post("clear", target);
  assert.equal((await get("n64")).items[0].art.cover, digest(pixel));
  assert.equal((await get("n64")).items[0].manual, undefined);
});

test("controls block forged requests, unsupported systems, unknown IDs and invalid providers", async t => {
  const { post, request, counts } = await fixture(t);
  assert.equal((await request("artwork/start")).status, 405);
  await post("start", options, 403, { origin: "https://unrelated.invalid" });
  await post("start", options, 403, { "X-RasterPlay": "" });
  await post("start", options, 403, { "Content-Type": "text/plain" });
  await post("start", { ...options, system: "unknown" }, 400);
  await post("start", { ...options, provider: "http://localhost/" }, 400);
  await post("start", { ...options, kinds: ["prototype"] }, 400);
  await post("pause", { id: "invalid" }, 409);
  await post("search", { q: "q".repeat(5000) }, 413);
  assert.deepEqual(counts(), [0, 0]);
});

test("pause aborts pending image requests, resume survives restart and cancel keeps the queue idle", async t => {
  let blocked = true, requests = 0;
  const { get, post, finish, restart } = await fixture(t, {
    fetchImpl: (_, { signal }) => {
      requests++;
      if (!blocked) return new Response(pixel);
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    },
  });
  const { job: { id } } = await post("start", options);
  for (let i = 0; !requests && i < 100; i++) await delay(10);
  assert.equal(requests, 1);
  await post("start", options, 409);
  await post("pause", { id });
  await restart();
  assert.equal((await get("artwork/status")).job.state, "paused");
  await post("resume", { id });
  await post("cancel", { id });
  assert.equal((await finish()).job.state, "cancelled");
  assert.equal((await get("n64/summary")).artwork.matched, 0);
  blocked = false;
  await post("start", options);
  await post("cancel", { id }, 409);
  assert.equal((await finish()).job.matched, 2);
});

test("quota, bad images and unapproved hosts leave the library usable", async t => {
  for (const [name, override] of [
    ["quota", { limit: 1 }],
    ["invalid", { fetchImpl: async () => new Response("<script>") }],
    ["size", { fetchImpl: async () => new Response(pixel, { headers: { "Content-Length": "5000000" } }) }],
    ["host", { catalogue: async () => [{ ...records[0], url: "https://localhost/art" }] }],
  ]) await t.test(name, async t => {
    const { get, post, finish, counts } = await fixture(t, override);
    await post("start", options);
    const { job, bytes } = await finish();
    if (name === "quota") assert.equal(job.state, "failed");
    else assert.equal(job.failed, 2);
    if (name === "host") assert.equal(counts()[1], 0);
    assert.equal(bytes, 0);
    assert.equal((await get("n64/summary")).artwork.matched, 0);
  });
});


test("resume after a changed index stops before applying a stale offset", async t => {
  let waiting = false;
  const { post, finish, rescan } = await fixture(t, {
    fetchImpl: (_, { signal }) => {
      waiting = true;
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    },
  });
  const { job: { id } } = await post("start", options);
  for (let i = 0; !waiting && i < 100; i++) await delay(10);
  assert.equal(waiting, true);
  await post("pause", { id });
  await rescan();
  await post("resume", { id });
  const { job } = await finish();
  assert.equal(job.state, "failed");
  assert.match(job.message, /Library changed/);
});
