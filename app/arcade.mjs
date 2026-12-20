const MIB = 1024 * 1024;
export const ARCADE_MAX_BYTES = 256 * MIB;
const MAX_ENTRY_BYTES = 128 * MIB;
const MAX_EXPANDED_BYTES = 512 * MIB;
const MAX_ENTRIES = 1024;

const LOCAL_FILE = 0x04034b50;
const CENTRAL_FILE = 0x02014b50;
const CENTRAL_END = 0x06054b50;
const DATA_DESCRIPTOR = 0x08074b50;
const DESCRIPTOR_FLAG = 0x08;
const ENCRYPTION_FLAGS = 0x2041;
const SUPPORTED_FLAGS = 0x080e; // UTF-8, data descriptor, deflate speed hints

export function arcadeStem(filename) {
  if (typeof filename === "string" && filename.toLowerCase().endsWith(".zip")) {
    const stem = filename.slice(0, -4);
    if (stem.length <= 64 && /^[a-z0-9]/i.test(stem) && !/[^a-zA-Z0-9_-]/.test(stem))
      return stem.toLowerCase();
  }
  throw Error("Use the arcade set's short name as its ZIP filename, such as pacman.zip");
}

function directoryEnd(bytes, u16, u32) {
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (u32(offset) === CENTRAL_END && offset + 22 + u16(offset + 20) === bytes.length)
      return offset;
  }
  throw Error("Missing or truncated arcade ZIP directory");
}

// Validate the headers and declared sizes, while leaving the ROM data for the core.
export function inspectArcade(bytes) {
  if (!(bytes instanceof Uint8Array)) throw Error("Arcade ZIP data must be bytes");
  if (bytes.length > ARCADE_MAX_BYTES) throw Error("Arcade ZIP exceeds 256 MiB");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset) => view.getUint16(offset, true);
  const u32 = (offset) => view.getUint32(offset, true);
  const inspectExtra = (start, end) => {
    while (start < end) {
      if (start + 4 > end) throw Error("Damaged arcade ZIP extra field");
      const type = u16(start);
      if (type === 0x0001) throw Error("ZIP64 arcade archives are unsupported");
      if (type === 0x7075) throw Error("Arcade ZIP entries cannot declare alternate filenames");
      start += 4 + u16(start + 2);
    }
    if (start !== end) throw Error("Damaged arcade ZIP extra field");
  };

  const end = directoryEnd(bytes, u16, u32);
  const count = u16(end + 10);
  const central = u32(end + 16);
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count)
    throw Error("Multi-disk arcade ZIP archives are unsupported");
  if (!count || count > MAX_ENTRIES) throw Error("Arcade ZIP must contain 1–1,024 ROM files");
  if (central + u32(end + 12) !== end) throw Error("Damaged arcade ZIP directory bounds");

  const entries = [];
  const names = new Set();
  const ranges = [];
  let expanded = 0;
  let offset = central;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || u32(offset) !== CENTRAL_FILE)
      throw Error("Damaged arcade ZIP directory entry");
    const flags = u16(offset + 8);
    const method = u16(offset + 10);
    const crc = u32(offset + 16);
    const compressed = u32(offset + 20);
    const size = u32(offset + 24);
    const nameLength = u16(offset + 28);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    const extraEnd = nameEnd + u16(offset + 30);
    const next = extraEnd + u16(offset + 32);
    const attributes = u32(offset + 38);
    const fileType = attributes >>> 28;
    const local = u32(offset + 42);
    if (next > end) throw Error("Truncated arcade ZIP directory entry");
    if (u16(offset + 34)) throw Error("Multi-disk arcade ZIP archives are unsupported");
    if (flags & ENCRYPTION_FLAGS) throw Error("Encrypted arcade ZIP entries are unsupported");
    if (flags & ~SUPPORTED_FLAGS) throw Error("Unsupported arcade ZIP entry flags");
    if (method !== 0 && method !== 8) throw Error("Unsupported arcade ZIP compression");
    if (method === 0 && compressed !== size) throw Error("Invalid stored arcade ZIP entry size");
    if (method === 8 && !compressed) throw Error("Missing compressed arcade ZIP entry data");
    expanded += size;
    if (size > MAX_ENTRY_BYTES || expanded > MAX_EXPANDED_BYTES)
      throw Error("Arcade ZIP exceeds the expanded size limit");
    if (!nameLength || nameLength > 255) throw Error("Invalid arcade ZIP entry name length");
    const name = String.fromCharCode(...bytes.subarray(nameStart, nameEnd));
    if (name === "." || name === ".." || /[^ -~]|[\\/:*?"<>|]|[. ]$|^ /.test(name))
      throw Error("Arcade ZIP entries must have safe, flat filenames");
    if ((attributes & 0x18) || (fileType && fileType !== 8))
      throw Error("Arcade ZIP entries must be regular files");
    const key = name.toLowerCase();
    if (names.has(key)) throw Error("Arcade ZIP contains duplicate filenames");
    names.add(key);
    inspectExtra(nameEnd, extraEnd);

    if (local + 30 > central || u32(local) !== LOCAL_FILE)
      throw Error("Damaged arcade ZIP local header");
    const localName = local + 30;
    const localNameEnd = localName + u16(local + 26);
    const dataStart = localNameEnd + u16(local + 28);
    let dataEnd = dataStart + compressed;
    if (dataEnd > central) throw Error("Truncated arcade ZIP entry data");
    if (u16(local + 6) !== flags || u16(local + 8) !== method ||
        localNameEnd - localName !== nameLength ||
        bytes.subarray(localName, localNameEnd).some((char, index) => char !== bytes[nameStart + index]))
      throw Error("Arcade ZIP headers disagree on the entry filename or flags");
    inspectExtra(localNameEnd, dataStart);

    const usesDescriptor = Boolean(flags & DESCRIPTOR_FLAG);
    const fields = [crc, compressed, size];
    if (fields.some((value, index) => {
      const localValue = u32(local + 14 + index * 4);
      return localValue !== value && !(usesDescriptor && localValue === 0);
    })) throw Error("Arcade ZIP headers disagree on the entry size or checksum");
    if (usesDescriptor) {
      const matchesDescriptor = (start) => start + 12 <= central &&
        fields.every((value, index) => u32(start + index * 4) === value);
      if (dataEnd + 4 <= central && u32(dataEnd) === DATA_DESCRIPTOR && matchesDescriptor(dataEnd + 4))
        dataEnd += 16;
      else if (matchesDescriptor(dataEnd)) dataEnd += 12;
      else throw Error("Invalid arcade ZIP data descriptor");
    }
    ranges.push({ start: local, end: dataEnd });
    entries.push({ name, flags, method, compressed, size, local });
    offset = next;
  }

  if (offset !== end) throw Error("Unexpected data in arcade ZIP directory");
  let nextLocal = 0;
  for (const range of ranges.sort((first, second) => first.start - second.start)) {
    if (range.start !== nextLocal) throw Error("Arcade ZIP entries overlap or leave unexpected data");
    nextLocal = range.end;
  }
  if (nextLocal !== central) throw Error("Unexpected data before arcade ZIP directory");
  return entries;
}

const DOCUMENT = /(?:\.(?:txt|nfo|diz|xml|json|dat|pdf|png|jpe?g|gif)|^(?:readme|license|changelog)\.md)$/i;
const OTHER_GAME = /\.(?:dsk|edsk|adf|adz|ipf|hdf|lha|nes|unf|unif|sfc|smc|swc|fig|bs|z64|n64|v64|gb|dmg|gbc|gba|md|gen|smd|sms|gg|sg|32x|pce|a26|a78|d64|g64|t64|prg|crt|tap|tzx|z80|rzx|scl|trd|ws|wsc|ngp|ngc|vb|vboy|wad|chd|zip|7z|rar)$/i;

export function looksLikeArcade(bytes) {
  try {
    const files = inspectArcade(bytes).filter(({ name, size }) => size && !DOCUMENT.test(name));
    return files.length >= 2 && files.every(({ name }) => !OTHER_GAME.test(name));
  } catch {
    return false;
  }
}
