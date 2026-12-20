import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { programs, command, autoStart } from "../app/disk.mjs";

const original = readFileSync(new URL("../demo/replay.dsk", import.meta.url));
const copy = () => new Uint8Array(original);
function extendedDemo() {
  const d = copy();
  d.set(Buffer.from("EXTENDED CPC DSK File\r\nDisk-Info\r\n"));
  d.fill(19, 52, 92);
  for (let tr = 0; tr < 40; tr++)
    for (let i = 0; i < 9; i++) d[256 + 4864 * tr + 24 + 8 * i + 7] = 2;
  return d;
}
// Synthetic SYSTEM disk with the same sector geometry as Le 5ème Axe.
// Track one starts with a 1 KiB sector, so the directory is 512 bytes
// further into the image than a fixed-stride reader would expect.
function mixedSystemDisk(longTrack = 1) {
  const d = extendedDemo();
  d[48] = 42;
  const stride = 4864;
  for (let track = 0; track < 40; track++)
    for (let i = 0; i < 9; i++) d[256 + stride * track + 26 + 8 * i] -= 128;
  d.fill(0xe5, 512, 2560);
  const dir = 512 + 2 * stride;
  d.fill(0xe5, dir, dir + 2048);
  for (const [i, name] of [
    "JEU     BIN",
    "AXE     BIN",
    "SCROLL  BIN",
  ].entries()) {
    const start = dir + i * 32;
    d.fill(0, start, start + 32);
    d.set(Buffer.from(name), start + 1);
  }
  const sector = 256 + stride * longTrack + 24;
  d[52 + longTrack] = 21;
  d[sector + 3] = 3;
  d[sector + 7] = 4;
  const split = 256 + stride * longTrack + 256 + 512;
  const image = new Uint8Array(d.length + 512);
  image.set(d.subarray(0, split));
  image.set(d.subarray(split), split + 512);
  return image;
}
test("reads the directory past a mixed-size SYSTEM track and chooses the correct loader", () => {
  const names = programs(mixedSystemDisk());
  assert.deepEqual(names, ["AXE.BIN", "JEU.BIN", "SCROLL.BIN"]);
  assert.equal(autoStart(names), "JEU.BIN");
  assert.equal(autoStart(["JEU.BIN", "OTHER.BIN"]), null);
  assert.equal(autoStart([...names, "ANOTHER.BIN"]), null);
});
test("checks sector codes, total track bytes and directory lengths separately", () => {
  const d = mixedSystemDisk();
  const sector = 256 + 4864 + 24;
  d[sector + 7] = 2;
  assert.throws(() => programs(d), /sector/);
  d[sector + 7] = 4;
  d[53] = 19;
  assert.throws(() => programs(d), /sector/);
  d[53] = 22;
  assert.throws(() => programs(d), /size/);
  assert.throws(() => programs(mixedSystemDisk(2)), /directory sector/);
});
test("a different sector ID range on a later data track does not change the directory", () => {
  const d = extendedDemo();
  for (let i = 0; i < 9; i++) d[256 + 6 * 4864 + 26 + 8 * i] -= 128;
  assert.deepEqual(programs(d), ["REPLAY.BAS"]);
});
// Ten 512-byte sectors (C1-CA) on a data track, as on the 2012 R-Type.
function tenSectorDisk(track = 6) {
  const d = extendedDemo();
  const at = 256 + 4864 * (track + 1);
  const image = new Uint8Array(d.length + 512);
  image.set(d.subarray(0, at));
  image.set(d.subarray(at), at + 512);
  const info = 256 + 4864 * track;
  image[52 + track] = 21;
  image[info + 21] = 10;
  image.set([track, 0, 0xca, 2, 0, 0, 0, 2], info + 24 + 8 * 9);
  return image;
}
test("ten-sector data tracks are read, copy-protected layouts are named", () => {
  assert.deepEqual(programs(tenSectorDisk()), ["REPLAY.BAS"]);
  const protection = /copy protection/;
  // An eleventh sector ID outside the ten-sector range.
  const outside = tenSectorDisk();
  outside[256 + 4864 * 6 + 24 + 8 * 9 + 2] = 0xcb;
  assert.throws(() => programs(outside), protection);
  // Custom sector IDs on a later track (R Type [h2]).
  const custom = extendedDemo();
  for (let i = 0; i < 9; i++) custom[256 + 4864 * 3 + 26 + 8 * i] = i + 1;
  assert.throws(() => programs(custom), protection);
  // Eight sectors on the boot track (Spanish retail release).
  const short = extendedDemo();
  short[256 + 21] = 8;
  assert.throws(() => programs(short), protection);
  // A weak sector stored as three copies (retail dumps).
  const weak = extendedDemo();
  weak[256 + 4864 * 2 + 24 + 8 * 4 + 7] = 6;
  assert.throws(() => programs(weak), protection);
  // A first track outside both AMSDOS formats is not called protection.
  const foreign = extendedDemo();
  for (let i = 0; i < 9; i++) foreign[256 + 26 + 8 * i] = i + 1;
  assert.throws(() => programs(foreign), /AMSDOS DATA or SYSTEM/);
});
test("45-track EDSK with 40 recorded tracks launches DISC ahead of helper binaries", () => {
  const d = extendedDemo();
  d[48] = 45;
  d.set(Buffer.from("DISC       "), 513);
  d[521] |= 128;
  d.copyWithin(544, 512, 544);
  d.set(Buffer.from("KIT128  BIN"), 545);
  const names = programs(d);
  assert.deepEqual(names, ["DISC", "KIT128.BIN"]);
  assert.equal(command(autoStart(names)), 'run"disc\n');
  assert.equal(autoStart([...names, "GAME.BAS"]), null);
  assert.equal(autoStart([...names, "OTHER"]), null);
  d[52 + 44] = 19;
  assert.throws(() => programs(d), /track 44/);
});
test("empty Track-Info blocks must exist, be empty and leave a directory", () => {
  const d = new Uint8Array(original.length + 256);
  d.set(extendedDemo());
  d[48] = 42;
  d[52 + 41] = 1;
  d.set(Buffer.from("Track-Info\r\n"), original.length);
  assert.deepEqual(programs(d), ["REPLAY.BAS"]);
  d[original.length + 21] = 1;
  assert.throws(() => programs(d), /track/);
  d[original.length + 21] = 0;
  assert.throws(() => programs(d.slice(0, -1)), /track/);
  d.fill(0, 52, 94);
  assert.throws(() => programs(d), /directory/);
});
test("side B cannot replace the side A directory or hide an incomplete track", () => {
  const d = extendedDemo();
  d[49] = 2;
  const both = new Uint8Array(d.length + 4864);
  both.set(d.slice(0, 256 + 4864));
  both.set(d.slice(256), 256 + 4864);
  both[52 + 40] = 19;
  both[256 + 4864 + 17] = 1;
  both.set(Buffer.from("SIDE_B  BAS"), 513 + 4864);
  assert.deepEqual(programs(both), ["REPLAY.BAS"]);
  both[52 + 79] = 19;
  assert.throws(() => programs(both), /track/);
});
test("space-padded standard header still requires complete track data", () => {
  const d = copy();
  d.set(Buffer.from("MV - CPCEMU Disk-File".padEnd(34)));
  for (let pos = 256; pos < d.length; pos += 4864)
    d.set(Buffer.from("Track-Info   "), pos);
  assert.deepEqual(programs(d), ["REPLAY.BAS"]);
  d[48] = 45;
  assert.throws(() => programs(d), /track/);
});
test("recognises CPCE and CNGSOFT standard headers with few tracks", () => {
  // CNGSOFT's releases are written by CPCE and keep only the used tracks.
  const d = copy().slice(0, 256 + 8 * 4864);
  d.fill(0, 0, 48);
  d.set(Buffer.from("MV - CPC Disk-File\r\nCPCE 1.94 for ** CPCRULEZ **"));
  d[48] = 8;
  assert.deepEqual(programs(d), ["REPLAY.BAS"]);
  d.set(Buffer.from("MV - CPX"));
  assert.throws(() => programs(d), /uncompressed/);
  const e = extendedDemo();
  e.fill(0, 0, 48);
  e.set(Buffer.from("EXTENDED Disk-File\r\nCPCE 1.91 for WIN32\r\n\x1a"));
  assert.deepEqual(programs(e), ["REPLAY.BAS"]);
});
test("recognises datestamped CPCEMU disks and checks the whole layout", () => {
  const d = copy();
  d.fill(0, 0, 48);
  d.set(Buffer.from("MV - CPCEMU / 29 Jan 97 21:47"));
  d.set(Buffer.from("-URIDIUMBAS"), 513);
  for (const [i, name] of ["URIDIUM1BIN", "URIDIUM2BIN"].entries()) {
    const record = 512 + 32 * (i + 1);
    d.copyWithin(record, 512, 544);
    d.set(Buffer.from(name), record + 1);
  }
  const names = programs(d);
  assert.deepEqual(names, ["-URIDIUM.BAS", "URIDIUM1.BIN", "URIDIUM2.BIN"]);
  assert.equal(command(autoStart(names)), 'run"-uridium.bas\n');
  d[256 + 39 * 4864] = 0;
  assert.throws(() => programs(d), /track/i);
});
test("selects a single binary but leaves ambiguous choices to the player", () => {
  assert.equal(autoStart(["ULTIMA.BIN"]), "ULTIMA.BIN");
  assert.equal(autoStart(["A.BIN", "B.BIN"]), null);
  assert.equal(autoStart(["A.BAS", "B.BAS"]), null);
  assert.equal(autoStart(["BOOT", "GAME.BAS"]), null);
  assert.equal(autoStart([]), null);
});
test("recognises DISC.# without treating other backup files as programs", () => {
  const d = copy();
  d.set(Buffer.from("DISC    #  "), 513);
  d.copyWithin(544, 512, 544);
  d.set(Buffer.from("OTHER   #  "), 545);
  d.copyWithin(576, 512, 544);
  d.set(Buffer.from("KIT128  BIN"), 577);
  const names = programs(d);
  assert.deepEqual(names, ["DISC.#", "KIT128.BIN"]);
  assert.equal(command(autoStart(names)), 'run"disc.#\n');
  assert.equal(autoStart(["DISC", "DISC.#"]), null);
  assert.throws(() => command("DISC.#\nrun"));
});
test("finds demo program and prepares a CPC command", () => {
  assert.deepEqual(programs(copy()), ["REPLAY.BAS"]);
  assert.equal(command("REPLAY.BAS"), 'run"replay.bas\n');
  assert.equal(command("-URIDIUM"), 'run"-uridium\n');
  assert.equal(command("ULTIMA"), 'run"ultima\n');
  assert.equal(command(""), "cat\n");
  assert.throws(() => command('a"\nlist'));
});
test("recognises interleaved EDSK, ignores CP/M flags and prioritises BASIC over binaries", () => {
  const d = extendedDemo();
  d[256 + 26] = 0xc9;
  d[256 + 26 + 8 * 8] = 0xc1;
  d.copyWithin(4608, 512, 1024);
  d[4608 + 9] |= 128;
  d.copyWithin(4640, 4608, 4640);
  d.set(Buffer.from("EXTRA   BIN"), 4641);
  assert.deepEqual(programs(d), ["REPLAY.BAS", "EXTRA.BIN"]);
});
test("reads AMSDOS SYSTEM directory on track 2", () => {
  const d = copy();
  d.copyWithin(512 + 2 * 4864, 512, 2560);
  d.fill(229, 512, 2560);
  for (let tr = 0; tr < 40; tr++)
    for (let i = 0; i < 9; i++) d[256 + 4864 * tr + 26 + 8 * i] -= 128;
  assert.deepEqual(programs(d), ["REPLAY.BAS"]);
});
test("damaged or incompatible disks fail before emulation", () => {
  assert.throws(() => programs(copy().slice(0, 500)));
  const d = copy();
  d[49] = 2;
  assert.throws(() => programs(d));
  d[49] = 1;
  d[282] = 0xc2;
  assert.throws(() => programs(d));
  assert.throws(() => programs(new Uint8Array(200000)));
});
