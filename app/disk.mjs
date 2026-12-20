// Standard and extended CPC DSK. Keep a bounded image size even when
// individual tracks use ten sectors or larger sectors than the usual nine
// 512-byte ones.
const maxTracks = 84;
const maxSectors = 10;
export const maxCpcBytes = 256 + 2 * maxTracks * (256 + maxSectors * 512);
// RVMPlayer stalls on copy-protected layouts, so name the cause instead of
// starting a disk that freezes.
const protectedTrack = (track) =>
  Error(
    `CPC track ${track} uses copy protection RasterPlay can't run. Try another release.`,
  );

// Read the CP/M directory by sector ID (physical sectors can be interleaved).
export function programs(bytes) {
  const word = (pos) => bytes[pos] + 256 * bytes[pos + 1];
  const starts = (pos, text) =>
    [...text].every((c, i) => bytes[pos + i] === c.charCodeAt(0));
  // Emulators identify both formats by their first eight bytes. CPCE and
  // CNGSOFT's packer write "MV - CPC Disk-File" and "EXTENDED Disk-File".
  const extended = starts(0, "EXTENDED");
  // Older CPCEMU writers may space-pad the signature or use a timestamp.
  const padded = starts(0, "MV - CPCEMU Disk-File".padEnd(34));
  const standard = starts(0, "MV - CPC");
  if (!extended && !standard) {
    throw Error("Choose an uncompressed CPC disk image (.dsk).");
  }
  if (bytes.length < 256) throw Error("Incomplete CPC disk header.");
  const tracks = bytes[48],
    sides = bytes[49];
  if (tracks < 1 || tracks > maxTracks || ![1, 2].includes(sides))
    throw Error(
      `Unsupported CPC disk layout (${tracks} tracks, ${sides} sides).`,
    );
  let pos = 256,
    directory,
    first;
  // The extended table includes unformatted tracks. A zero entry occupies
  // no bytes. Some writers instead store an empty Track-Info block.
  for (let slot = 0; slot < tracks * sides; slot++) {
    const size = extended ? 256 * bytes[52 + slot] : word(50);
    if (extended && size === 0) continue;
    const track = Math.floor(slot / sides);
    if (
      pos + size > bytes.length ||
      !(
        starts(pos, "Track-Info\r\n") ||
        (padded && starts(pos, "Track-Info   "))
      )
    )
      throw Error(`Missing or incomplete CPC track ${track}.`);
    if (extended && size === 256 && bytes[pos + 21] === 0) {
      pos += size;
      continue;
    }
    // AMSDOS formats nine sectors per track. Some later releases use ten
    // sectors with the next ID, which the player reads normally.
    const count = bytes[pos + 21];
    if (bytes[pos + 20] !== 2)
      throw Error(
        `Unsupported layout on CPC track ${track}. Try another disk release.`,
      );
    if (count !== 9 && count !== maxSectors) throw protectedTrack(track);
    if (!extended && size !== 256 + count * 512)
      throw Error(
        `Unsupported layout on CPC track ${track}. Try another disk release.`,
      );
    // In an extended image the nominal size in Track-Info need not match
    // every sector. Walk the recorded lengths without changing the disk.
    const end = pos + size;
    let start = pos + 256;
    const sectors = new Map();
    for (let i = 0; i < count; i++) {
      const header = pos + 24 + 8 * i;
      const id = bytes[header + 2];
      const code = bytes[header + 3];
      const length = extended ? word(header + 6) : 512;
      const expected = code === 2 ? 512 : code === 3 ? 1024 : 0;
      // Extended images store weak sectors as several copies of the data.
      if (expected && length > expected && length % expected === 0)
        throw protectedTrack(track);
      if (
        !expected ||
        length !== expected ||
        start + length > end ||
        sectors.has(id)
      )
        throw Error(`Invalid or unsupported sector on CPC track ${track}.`);
      sectors.set(id, bytes.subarray(start, start + length));
      start += length;
    }
    if (start !== end) throw Error(`Inconsistent size for CPC track ${track}.`);
    const base = Math.min(...sectors.keys());
    if (slot === 0 && ![0xc1, 0x41].includes(base))
      throw Error("Choose an AMSDOS DATA or SYSTEM disk.");
    if (
      ![0xc1, 0x41].includes(base) ||
      [...sectors.keys()].some((id) => id >= base + count)
    )
      throw protectedTrack(track);
    // The first side's boot track identifies the directory. Later data
    // tracks can use different sector IDs without moving that directory.
    if (slot === 0) first = base;
    if (first === base && slot === (first === 0xc1 ? 0 : 2 * sides))
      directory = sectors;
    pos = end;
  }
  if (!directory) throw Error("Missing CPC directory track on side A.");
  const names = new Set();
  const field = (data) =>
    String.fromCharCode(...data.map((b) => b & 127)).trimEnd();
  for (let id = first; id < first + 4; id++) {
    const sector = directory.get(id);
    if (sector.length !== 512)
      throw Error("Unsupported CPC directory sector size.");
    for (let i = 0; i < 512; i += 32) {
      if (sector[i] !== 0 || sector[i + 12] !== 0) continue;
      const base = field(sector.slice(i + 1, i + 9));
      const ext = field(sector.slice(i + 9, i + 12)).toUpperCase();
      if (
        /^[A-Za-z0-9!#$%&'()+@^_~-]{1,8}$/.test(base) &&
        (["BAS", "BIN", ""].includes(ext) ||
          (base.toUpperCase() === "DISC" && ext === "#"))
      )
        names.add(base + (ext ? "." + ext : ""));
    }
  }
  const rank = (name) =>
    /^(disc|disk|boot|loader|run)(\.bas)?$|^disc\.#$/i.test(name)
      ? 0
      : /\.bas$/i.test(name)
        ? 1
        : /\.bin$/i.test(name)
          ? 3
          : 2;
  return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// A BASIC loader often has separate binary assets on the same disk.
// Keep every option in the picker for Back, including non-default files.
export function autoStart(names) {
  if (names.length === 1) return names[0];
  // Both original Le 5ème Axe dumps use this directory. Match the complete
  // candidate set so an unrelated JEU.BIN or compilation still gets a picker.
  if (
    names
      .map((name) => name.toUpperCase())
      .sort()
      .join(",") === "AXE.BIN,JEU.BIN,SCROLL.BIN"
  )
    return names.find((name) => name.toUpperCase() === "JEU.BIN");
  // Some releases name the only non-binary launcher DISC or DISC.#.
  const loaders = names.filter((name) => !/\.bin$/i.test(name));
  if (loaders.length === 1 && /^disc(\.#)?$/i.test(loaders[0]))
    return loaders[0];
  const basic = names.filter((name) => /\.bas$/i.test(name));
  if (basic.length === 1 && names.every((name) => /\.(bas|bin)$/i.test(name)))
    return basic[0];
  return null;
}

export function command(name) {
  if (!name) return "cat\n";
  if (
    !/^[A-Za-z0-9!#$%&'()+@^_~-]{1,8}(\.[A-Za-z0-9]{1,3})?$/.test(name) &&
    !/^disc\.#$/i.test(name)
  )
    throw Error("Use a CPC filename, for example DISC.BAS or -URIDIUM.");
  return 'run"' + name.toLowerCase() + "\n";
}
