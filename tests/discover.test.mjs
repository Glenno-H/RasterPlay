import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { discoverApi } from "../discover.mjs";
import { wikidataLookup } from "../discover-wikidata.mjs";

const make = (letter, name, year, genre, region) => {
  const id = letter.repeat(32);
  return [id, { item: { id, name, year, genre, region, folder: "", format: "dsk", playable: true }, search: name }];
};
const star = make("a", "Star Drive (1994) (Europe).dsk", "1994", "Shooter", "Europe");
const port = make("b", "Star Drive (1994) (Japan).dsk", "1994", "Shooter", "Japan");
const hills = make("c", "Quiet Hills (1989).dsk", "1989", "Adventure", "");
const ref = "cpc:" + star[0];

test("details, timeline, themed picks, and administrator metadata import share the library", async t => {
  const state = await mkdtemp(join(tmpdir(), "rasterplay-discover-"));
  const library = { entries: new Map([star, port, hills]), info: { files: 3 } };
  const readers = new Map([["cpc", true]]);
  const authorize = req => req.headers.cookie === "rp_library=admin";
  const lookups = [];
  const lookup = (title) => {
    lookups.push(title);
    return [{ title, year: "1994", source: "https://www.wikidata.org/wiki/Q1" }];
  };
  const handler = discoverApi({ state, readers, readLibrary: async () => library, authorize, lookup });
  const server = createServer(async (req, res) => {
    if (!await handler(req, res)) res.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(state, { recursive: true, force: true });
  });
  const get = async (params) => {
    const response = await fetch(root + "/api/discover?" + new URLSearchParams(params));
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = (games, options = {}) => fetch(root + "/api/manage/discover", {
    method: "POST", body: JSON.stringify({ version: 1, games }),
    headers: { "Content-Type": "application/json", Origin: root, Cookie: "rp_library=admin", ...options },
  });

  const details = () => get({ action: "details", system: "cpc", id: star[0] });
  assert.equal((await details()).versionTotal, 2);
  assert.equal((await get({ action: "catalogue", region: "Japan" })).items[0].id, port[0]);
  // A new default version shows straight away, although the listing is cached.
  const leading = async () => (await get({ action: "catalogue", genre: "Shooter" })).items[0].id;
  const usual = await leading();
  assert.equal(await leading(), usual);
  const other = usual === star[0] ? port[0] : star[0];
  library.defaults = { ids: new Set([other]), revision: 1 };
  assert.equal(await leading(), other);
  delete library.defaults;
  assert.equal(await leading(), usual);
  const hardware = (await get({ action: "hardware" })).entries;
  assert.equal(hardware.find(entry => entry.system === "cpc").year, 1984);
  assert.deepEqual(hardware.map(entry => entry.year), hardware.map(entry => entry.year).sort());
  assert.deepEqual((await get({ action: "timeline" })).years, [
    { year: "1989", count: 1 }, { year: "1994", count: 1 },
  ]);
  assert.equal((await get({ action: "surprise", decade: "1980" })).item.id, hills[0]);
  assert.equal((await get({ action: "surprise", genre: "Shooter", exclude: "cpc:" + port[0] })).item, null);

  assert.equal((await post({ [ref]: { developer: "Example" } }, { Cookie: "" })).status, 403);
  assert.equal((await post({ [ref]: { developer: "Example" } }, { Origin: "http://elsewhere.test" })).status, 403);
  assert.equal((await post({ [ref]: { developer: "Example" }, ["cpc:" + "d".repeat(32)]: {} })).status, 400);
  assert.equal((await details()).item.developer, undefined);
  const [first, second] = await Promise.all([
    post({ [ref]: { title: "Star Drive Enhanced", year: "1997", developer: "Example",
      description: "A shooting game.", players: "1–4 players" } }),
    post({ ["cpc:" + hills[0]]: { year: "1987" } }),
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal((await details()).item.developer, "Example");
  assert.equal((await get({ action: "catalogue", after: "1995" })).items[0].title, "Star Drive Enhanced");
  assert.equal((await get({ action: "catalogue", players: "4" })).items[0].title, "Star Drive Enhanced");
  assert.equal((await get({ action: "catalogue", players: "solo" })).total, 0);
  assert.equal((await get({ action: "surprise", omitSystems: "cpc" })).item, null);
  assert.equal((await get({ action: "surprise", gems: "1" })).item.title, "Star Drive Enhanced");
  assert.deepEqual((await get({ action: "download" })).games[ref],
    { title: "Star Drive Enhanced", year: "1997", developer: "Example",
      description: "A shooting game.", players: "1–4 players" });
  assert.deepEqual((await get({ action: "timeline" })).years.map(row => row.year), ["1987", "1997"]);
  assert.equal((await post({ [ref]: null })).status, 200);
  assert.equal((await details()).item.year, "1994");
  const lookupRequest = cookie => fetch(root + "/api/manage/discover", {
    method: "POST", body: JSON.stringify({ lookup: " Star Drive " }),
    headers: { "Content-Type": "application/json", Origin: root, Cookie: cookie },
  });
  assert.equal((await lookupRequest("")).status, 403);
  assert.deepEqual(lookups, []);
  const response = await lookupRequest("rp_library=admin");
  assert.equal((await response.json()).candidates[0].year, "1994");
  assert.deepEqual(lookups, ["Star Drive"]);
  assert.equal((await lookupRequest("rp_library=admin")).status, 429);
  assert.equal((await details()).item.source, undefined);

  const previous = process.env.REPLAY_PUBLIC_ORIGIN;
  process.env.REPLAY_PUBLIC_ORIGIN = "https://play.example.test";
  try {
    assert.equal((await post({ [ref]: { developer: "Example" } })).status, 403);
    assert.equal((await post({ [ref]: { developer: "Example" } },
      { Origin: process.env.REPLAY_PUBLIC_ORIGIN })).status, 200);
  } finally {
    if (previous === undefined) delete process.env.REPLAY_PUBLIC_ORIGIN;
    else process.env.REPLAY_PUBLIC_ORIGIN = previous;
  }
});

test("Wikidata lookup retains reviewable game candidates and skips non-games", async () => {
  const work = { rank: "normal", mainsnak: { datavalue: { value: { id: "Q7889" } } } };
  const year = (year, precision = 11) => ({
    rank: "normal", mainsnak: { datavalue: { value: { time: "+" + year + "-02-01", precision } } },
  });
  const fetcher = async url => {
    const action = new URL(url).searchParams.get("action");
    if (action === "wbsearchentities") return Response.json({ search: [{ id: "Q11" }, { id: "Q33" }] });
    return Response.json({ entities: {
      Q11: {
        labels: { en: { value: "Space test" } }, descriptions: { en: { value: "1993 test game" } },
        claims: { P31: [work], P577: [year(1980, 8), year(1993), year(1998)] },
      },
      Q33: { labels: { en: { value: "Space test magazine" } } },
    } });
  };
  assert.deepEqual(await wikidataLookup("Space test", fetcher), [{
    title: "Space test", description: "1993 test game", year: "1993", source: "https://www.wikidata.org/wiki/Q11",
  }]);
});
