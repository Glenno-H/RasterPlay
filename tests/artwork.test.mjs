import { test } from "node:test";
import assert from "node:assert/strict";
import { gameTitle, gameYear } from "../app/artwork.mjs";

test("display titles and years keep original names and avoid empty titles", () => {
  const disk = { name: "Great_Game, The (1992)(Example)[a].adf" };
  assert.equal(gameTitle(disk), "The Great Game");
  assert.equal(gameYear(disk), "1992");
  assert.equal(gameTitle({ name: "(Uncatalogued).dsk" }), "(Uncatalogued)");
  assert.equal(gameTitle({ name: "Out_Run.dsk.gz" }), "Out Run");
  assert.equal(gameTitle({ name: "<b>.dsk" }), "<b>");
  assert.equal(gameYear({ name: "1942 (198x).dsk" }), "");
});

import { attachArtwork, digest, imageType } from "../artwork-cache.mjs";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("artwork is restricted to the configured system, known games and verified content", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "replay-art-"));
  const previous = process.env.REPLAY_CPC_ART;
  t.after(async () => {
    if (previous === undefined) delete process.env.REPLAY_CPC_ART;
    else process.env.REPLAY_CPC_ART = previous;
    await rm(root, { recursive: true, force: true });
  });
  process.env.REPLAY_CPC_ART = root;
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const hash = digest(pixel);
  const invalid = digest(Buffer.from("<html>"));
  const other = digest(Buffer.from("unmapped"));
  const id = "1".repeat(32);
  const entries = new Map([[id, { item: { id } }]]);
  const items = {
    [id]: { cover: hash, screen: invalid, extra: "../../private" },
    unused: { cover: other },
  };
  const manifest = (system) =>
    writeFile(join(root, "index.json"), JSON.stringify({ system, items }));
  await manifest("amiga");
  assert.equal(await attachArtwork("cpc", entries), undefined);
  await manifest("cpc");
  await writeFile(join(root, hash), pixel);
  await writeFile(join(root, invalid), "<html>");
  const load = await attachArtwork("cpc", entries);
  assert.deepEqual(entries.get(id).item.art, { cover: hash, screen: invalid });
  assert.deepEqual(await load(hash), { type: "image/png", bytes: pixel });
  assert.equal(await load(invalid), undefined);
  assert.equal(await load(other), undefined);
  assert.equal(await load("../private"), undefined);
  assert.equal(imageType(Buffer.from("<svg>")), null);
  await writeFile(join(root, hash), Buffer.concat([pixel, pixel]));
  assert.equal(await load(hash), undefined);
  await rm(join(root, hash));
  await symlink(join(root, "index.json"), join(root, hash));
  await assert.rejects(() => load(hash), { code: "ELOOP" });
});

import { mkdir, readFile } from "node:fs/promises";
import { importArt } from "../import-art.mjs";
import { localServer } from "../serve.mjs";

test("a read-only artwork import links variants and serves only matching assets", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "replay-import-"));
  const dir = join(base, "shots"),
    cache = join(base, "local"),
    index = join(base, "games.json");
  const old = { ...process.env };
  const serverEnv = {
    REPLAY_CPC_DIR: join(base, "games"),
    REPLAY_CPC_INDEX: index,
    REPLAY_CPC_ART: cache,
  };
  Object.assign(process.env, serverEnv);
  t.after(async () => {
    for (const key of Object.keys(serverEnv))
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    await rm(base, { recursive: true, force: true });
  });
  await mkdir(dir);
  await mkdir(join(dir, "A"));
  await writeFile(
    index,
    JSON.stringify({
      system: "cpc",
      root: serverEnv.REPLAY_CPC_DIR,
      paths: [
        "a/Alpha (1988).dsk",
        "b/Alpha [a].dsk",
        "Beta.dsk",
        "Private.dsk",
      ],
    }),
  );
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await writeFile(join(dir, "A", "ALPHA.png"), pixel);
  await writeFile(
    join(dir, "Beta.jpg"),
    "Not a picture in spite of the file extension",
  );
  await symlink(join(dir, "A", "ALPHA.png"), join(dir, "Private.png"));
  await assert.rejects(() => importArt(index, join(dir, "write"), dir));
  const result = await importArt(index, cache, dir);
  assert.equal(result.files, 2);
  assert.equal(result.images, 1);
  await assert.rejects(() => importArt(index, cache, dir), { code: "EEXIST" });
  await rm(dir, { recursive: true });
  const server = localServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const endpoint = "http://127.0.0.1:" + server.address().port + "/api/cpc";
  const stats = await (await fetch(endpoint + "/summary")).json();
  assert.deepEqual(stats, {
    files: 4,
    disks: 4,
    formats: { dsk: 4 },
    artwork: { matched: 2, screens: 2, covers: 0 },
  });
  assert.equal(
    (
      await fetch(endpoint + "/summary", {
        headers: { "sec-fetch-site": "cross-site" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await fetch(endpoint + "/summary", { method: "POST" })).status,
    404,
  );
  const { items } = await (await fetch(endpoint)).json();
  assert.deepEqual(
    items.map((i) => i.art?.screen),
    [digest(pixel), digest(pixel), undefined, undefined],
  );
  const url = endpoint + "/art/" + items[0].art.screen;
  const response = await fetch(url);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pixel);
  assert.equal(
    (await fetch(url, { headers: { "sec-fetch-site": "cross-site" } })).status,
    403,
  );
  assert.equal((await fetch(endpoint + "/art/" + digest("other"))).status, 404);
  assert.equal((await fetch(endpoint + "/art/index.json")).status, 404);
});

test("GameBase pairs one cover and the first screen, skipping collisions and short titles", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "replay-gb-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const index = join(root, "cpc.json"),
    output = join(root, "cache"),
    source = join(root, "Pictures");
  await mkdir(source);
  await writeFile(
    index,
    JSON.stringify({
      system: "cpc",
      paths: [
        "Chase HQ (2 Buttons).dsk",
        "Alpha.dsk",
        "Demo.dsk",
        "Uridium (1987).dsk",
      ],
    }),
  );
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const bytes = (name) => Buffer.concat([pixel, Buffer.from(name)]);
  for (const name of [
    "Chase H.Q. (E)",
    "Chase H.Q. (E)_2",
    "Chase H.Q. (E)_1",
    "Alpha (E)",
    "Alpha (F)",
    "Demo (E)",
    "Uridium (E)_1",
  ])
    await writeFile(join(source, name + ".png"), bytes(name));
  const result = await importArt(index, output, source, "--gamebase");
  assert.equal(result.files, 2);
  assert.equal(result.gamebase.screen, 2);
  assert.equal(result.gamebase.cover, 1);
  const { items } = JSON.parse(
    await readFile(join(output, "index.json"), "utf8"),
  );
  assert.deepEqual(items[digest("Chase HQ (2 Buttons).dsk").slice(0, 32)], {
    screen: digest(bytes("Chase H.Q. (E)_1")),
    cover: digest(bytes("Chase H.Q. (E)")),
  });
});

test("extra system artwork uses the same system-specific IDs as the library", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "rasterplay-art-ds-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const shots = join(base, "shots");
  const index = join(base, "games.json");
  const cache = join(base, "cache");
  await mkdir(shots);
  await writeFile(index, JSON.stringify({system: "nds", paths: ["Demo.nds"]}));
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  await writeFile(join(shots, "Demo.png"), png);
  await importArt(index, cache, shots);
  const {items} = JSON.parse(await readFile(join(cache, "index.json")));
  assert.deepEqual(items, { [digest("nds/Demo.nds").slice(0, 32)]: { screen: digest(png) } });
});
