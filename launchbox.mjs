// The LaunchBox Games Database publishes one daily ZIP for every system. Read
// it as a stream: the XML inside is over 500 MB and is never held or saved.
import { createInflateRaw } from "node:zlib";
import { StringDecoder } from "node:string_decoder";

const source = "https://gamesdb.launchbox-app.com/Metadata.zip";
export const launchboxImages = "https://images.launchbox-app.com/";
const platforms = {
  cpc: "Amstrad CPC", cpcalt: "Amstrad CPC", amiga: "Commodore Amiga",
  nes: "Nintendo Entertainment System", fds: "Nintendo Famicom Disk System",
  snes: "Super Nintendo Entertainment System", n64: "Nintendo 64",
  gb: "Nintendo Game Boy", gbc: "Nintendo Game Boy Color", gba: "Nintendo Game Boy Advance",
  nds: "Nintendo DS", "3ds": "Nintendo 3DS", vb: "Nintendo Virtual Boy",
  megadrive: "Sega Genesis", mastersystem: "Sega Master System", gamegear: "Sega Game Gear",
  sg1000: "Sega SG-1000", sega32x: "Sega 32X", segacd: "Sega CD", saturn: "Sega Saturn",
  pce: "NEC TurboGrafx-16", pcecd: "NEC TurboGrafx-CD", pcfx: "NEC PC-FX", sgx: "PC Engine SuperGrafx",
  atari2600: "Atari 2600", atari5200: "Atari 5200", atari7800: "Atari 7800",
  lynx: "Atari Lynx", jaguar: "Atari Jaguar", coleco: "ColecoVision", intv: "Mattel Intellivision",
  c64: "Commodore 64", vic20: "Commodore VIC-20", plus4: "Commodore Plus 4", pet: "Commodore PET",
  zxspectrum: "Sinclair ZX Spectrum", zx81: "Sinclair ZX-81",
  psx: "Sony Playstation", psp: "Sony PSP", "3do": "3DO Interactive Multiplayer",
};
export const launchboxSystems = Object.keys(platforms);
const types = new Map([
  ["Box - Front", ["cover", 0]], ["Box - Front - Reconstructed", ["cover", 1]], ["Fanart - Box - Front", ["cover", 2]],
  ["Screenshot - Gameplay", ["screen", 0]], ["Screenshot - Game Title", ["title", 0]], ["Clear Logo", ["logo", 0]],
]);
const maxDownload = 400 * 1024 * 1024, maxText = 2048 * 1024 * 1024, choices = 4;

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const field = (record, name) => {
  const open = "<" + name + ">", start = record.indexOf(open);
  if (start < 0) return "";
  const end = record.indexOf("</" + name + ">", start);
  // Copy the text: a plain slice would keep the whole XML block in memory.
  return Buffer.from(record.slice(start + open.length, end)).toString().replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, n, hex, word) => {
    const code = n ? Number(n) : hex ? parseInt(hex, 16) : 0;
    return code ? code <= 0x10ffff ? String.fromCodePoint(code) : "" : entities[word] ?? all;
  });
};

// Metadata.xml is the first file. Yield its compressed bytes, which end
// themselves, so the rest of the archive needn't be downloaded.
async function* firstFile(body) {
  let header = Buffer.alloc(0), started = false, size = 0;
  for await (const part of body) {
    size += part.byteLength;
    if (size > maxDownload) throw Error("Artwork catalogue exceeds its size limit");
    if (started) {
      yield part;
      continue;
    }
    header = Buffer.concat([header, part]);
    if (header.length < 30) continue;
    const start = 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    if (header.length <= start) continue;
    if (header.readUInt32LE(0) !== 0x04034b50 || header.readUInt16LE(8) !== 8 ||
        header.toString("latin1", 30, 30 + header.readUInt16LE(26)) !== "Metadata.xml")
      throw Error("LaunchBox catalogue format has changed");
    started = true;
    yield header.subarray(start);
  }
}

// Returns a Map of system → entries for every requested system in one pass.
export async function launchbox(systems, { signal, fetchImpl, entry }) {
  const names = new Map();
  for (const system of systems) {
    const platform = platforms[system];
    if (!platform) continue;
    if (!names.has(platform)) names.set(platform, []);
    names.get(platform).push(system);
  }
  const timeout = AbortSignal.timeout(10 * 60000);
  const stop = new AbortController();
  const response = await fetchImpl(source, {
    signal: AbortSignal.any([timeout, stop.signal, ...(signal ? [signal] : [])]),
    redirect: "error", headers: { "User-Agent": "RasterPlay-Artwork" },
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error("Artwork catalogue request failed (HTTP " + response.status + ")");
  }
  const games = new Map();
  function read(kind, record) {
    if (kind === "Game") {
      const platform = field(record, "Platform");
      if (!names.has(platform)) return;
      const year = field(record, "ReleaseYear") || field(record, "ReleaseDate").slice(0, 4);
      games.set(field(record, "DatabaseID"), { platform, name: field(record, "Name"), year, names: [], images: [] });
      return;
    }
    const game = games.get(field(record, "DatabaseID"));
    if (!game) return;
    if (kind === "GameAlternateName") {
      const name = field(record, "AlternateName");
      if (name && game.names.length < 12) game.names.push(name);
      return;
    }
    const type = types.get(field(record, "Type"));
    const file = field(record, "FileName");
    if (type && /^[\w-]{1,80}\.(?:png|jpe?g|webp)$/i.test(file))
      game.images.push({ kind: type[0], rank: type[1], file, region: field(record, "Region") });
  }

  const inflate = createInflateRaw({ chunkSize: 256 * 1024 });
  const decoder = new StringDecoder("utf8");
  const feed = (async () => {
    try {
      for await (const chunk of firstFile(response.body)) {
        if (inflate.destroyed || inflate.writableEnded) break;
        if (!inflate.write(chunk)) await new Promise(resolve => {
          const done = () => { inflate.off("drain", done); inflate.off("close", done); inflate.off("end", done); resolve(); };
          inflate.on("drain", done).on("close", done).on("end", done);
        });
      }
      if (!inflate.destroyed) inflate.end();
    } catch (error) {
      inflate.destroy(error);
    }
  })();
  const records = /<(Game|GameImage|GameAlternateName)>([\s\S]*?)<\/\1>/g;
  let text = "", size = 0, complete = false;
  try {
    for await (const chunk of inflate) {
      size += chunk.length;
      if (size > maxText) throw Error("Artwork catalogue exceeds its size limit");
      text += decoder.write(chunk);
      let used = 0;
      records.lastIndex = 0;
      for (let match; (match = records.exec(text)); used = records.lastIndex) read(match[1], match[2]);
      text = text.slice(used);
      if (text.length > 4 * 1024 * 1024) throw Error("LaunchBox catalogue format has changed");
      complete = /<\/LaunchBox>\s*$/.test(text);
    }
  } finally {
    stop.abort();
    inflate.destroy();
    await feed;
  }
  if (!complete) throw Error("Artwork catalogue is incomplete");

  const result = new Map(systems.map(system => [system, []]));
  for (const { platform, name, year, names: aliases, images } of games.values()) {
    const seen = {};
    images.sort((a, b) => a.rank - b.rank);
    for (const { kind, rank, file, region } of images) {
      seen[kind] = (seen[kind] ?? 0) + 1;
      if (seen[kind] > choices) continue;
      const item = entry(name + (region ? " (" + region + ")" : ""), kind, launchboxImages + file,
        { loose: true, title: name, rank, ...(aliases.length && { names: aliases }), ...(year && { year }) });
      for (const system of names.get(platform)) result.get(system).push(item);
    }
  }
  return result;
}
