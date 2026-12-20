import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { deflateRawSync, crc32 } from "node:zlib";
import { randomBytes } from "node:crypto";
import { cores, emulatorSystems, validRom } from "../app/systems.mjs";
import { zipSingle } from "../app/zip.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

// Build a small ZIP: entries are [name, bytes, deflate?].
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data, deflate = true] of entries) {
    const body = deflate ? deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(deflate ? 8 : 0, 8);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(head, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += head.length + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const sfc = randomBytes(4096);
const n64 = Buffer.concat([Buffer.from([0x80, 0x37, 0x12, 0x40]), Buffer.alloc(4092)]);

test("validRom checks signatures and size limits", () => {
  const nes = Buffer.concat([Buffer.from("NES\x1a"), Buffer.alloc(1024)]);
  assert.ok(validRom("nes", "nes", nes));
  assert.ok(!validRom("nes", "nes", Buffer.alloc(1028)));
  assert.ok(validRom("n64", "z64", n64));
  assert.ok(!validRom("n64", "z64", Buffer.alloc(4096)));
  const wad = Buffer.concat([Buffer.from("IWAD"), Buffer.alloc(1024)]);
  assert.ok(validRom("doom", "wad", wad));
  assert.ok(!validRom("doom", "wad", Buffer.alloc(1028)));
  assert.ok(!validRom("snes", "sfc", Buffer.alloc(100)), "too short");
  assert.ok(!validRom("snes", "nes", sfc), "wrong extension");
  assert.ok(!validRom("gba", "gba", Buffer.alloc(33 * 1024 * 1024)), "too large");
  assert.ok(!validRom("unknown", "sfc", sfc));
  for (const info of emulatorSystems.values())
    assert.ok(info.extensions.length && info.maxBytes > 0, info.id);
});

test("zipSingle extracts one matching entry and refuses ambiguous archives", async () => {
  const one = await zipSingle(
    zip([["readme.txt", Buffer.from("hi")], ["Game (U).SFC", sfc]]),
    ["sfc", "smc"],
    1 << 20,
  );
  assert.equal(one.format, "sfc");
  assert.deepEqual(Buffer.from(one.bytes), sfc);
  const stored = await zipSingle(zip([["g.smc", sfc, false]]), ["smc"], 1 << 20);
  assert.deepEqual(Buffer.from(stored.bytes), sfc);
  await assert.rejects(
    zipSingle(zip([["a.sfc", sfc], ["b.sfc", sfc]]), ["sfc"], 1 << 20),
    /more than one/,
  );
  await assert.rejects(zipSingle(zip([["a.txt", sfc]]), ["sfc"], 1 << 20), /no game/);
  await assert.rejects(zipSingle(zip([["a.sfc", sfc]]), ["sfc"], 100), /too large/);
  await assert.rejects(zipSingle(Buffer.alloc(64), ["sfc"], 1 << 20), /Not a ZIP/);
});

function run(script, args, env) {
  return spawn(process.execPath, [join(root, script), ...args], {
    cwd: root,
    env: { ...process.env, REPLAY_CPC_DIR: "", REPLAY_CPC_INDEX: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

test("cartridge libraries scan, unzip on read and refuse invalid files", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "replay-systems-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {};
  for (const id of ["snes", "n64"]) {
    mkdirSync(join(dir, id));
    env["REPLAY_" + id.toUpperCase() + "_DIR"] = join(dir, id);
    env["REPLAY_" + id.toUpperCase() + "_INDEX"] = join(dir, id + ".json");
  }
  writeFileSync(join(dir, "snes", "Zipped Game (U).zip"), zip([["x.sfc", sfc]]));
  writeFileSync(join(dir, "snes", "Two Games.zip"), zip([["a.sfc", sfc], ["b.sfc", sfc]]));
  writeFileSync(join(dir, "snes", "Plain.smc"), sfc);
  writeFileSync(join(dir, "snes", "notes.txt"), "ignored");
  writeFileSync(join(dir, "n64", "Good (U).z64"), n64);
  writeFileSync(join(dir, "n64", "Bad (U).z64"), Buffer.alloc(4096));
  for (const id of ["snes", "n64"]) {
    const scan = run("scan.mjs", [id], env);
    const code = await new Promise((r) => scan.once("close", r));
    assert.equal(code, 0, id + " scan");
  }
  const server = run("serve.mjs", [], { ...env, PORT: "0" });
  t.after(() => server.kill());
  let out = "";
  server.stdout.setEncoding("utf8").on("data", (part) => (out += part));
  let base;
  for (let i = 0; i < 250 && !base; i++) {
    base = out.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    await delay(20);
  }
  assert.ok(base, "server started");
  assert.deepEqual(await (await fetch(base + "/api/systems")).json(), ["snes", "n64"]);
  const list = async (id) =>
    (await (await fetch(base + "/api/" + id + "?filter=all&limit=100")).json()).items;
  const snes = await list("snes");
  assert.deepEqual(
    snes.map((item) => item.name).sort(),
    ["Plain.smc", "Two Games.zip", "Zipped Game (U).zip"],
  );
  const get = (id, item) => fetch(base + "/api/" + id + "/disk/" + item.id);
  const zipped = await get("snes", snes.find((item) => item.name.startsWith("Zipped")));
  assert.equal(zipped.status, 200);
  assert.equal(zipped.headers.get("x-rom-format"), "sfc");
  assert.deepEqual(Buffer.from(await zipped.arrayBuffer()), sfc);
  const plain = await get("snes", snes.find((item) => item.name === "Plain.smc"));
  assert.equal(plain.headers.get("x-rom-format"), "smc");
  assert.equal((await get("snes", snes.find((item) => item.name.startsWith("Two")))).status, 422);
  const n64s = await list("n64");
  assert.equal((await get("n64", n64s.find((item) => item.name.startsWith("Good")))).status, 200);
  assert.equal((await get("n64", n64s.find((item) => item.name.startsWith("Bad")))).status, 422);
  // Player assets for every core are served from the local allowlist.
  const installed = await (await fetch(base + "/api/cores")).json();
  const expected = cores.filter(core => existsSync(join(root, "vendor/ejs/cores", core))
    || existsSync(join(root, "vendor/ejs/extra", core)));
  assert.deepEqual(installed, expected);
  for (const core of installed)
    for (const file of ["core.js", "core.wasm", "core.json", "build.json", "license.txt"])
      assert.equal(
        (await fetch(base + "/cores/" + core + "/" + file)).status,
        200,
        core + "/" + file,
      );
  assert.equal((await fetch(base + "/emu")).status, 200);
  assert.equal((await fetch(base + "/cores/prboom/prboom.wad")).status, 200);
});

test("every core has exactly one pinned base or optional download", () => {
  const runtime = readFileSync(join(root, "tools/runtime.sha256"), "utf8");
  const base = Array.from(runtime.matchAll(/^([0-9a-f]{64})  https:\/\/cdn\.emulatorjs\.org\/nightly\/data\/cores\/([a-z0-9_]+)-legacy-wasm\.data$/gm),
    match => match[2]);
  const manifest = readFileSync(join(root, "tools/extra.sha256"), "utf8").trim().split("\n");
  const downloads = manifest.map(line => {
    assert.match(line, /^[0-9a-f]{64}  [a-z0-9_-]+\.(data|zip)$/);
    return line.split("  ")[1];
  });
  const optional = downloads.filter(name => name.endsWith(".data")).map(name => name.split("-")[0]);
  assert.deepEqual([...base, ...optional].sort(), [...cores, "puae"].sort());
  assert.ok(downloads.includes("ppsspp-assets.zip"));
});

test("new library formats stream intact and have the correct game type", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "replay-expand-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {};
  const archive = zip([["a.u1", randomBytes(512)], ["a.u2", randomBytes(512)]]);
  const chd = Buffer.concat([Buffer.from("MComprHD"), randomBytes(1024)]);
  const examples = [
    ["arcade", "test.zip", archive], ["mame", "test.zip", archive],
    ["dos", "tiny.com", Buffer.from([0xeb, 0xfe])], ["dos", "game.dosz", archive],
    ["psx", "test.chd", chd], ["psx", "bad.chd", randomBytes(1024)],
    ["nds", "game.nds", randomBytes(4096)], ["3ds", "test.3dsx", Buffer.concat([Buffer.from("3DSX"), randomBytes(1024)])],
  ];
  const ids = new Set(examples.map(([id]) => id));
  for (const id of ids) {
    const key = "REPLAY_" + id.toUpperCase();
    mkdirSync(join(dir, id));
    env[key + "_DIR"] = join(dir, id);
    env[key + "_INDEX"] = join(dir, id + ".json");
  }
  for (const [id, name, bytes] of examples)
    writeFileSync(join(dir, id, name), bytes);
  for (const id of ids) {
    const scan = run("scan.mjs", [id], env);
    assert.equal(await new Promise(r => scan.once("close", r)), 0, id);
  }
  const server = run("serve.mjs", [], { ...env, PORT: "0" });
  t.after(() => server.kill());
  const base = await new Promise(resolve => server.stdout.once("data", data =>
    resolve(data.toString().trim().split(" ").pop())));
  const home = await fetch(base);
  assert.equal(home.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(home.headers.get("cross-origin-embedder-policy"), "require-corp");
  for (const [id, name, bytes] of examples) {
    const url = new URL("api/" + id, base).href;
    const {items} = await (await fetch(url)).json();
    const item = items.find(game => game.name === name);
    assert.ok(item?.playable, name);
    const response = await fetch(url + "/disk/" + item.id);
    if (name === "bad.chd") {
      assert.equal(response.status, 422);
      continue;
    }
    assert.equal(response.headers.get("x-rom-format"), name.split(".").pop());
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
});
