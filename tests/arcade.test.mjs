import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateRawSync } from "node:zlib";
import { arcadeStem, inspectArcade, looksLikeArcade } from "../app/arcade.mjs";

// Small synthetic ROM records exercise the ZIP format without bundled game data.
function archive(files, comment = "") {
  const localFiles = [];
  const records = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const data = Buffer.from(file.content ?? [1, 2, 3, 4]);
    const method = file.method ?? 0;
    const packed = method === 8 ? deflateRawSync(data) : data;
    const fields = [crc32(data), packed.length, file.size ?? data.length];
    const flags = (file.flags ?? 0) | (file.descriptor ? 8 : 0);
    const localName = Buffer.from(file.localName ?? file.name);
    const extra = Buffer.from(file.extra ?? []);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(localName.length, 26);
    local.writeUInt16LE(extra.length, 28);
    const localParts = [local, localName, extra, packed];
    if (file.descriptor) {
      const signed = file.descriptor === "signed";
      const descriptor = Buffer.alloc(signed ? 16 : 12);
      if (signed) descriptor.writeUInt32LE(0x08074b50, 0);
      fields.forEach((value, index) => descriptor.writeUInt32LE(value, (signed ? 4 : 0) + 4 * index));
      localParts.push(descriptor);
    } else {
      fields.forEach((value, index) => local.writeUInt32LE(value, 14 + 4 * index));
    }
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(0x0314, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(flags, 8);
    record.writeUInt16LE(method, 10);
    fields.forEach((value, index) => record.writeUInt32LE(value, 16 + 4 * index));
    record.writeUInt16LE(name.length, 28);
    record.writeUInt16LE(extra.length, 30);
    record.writeUInt32LE(file.attributes ?? 0x81a40000, 38);
    record.writeUInt32LE(offset, 42);
    localFiles.push(...localParts);
    records.push(record, name, extra);
    offset += localParts.reduce((size, part) => size + part.length, 0);
  }
  const directory = Buffer.concat(records);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(Buffer.byteLength(comment), 20);
  return Buffer.concat([...localFiles, directory, end, Buffer.from(comment)]);
}

test("preserves the normalized short arcade set name used by the core", () => {
  assert.equal(arcadeStem("DonPachi_1.ZIP"), "donpachi_1");
  assert.equal(arcadeStem("1943-j.zip"), "1943-j");
  for (const name of ["../pacman.zip", "c:\\pacman.zip", ".zip", "pacman.zip.zip", "Pac Man.zip",
    "pacman\n.zip", "pacman\u2028.zip", "pacman.zip\n", "pacman.7z", `${"a".repeat(65)}.zip`])
    assert.throws(() => arcadeStem(name), /short name/);
});

test("reads mixed ZIP entries and descriptors without mutating the archive", () => {
  const zip = archive([
    { name: "namco.6e" },
    { name: "namco.6f", method: 8, descriptor: "signed" },
    { name: "82s126.4a", method: 8, descriptor: "unsigned" },
    { name: "program.bin", method: 8, flags: 0x802 },
  ], "Set archive");
  const padded = Buffer.concat([Buffer.alloc(7), zip, Buffer.alloc(5)]);
  const bytes = padded.subarray(7, 7 + zip.length);
  const entries = inspectArcade(bytes);
  assert.deepEqual(entries.map(({ name, method, size }) => [name, method, size]), [
    ["namco.6e", 0, 4],
    ["namco.6f", 8, 4],
    ["82s126.4a", 8, 4],
    ["program.bin", 8, 4],
  ]);
  assert.deepEqual(bytes, zip);
  assert.equal(looksLikeArcade(bytes), true);
});

test("keeps single-file arcade sets available for explicit selection", () => {
  const zip = archive([{ name: "game.bin" }, { name: "ReadMe.TXT" }]);
  assert.equal(inspectArcade(zip).length, 2);
  assert.equal(looksLikeArcade(zip), false);
  assert.equal(looksLikeArcade(archive([{ name: "only.u1" }])), false);
  assert.equal(looksLikeArcade(archive([{ name: "game.nes" }, { name: "other.bin" }])), false);
  assert.equal(looksLikeArcade(archive([{ name: "disk1.dsk" }, { name: "disk2.dsk" }])), false);
});

test("rejects unsafe names, alternate paths, directories and symbolic links", () => {
  for (const name of ["../rom.bin", "nested/rom.bin", "nested\\rom.bin", "C:rom.bin", ".",
    "rom.bin ", "rom\0.bin", "røm.bin"])
    assert.throws(() => inspectArcade(archive([{ name }])), /flat filenames/);
  const zip = archive([{ name: "one.bin", localName: "bad/rom" }]);
  assert.throws(() => inspectArcade(zip), /headers disagree/);
  assert.throws(() => inspectArcade(archive([{ name: "LINK", attributes: 0xa1ff0000 }])), /regular files/);
  assert.throws(() => inspectArcade(archive([{ name: "FOLDER", attributes: 0x10 }])), /regular files/);
  assert.throws(() => inspectArcade(archive([{ name: "a", extra: [0x75, 0x70, 0, 0] }])), /alternate filenames/);
  assert.throws(() => inspectArcade(archive([{ name: "rom.BIN" }, { name: "ROM.bin" }])), /duplicate/);
});

test("rejects encryption, unsupported ZIP features and excessive declared expansion", () => {
  assert.throws(() => inspectArcade(archive([{ name: "a", flags: 1 }])), /Encrypted/);
  assert.throws(() => inspectArcade(archive([{ name: "a", flags: 32 }])), /flags/);
  assert.throws(() => inspectArcade(archive([{ name: "a", method: 12 }])), /compression/);
  assert.throws(() => inspectArcade(archive([{ name: "a", extra: [1, 0, 0, 0] }])), /ZIP64/);
  assert.throws(() => inspectArcade(archive([{ name: "a", extra: [0, 0, 1, 0] }])), /extra field/);
  assert.throws(() => inspectArcade(archive([{ name: "a", size: 5 }])), /stored/);
  const large = { method: 8, size: 128 * 1024 * 1024 };
  assert.throws(() => inspectArcade(archive([{ name: "a", ...large, size: large.size + 1 }])), /expanded size/);
  assert.throws(() => inspectArcade(archive(Array.from({ length: 5 }, (_, name) => ({
    ...large, name: String(name),
  })))), /expanded size/);
  assert.throws(() => inspectArcade(archive([])), /1–1,024/);
});

test("rejects malformed structure and inconsistent local ZIP records", () => {
  const valid = archive([{ name: "rom.bin", method: 8, descriptor: "signed" }]);
  for (let length = 0; length < valid.length; length++)
    assert.throws(() => inspectArcade(valid.subarray(0, length)), /arcade ZIP/i);
  assert.equal(looksLikeArcade(valid.subarray(0, 40)), false);

  const badDisk = Buffer.from(valid);
  badDisk.writeUInt16LE(2, badDisk.length - 18);
  assert.throws(() => inspectArcade(badDisk), /Multi-disk/);
  const badDescriptor = Buffer.from(valid);
  const central = badDescriptor.readUInt32LE(badDescriptor.length - 6);
  badDescriptor[central - 1] ^= 1;
  assert.throws(() => inspectArcade(badDescriptor), /descriptor/);
  const crc = archive([{ name: "a" }]);
  crc[14] ^= 1;
  assert.throws(() => inspectArcade(crc), /checksum/);
  const leadingData = Buffer.concat([Buffer.alloc(1), valid]);
  leadingData.writeUInt32LE(central + 1, leadingData.length - 6);
  leadingData.writeUInt32LE(1, central + 1 + 42);
  assert.throws(() => inspectArcade(leadingData), /unexpected data/);
});
