import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const demo = join(root, "demo/replay.dsk");
const scanScript = join(root, "scan.mjs");
const serveScript = join(root, "serve.mjs");

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "replay-library-"));
  const library = join(dir, "disks");
  mkdirSync(library);
  return { dir, library, index: join(dir, "index.json") };
}

function runScan(env, system) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(
      process.execPath,
      [scanScript, ...(system ? [system] : [])],
      {
        cwd: root,
        env: { ...process.env, ...env },
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (part) => (stdout += part));
    child.stderr.setEncoding("utf8").on("data", (part) => (stderr += part));
    child.once("error", reject);
    child.once("close", (code) => resolveRun({ code, stdout, stderr }));
  });
}

async function startServer(env) {
  const child = spawn(process.execPath, [serveScript], {
    cwd: root,
    env: {
      ...process.env,
      REPLAY_CPC_DIR: "",
      REPLAY_CPC_INDEX: "",
      ...env,
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let errors = "";
  child.stdout.setEncoding("utf8").on("data", (part) => (output += part));
  child.stderr.setEncoding("utf8").on("data", (part) => (errors += part));
  try {
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) return { child, base: `http://127.0.0.1:${match[1]}` };
      if (child.exitCode !== null) break;
      await delay(20);
    }
    throw new Error(`server did not report its address: ${output}${errors}`);
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function stopServer(server) {
  if (server.child.exitCode !== null) return;
  server.child.kill();
  await new Promise((resolveStop) => server.child.once("exit", resolveStop));
}

const envFor = ({ library, index }) => ({
  REPLAY_CPC_DIR: library,
  REPLAY_CPC_INDEX: index,
});

const amigaEnvFor = ({ amigaLibrary, amigaIndex }) => ({
  REPLAY_AMIGA_DIR: amigaLibrary,
  REPLAY_AMIGA_INDEX: amigaIndex,
});

test("scanner and local API index CPC media safely and serve it offline", async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.dir, { recursive: true, force: true }));

  const disk = join(f.library, "Replay.DsK");
  copyFileSync(demo, disk);
  writeFileSync(join(f.library, "tape.CDT"), Buffer.from("tape fixture"));
  writeFileSync(join(f.library, "notes.txt"), "ignored");
  const external = join(f.dir, "outside.dsk");
  copyFileSync(demo, external);
  symlinkSync(external, join(f.library, "linked.dsk"));

  const scan = await runScan(envFor(f));
  assert.equal(scan.code, 0, scan.stderr);
  assert.ok(existsSync(f.index), "successful scan writes an index");

  const server = await startServer(envFor(f));
  t.after(() => stopServer(server));
  const request = (path, init) => fetch(server.base + path, init);

  const response = await request("/api/cpc?offset=0&limit=30");
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.scannedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(typeof result.durationMs, "number");
  assert.equal(result.files, 2);
  assert.equal(result.disks, 1);
  assert.equal(result.formats.dsk, 1);
  assert.equal(result.formats.cdt, 1);
  assert.equal(result.total, 1, "default filter lists disks");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].name, "Replay.DsK");
  assert.equal(result.items[0].format, "dsk");
  assert.equal(typeof result.items[0].playable, "boolean");
  assert.match(result.items[0].id, /^[a-f0-9]{32}$/);
  const id = result.items[0].id;

  const all = await (
    await request("/api/cpc?filter=all&offset=0&limit=30")
  ).json();
  assert.equal(all.total, 2);
  assert.deepEqual(all.items.map((item) => item.format).sort(), ["cdt", "dsk"]);
  assert.equal(
    (await (await request(`/api/cpc?filter=disks&ids=${id}`)).json()).items[0]
      .id,
    id,
  );
  assert.deepEqual(
    (await (await request("/api/cpc?filter=all&ids=")).json()).items,
    [],
  );
  assert.equal(
    (await (await request("/api/cpc?q=rePLAY&filter=all")).json()).total,
    1,
  );
  assert.equal(
    (await (await request("/api/cpc?filter=all&offset=1&limit=1")).json()).items
      .length,
    1,
  );

  const bytes = await request(`/api/cpc/disk/${id}`);
  assert.equal(bytes.status, 200);
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), readFileSync(demo));
  assert.equal((await request("/api/cpc/disk/../../outside.dsk")).status, 404);
  assert.equal((await request("/api/cpc/disk/not-an-id")).status, 404);
  assert.equal((await request("/api/cpc?filter=all&ids=x,y")).status, 400);
  assert.equal((await request("/api/cpc", { method: "POST" })).status, 404);

  // CPCE and CNGSOFT write "MV - CPC Disk-File" without "EMU".
  const cpce = Buffer.from(readFileSync(demo));
  cpce.fill(0, 0, 48);
  cpce.write("MV - CPC Disk-File\r\nCPCE 1.94 for ** CPCRULEZ **", "latin1");
  writeFileSync(disk, cpce);
  const cpceDisk = await request(`/api/cpc/disk/${id}`);
  assert.equal(cpceDisk.status, 200);
  assert.deepEqual(Buffer.from(await cpceDisk.arrayBuffer()), cpce);
  cpce.write("MV - CPX", "latin1");
  writeFileSync(disk, cpce);
  assert.equal((await request(`/api/cpc/disk/${id}`)).status, 422);

  // The CPC endpoint must distinguish a real two-sided disk from a
  // truncated or oversized file with the same signature.
  const side = readFileSync(demo);
  const tracks = [];
  for (let offset = 256; offset < side.length; offset += 4864) {
    const track = side.subarray(offset, offset + 4864);
    const back = Buffer.from(track);
    back[17] = 1;
    for (let j = 0; j < 9; ++j) back[25 + 8 * j] = 1;
    tracks.push(track, back);
  }
  const both = Buffer.concat([side.subarray(0, 256), ...tracks]);
  both[49] = 2;
  writeFileSync(disk, both);
  const larger = await request(`/api/cpc/disk/${id}`);
  assert.equal(larger.status, 200);
  assert.deepEqual(Buffer.from(await larger.arrayBuffer()), both);
  writeFileSync(disk, both.subarray(0, -1));
  assert.equal((await request(`/api/cpc/disk/${id}`)).status, 422);
  writeFileSync(disk, Buffer.concat([both, Buffer.alloc(512 * 1024)]));
  assert.equal((await request(`/api/cpc/disk/${id}`)).status, 422);

  // Replacing a scanned regular file with a symlink must not expose its target.
  rmSync(disk);
  symlinkSync(external, disk);
  assert.ok([422, 503].includes((await request(`/api/cpc/disk/${id}`)).status));

  const prior = readFileSync(f.index);
  rmSync(f.library, { recursive: true });
  assert.notEqual((await runScan(envFor(f))).code, 0, "unmounted scan fails");
  assert.deepEqual(readFileSync(f.index), prior);
  mkdirSync(f.library);
  const failed = await runScan(envFor(f));
  assert.notEqual(failed.code, 0, "empty scan fails");
  assert.deepEqual(
    readFileSync(f.index),
    prior,
    "failed scan preserves prior index",
  );
});

test("IDs remain stable across rescans, parent symlinks are refused, and unconfigured API is not found", async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.dir, { recursive: true, force: true }));
  copyFileSync(demo, join(f.library, "one.dsk"));
  assert.equal((await runScan(envFor(f))).code, 0);
  const server = await startServer(envFor(f));
  t.after(() => stopServer(server));
  const firstPage = await (await fetch(server.base + "/api/cpc")).json();
  const firstId = firstPage.items[0].id;
  const nested = join(f.library, "nested");
  mkdirSync(nested);
  copyFileSync(demo, join(nested, "two.dsk"));
  assert.equal((await runScan(envFor(f))).code, 0);
  const secondPage = await (
    await fetch(server.base + "/api/cpc?filter=all")
  ).json();
  assert.equal(secondPage.total, 2);
  assert.equal(
    secondPage.items.find((item) => item.name === "one.dsk").id,
    firstId,
  );

  const nestedItem = secondPage.items.find((item) => item.name === "two.dsk");
  const outsideDir = join(f.dir, "outside");
  mkdirSync(outsideDir);
  copyFileSync(demo, join(outsideDir, "two.dsk"));
  rmSync(nested, { recursive: true });
  symlinkSync(outsideDir, nested);
  assert.ok(
    [422, 503].includes(
      (await fetch(server.base + `/api/cpc/disk/${nestedItem.id}`)).status,
    ),
  );

  const unconfigured = await startServer({});
  t.after(() => stopServer(unconfigured));
  assert.equal((await fetch(unconfigured.base + "/api/cpc")).status, 404);
  assert.equal(
    (
      await fetch(
        unconfigured.base + "/api/cpc/disk/00000000000000000000000000000000",
      )
    ).status,
    404,
  );
});

test("Amiga scanner validates disk reads, keeps indexes independent, and groups exact disk sets", async (t) => {
  const f = fixture();
  t.after(() => rmSync(f.dir, { recursive: true, force: true }));
  f.amigaLibrary = join(f.dir, "amiga");
  f.amigaIndex = join(f.dir, "amiga-index.json");
  mkdirSync(f.amigaLibrary);
  const rawAdf = (size = 901120) => {
    const data = Buffer.alloc(size);
    data.write("DOS\0", 0, "binary");
    return data;
  };
  const add = (name, data) => writeFileSync(join(f.amigaLibrary, name), data);
  add("Example (Disk 1 of 2).ADF", rawAdf());
  add("Example (Disk 2 of 2).adf", rawAdf());
  add("Example (Disk 1 of 2) [a].adf", rawAdf());
  add("Example (Disk 2 of 2) [a].adf", rawAdf());
  add("Example (Disk 1 of 2) (English).adf", rawAdf());
  add("Example (Disk 2 of 2) (English).adf", rawAdf());
  add("broken.dms", Buffer.from("not a DMS image"));
  add("broken.hdf", Buffer.from("not an HDF image"));
  add("oversized.adf", rawAdf(2 * 1024 * 1024));
  for (const ignored of ["ignored.rom", "ignored.key", "ignored.dsk"])
    add(ignored, Buffer.from("ignored"));

  assert.equal(
    (await runScan(amigaEnvFor(f), "amiga")).code,
    0,
    "Amiga scan accepts all supported extensions",
  );
  const cpc = fixture();
  t.after(() => rmSync(cpc.dir, { recursive: true, force: true }));
  copyFileSync(demo, join(cpc.library, "demo.dsk"));
  assert.equal((await runScan(envFor(cpc))).code, 0);
  const server = await startServer({ ...envFor(cpc), ...amigaEnvFor(f) });
  t.after(() => stopServer(server));
  const getJson = async (path) => {
    const response = await fetch(server.base + path);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  assert.deepEqual(await getJson("/api/systems"), ["cpc", "amiga"]);
  const amiga = await getJson("/api/amiga?filter=all");
  assert.equal(amiga.files, 9);
  assert.equal(amiga.formats.adf, 7);
  assert.equal(amiga.formats.dms, 1);
  assert.equal(amiga.formats.hdf, 1);
  const baseDisks = amiga.items.filter((item) =>
    item.name.startsWith("Example "),
  );
  const basePair = baseDisks
    .filter(
      (item) => !item.name.includes("[a]") && !item.name.includes("English"),
    )
    .map((item) => item.set);
  assert.equal(basePair.length, 2);
  assert.ok(basePair.every((set) => set.length === 2));
  assert.deepEqual(basePair[0], basePair[1]);
  assert.deepEqual(
    basePair[0].map((disk) => disk.number),
    [1, 2],
  );
  const variants = [
    baseDisks.filter((item) => item.name.includes("[a]")),
    baseDisks.filter((item) => item.name.includes("English")),
  ];
  for (const group of variants) {
    assert.equal(group.length, 2);
    assert.deepEqual(group[0].set, group[1].set);
    assert.notDeepEqual(group[0].set, basePair[0]);
  }

  const adfId = amiga.items.find(
    (item) => item.name === "Example (Disk 1 of 2).ADF",
  ).id;
  const cpcDisk = await fetch(server.base + `/api/cpc/disk/${adfId}`);
  assert.equal(cpcDisk.status, 404, "an Amiga ID cannot be read through CPC");
  for (const name of ["broken.dms", "broken.hdf", "oversized.adf"]) {
    const item = amiga.items.find((entry) => entry.name === name);
    assert.ok(item, `indexed ${name}`);
    assert.equal(
      (await fetch(server.base + `/api/amiga/disk/${item.id}`)).status,
      422,
      `rejects invalid ${name}`,
    );
  }

  // The Amiga API remains usable when the separate CPC index is corrupt.
  writeFileSync(cpc.index, "broken index");
  assert.deepEqual(await getJson("/api/systems"), ["cpc", "amiga"]);
  assert.equal((await getJson("/api/amiga?filter=all")).files, 9);
});
