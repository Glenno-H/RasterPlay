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
  assert.deepEqual(counts(), [2, 1]);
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
    else assert.equal(job.failed, 1);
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

test("a chosen or uploaded picture can cover every version of a game", async t => {
  const { get, post, request } = await fixture(t);
  const [first, second] = (await get("n64")).items;
  const target = { system: "n64", game: first.id, kind: "cover" };
  const hit = (await post("search", { ...target, provider: "libretro", q: "House" })).items[0];
  assert.deepEqual(await post("apply", { ...target, provider: "libretro", id: hit.id, versions: true }), { ok: true, games: 2 });
  assert.deepEqual((await get("n64")).items.map(item => item.art?.cover), [digest(other), digest(other), undefined]);
  await post("clear", { ...target, versions: true });
  assert.equal((await get("n64/summary")).artwork.covers, 0);

  const origin = (await request("artwork/status")).url.split("/api/")[0];
  const upload = async (params, body, headers = {}) => request("artwork/upload?" + new URLSearchParams({ ...target, ...params }), {
    method: "POST", body, headers: { origin, "X-RasterPlay": "1", "Content-Type": "image/png", ...headers } });
  for (const [params, body, headers, code] of [
    [{}, pixel, { origin: "https://unrelated.invalid" }, 403], [{}, pixel, { "Content-Type": "text/html" }, 403],
    [{}, Buffer.from("<script>"), {}, 415], [{}, Buffer.alloc(2 * 1024 * 1024 + 1), {}, 413],
    [{ kind: "../x" }, pixel, {}, 400], [{ system: "unknown" }, pixel, {}, 400], [{ game: "0".repeat(32) }, pixel, {}, 404],
  ]) assert.equal((await upload(params, body, headers)).status, code);
  assert.deepEqual(await (await upload({}, pixel)).json(), { ok: true, games: 1 });
  let items = (await get("n64")).items;
  assert.equal(items[0].art.cover, digest(pixel));
  assert.equal(items[1].art, undefined);
  assert.equal((await (await upload({ versions: "1" }, pixel)).json()).games, 2);
  items = (await get("n64")).items;
  assert.deepEqual(items.find(item => item.id === second.id).manual, ["cover"]);

  // Replacing or clearing a picture frees its space once nothing uses it.
  const bytes = async () => (await get("artwork/status")).bytes;
  assert.equal(await bytes(), pixel.length);
  await upload({}, other);
  assert.equal(await bytes(), pixel.length + other.length);
  await upload({ versions: "1" }, other);
  assert.equal(await bytes(), other.length);
  await post("clear", { ...target, versions: true });
  assert.equal(await bytes(), 0);
});

test("a bulk list loads once for all systems and never holds up a search", async t => {
  let release, passes = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const { post } = await fixture(t, {
    providers: [{ id: "bulk", name: "Big list", systems: ["n64"], kinds: ["cover"], bulk: true }],
    catalogue: async () => { passes++; await gate; return records; },
  });
  const query = { system: "n64", kind: "cover", provider: "all", q: "house" };
  assert.deepEqual(await post("search", query), { items: [], waiting: ["Big list"] });
  assert.deepEqual((await post("search", query)).waiting, ["Big list"]);
  release();
  let result;
  for (let i = 0; i < 100 && !(result = await post("search", query)).items.length; i++) await delay(10);
  assert.equal(result.items[0].name, "House");
  assert.equal(result.waiting, undefined);
  assert.equal(passes, 1);
});

test("a dead image is asked for once and doesn't stop the download", async t => {
  let asked = 0;
  const { post, finish, get } = await fixture(t, {
    catalogue: async () => [records[0], { ...records[0], id: digest("title"), kind: "title", url: url + ".title" }],
    fetchImpl: async address => address === url ? (asked++, new Response("", { status: 404 })) : new Response(pixel),
  });
  await post("start", { ...options, kinds: ["cover", "title"] });
  const { job } = await finish();
  assert.equal(job.state, "completed");
  assert.equal(asked, 1);
  assert.equal(job.failed, 1);
  assert.equal((await get("n64")).items[1].art.title, digest(pixel));
});

test("a catalogue for hand-picking is searched but never downloaded in bulk", async t => {
  const { post } = await fixture(t, { providers: [{ id: "pick", name: "Pick", systems: ["n64"], kinds: ["cover"], manual: true }] });
  await post("start", { ...options, provider: "all" }, 400);
  await post("start", { ...options, provider: "pick" }, 400);
  assert.equal((await post("search", { system: "n64", kind: "cover", provider: "all", q: "town" })).items.length, 1);
});
