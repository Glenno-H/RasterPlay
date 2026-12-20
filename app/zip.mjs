// Minimal ZIP reader shared by the server and the browser. It reads the
// central directory only, never trusts entry names as paths, and returns the
// bytes of one entry. Supports stored and deflated entries (no ZIP64).

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;

export const isZip = (bytes) =>
  bytes.length >= 22 &&
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  bytes[2] === 0x03 &&
  bytes[3] === 0x04;

export function zipEntries(bytes) {
  let end = -1;
  for (let o = bytes.length - 22; o >= Math.max(0, bytes.length - 65557); o--)
    if (u32(bytes, o) === 0x06054b50) {
      end = o;
      break;
    }
  if (end < 0) throw Error("Not a ZIP archive");
  const count = u16(bytes, end + 10);
  let o = u32(bytes, end + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (o + 46 > bytes.length || u32(bytes, o) !== 0x02014b50)
      throw Error("Damaged ZIP directory");
    const flags = u16(bytes, o + 8);
    const method = u16(bytes, o + 10);
    const compressed = u32(bytes, o + 20);
    const size = u32(bytes, o + 24);
    const nameLength = u16(bytes, o + 28);
    const extra = u16(bytes, o + 30);
    const comment = u16(bytes, o + 32);
    const local = u32(bytes, o + 42);
    const name = new TextDecoder().decode(bytes.subarray(o + 46, o + 46 + nameLength));
    entries.push({ name, flags, method, compressed, size, local });
    o += 46 + nameLength + extra + comment;
  }
  return entries;
}

export async function zipRead(bytes, entry, maxBytes) {
  if (entry.flags & 1) throw Error("Encrypted ZIP entries are not supported");
  if (entry.size > maxBytes) throw Error("ZIP entry is too large");
  const o = entry.local;
  if (o + 30 > bytes.length || u32(bytes, o) !== 0x04034b50)
    throw Error("Damaged ZIP entry");
  const start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
  const data = bytes.subarray(start, start + entry.compressed);
  if (data.length !== entry.compressed) throw Error("Truncated ZIP entry");
  if (entry.method === 0) return data.slice();
  if (entry.method !== 8) throw Error("Unsupported ZIP compression");
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const out = new Uint8Array(entry.size);
  let pos = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (pos + value.length > entry.size) {
      reader.cancel().catch(() => {});
      throw Error("ZIP entry larger than declared");
    }
    out.set(value, pos);
    pos += value.length;
  }
  if (pos !== entry.size) throw Error("ZIP entry shorter than declared");
  return out;
}

// Return the single entry whose extension is accepted, or throw.
export async function zipSingle(bytes, accept, maxBytes) {
  const extension = (name) => name.toLowerCase().split(".").pop();
  const matches = zipEntries(bytes).filter(
    (entry) => !entry.name.endsWith("/") && accept.includes(extension(entry.name)),
  );
  if (matches.length !== 1)
    throw Error(
      matches.length
        ? "This ZIP holds more than one game file"
        : "This ZIP holds no game file for this system",
    );
  const [entry] = matches;
  return {
    format: extension(entry.name),
    bytes: await zipRead(bytes, entry, maxBytes),
  };
}
