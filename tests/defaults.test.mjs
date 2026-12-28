import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { defaultVersions } from "../defaults.mjs";
import { normalizeSearch } from "../game-search.mjs";

const id = letter => letter.repeat(32);
const file = (letter, name, playable = true) =>
  [id(letter), { item: { id: id(letter), name, format: "adf", playable }, search: normalizeSearch(name) }];

async function start(t, state) {
  const library = { entries: new Map([file("a", "Castle Clash [cr One].adf"), file("b", "Castle Clash [cr Two].adf"),
    file("c", "Quiet Hills.adf"), file("d", "Broken Land.adf", false)]), info: { files: 4 } };
  const services = { state, readers: new Map([["amiga", true]]), readLibrary: async () => library };
  const store = defaultVersions(services);
  const server = createServer((req, res) => store.handle(req, res, new URL(req.url, "http://localhost"), data =>
    res.writeHead(res.statusCode, { "Content-Type": "application/json" }).end(JSON.stringify(data)))).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  return {
    store, ids: () => [...store.choices("amiga").ids].sort(),
    send: (body, headers = {}) => fetch(origin + "/api/versions/default", {
      method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    }),
  };
}

test("default versions are saved per game, survive a restart and can be cleared", async t => {
  const state = await mkdtemp(join(tmpdir(), "rasterplay-defaults-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const first = await start(t, state);
  const pick = (letter, on = true) => first.send({ system: "amiga", id: id(letter), on });
  assert.equal(first.store.choices("amiga").enabled, true);
  // Simultaneous picks for one game leave a single choice.
  const answers = await Promise.all([pick("a"), pick("c"), pick("b")]);
  assert.deepEqual(answers.map(answer => answer.status), [200, 200, 200]);
  assert.deepEqual(first.ids(), [id("b"), id("c")]);
  assert.equal(first.store.choices("amiga").revision, 3);

  const second = await start(t, state);
  assert.deepEqual(second.ids(), [id("b"), id("c")]);
  assert.equal((await second.send({ system: "amiga", id: id("b"), on: false })).status, 200);
  assert.deepEqual((await start(t, state)).ids(), [id("c")]);
  assert.deepEqual(await readdir(state), ["default-versions.json"]);
});

test("default versions refuse other sites, bad references and a missing store", async t => {
  const state = await mkdtemp(join(tmpdir(), "rasterplay-defaults-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const { send, ids } = await start(t, state);
  const good = { system: "amiga", id: id("a"), on: true };
  assert.equal((await send(good, { Origin: "https://example.com" })).status, 403);
  assert.equal((await send(good, { "Content-Type": "text/plain" })).status, 403);
  for (const change of [{ system: "cpc" }, { system: ["amiga"] }, { id: [id("a")] }, { id: "../a" }, { on: "yes" }])
    assert.equal((await send({ ...good, ...change })).status, 400, JSON.stringify(change));
  assert.equal((await send({ ...good, id: id("e") })).status, 404);
  assert.equal((await send({ ...good, id: id("d") })).status, 404);
  assert.equal((await send("x".repeat(2000))).status, 413);
  assert.deepEqual(ids(), []);
  assert.deepEqual(await readdir(state), []);
  const off = await start(t, undefined);
  assert.equal(off.store.choices("amiga").enabled, false);
  assert.equal((await off.send(good)).status, 404);
});

test("a damaged default-version file is left alone", async t => {
  const state = await mkdtemp(join(tmpdir(), "rasterplay-defaults-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const path = join(state, "default-versions.json");
  await writeFile(path, "{broken");
  t.mock.method(console, "warn", () => {});
  const { send, ids } = await start(t, state);
  assert.equal((await send({ system: "amiga", id: id("a"), on: true })).status, 404);
  assert.deepEqual(ids(), []);
  assert.equal(await readFile(path, "utf8"), "{broken");
});
