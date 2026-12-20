// Systems played through the generic EmulatorJS player. Shared by the server
// (indexing, validation) and the browser (menus, local files, the player).
// CPC (RVMPlayer) and Amiga (PUAE with firmware handling) have their own code.

const MB = 1024 * 1024;
const pad = "Arrows move · Z and X are the main buttons · Enter is Start · V is Select";
const shoulder = pad + " · Q and E are the shoulder buttons";

const bios = (name, size, optional = false) => ({ name, sizes: [size], optional });
const disc = { maxBytes: 900 * MB, zip: false, help: shoulder };
const arcade = {
  extensions: ["zip"], maxBytes: 256 * MB, zip: false, arcade: true,
  help: "V inserts a coin · Enter starts · Use the matching standalone ROM set",
};
function commodore(id, model, core, formats) {
  return {
    id, label: model === "128" ? "C128" : model, name: "Commodore " + model,
    core: "vice_" + core, extensions: ["prg", "p00", "d64", "t64", "tap", ...formats],
    minBytes: 3, maxBytes: 16 * MB, help: "Type on the keyboard · Use the emulator menu to change joystick ports",
  };
}

const list = [
  { id: "nes", label: "NES", name: "Nintendo Entertainment System", core: "fceumm", extensions: ["nes", "unf", "unif"], maxBytes: 4 * MB, magic: "nes", help: pad },
  { id: "snes", label: "SNES", name: "Super Nintendo", core: "snes9x", extensions: ["sfc", "smc", "swc", "fig", "bs"], maxBytes: 8 * MB, help: pad + " · A and S are X and Y · Q and E are L and R" },
  { id: "n64", label: "N64", name: "Nintendo 64", core: "mupen64plus_next", extensions: ["z64", "n64", "v64"], maxBytes: 64 * MB, magic: "n64", help: "T F G H is the analog stick · X is A · S is B · Enter is Start · Tab is Z · Q and E are L and R · I J K L are the C buttons · Arrows are the D-pad" },
  { id: "gb", label: "Game Boy", name: "Game Boy", core: "gambatte", extensions: ["gb", "dmg"], maxBytes: 8 * MB, help: pad },
  { id: "gbc", label: "GB Color", name: "Game Boy Color", core: "gambatte", extensions: ["gbc", "gb"], maxBytes: 8 * MB, help: pad },
  { id: "gba", label: "GBA", name: "Game Boy Advance", core: "mgba", extensions: ["gba"], maxBytes: 32 * MB, help: shoulder },
  { id: "megadrive", label: "Mega Drive", name: "Sega Mega Drive", core: "genesis_plus_gx", extensions: ["md", "gen", "smd", "bin"], maxBytes: 8 * MB, help: "Arrows move · S, X and Z are A, B and C · Enter is Start" },
  { id: "mastersystem", label: "Master System", name: "Sega Master System", core: "genesis_plus_gx", extensions: ["sms"], maxBytes: 4 * MB, help: "Arrows move · Z and X are buttons 1 and 2 · Enter is Pause" },
  { id: "gamegear", label: "Game Gear", name: "Sega Game Gear", core: "genesis_plus_gx", extensions: ["gg"], maxBytes: 4 * MB, help: "Arrows move · Z and X are buttons 1 and 2 · Enter is Start" },
  { id: "sg1000", label: "SG-1000", name: "Sega SG-1000", core: "genesis_plus_gx", extensions: ["sg"], maxBytes: 1 * MB, help: "Arrows move · Z and X are buttons 1 and 2" },
  { id: "sega32x", label: "32X", name: "Sega 32X", core: "picodrive", extensions: ["32x"], maxBytes: 8 * MB, help: "Arrows move · S, X and Z are A, B and C · Enter is Start" },
  { id: "pce", label: "PC Engine", name: "PC Engine / TurboGrafx-16", core: "mednafen_pce", extensions: ["pce"], maxBytes: 4 * MB, help: "Arrows move · Z and X are I and II · Enter is Run · V is Select" },
  { id: "atari2600", label: "Atari 2600", name: "Atari 2600", core: "stella2014", extensions: ["a26", "bin"], maxBytes: 1 * MB, help: "Arrows move · X is Fire · V is Select · Enter is Reset" },
  { id: "atari7800", label: "Atari 7800", name: "Atari 7800", core: "prosystem", extensions: ["a78", "bin"], maxBytes: 1 * MB, help: "Arrows move · Z and X are the buttons · V is Select · Enter is Pause" },
  { id: "c64", label: "C64", name: "Commodore 64", core: "vice_x64sc", extensions: ["d64", "g64", "t64", "prg", "crt", "tap"], maxBytes: 16 * MB, mouse: true, help: "Joystick on arrows with X to fire · Your keyboard types on the C64" },
  { id: "zxspectrum", label: "ZX Spectrum", name: "Sinclair ZX Spectrum", core: "fuse", extensions: ["tzx", "tap", "z80", "rzx", "scl", "trd"], maxBytes: 8 * MB, help: "Joystick on arrows with X to fire · Your keyboard types on the Spectrum" },
  { id: "wonderswan", label: "WonderSwan", name: "Bandai WonderSwan", core: "mednafen_wswan", extensions: ["ws", "wsc"], maxBytes: 16 * MB, help: pad },
  { id: "ngp", label: "Neo Geo Pocket", name: "SNK Neo Geo Pocket", core: "mednafen_ngp", extensions: ["ngp", "ngc"], maxBytes: 4 * MB, help: "Arrows move · Z and X are A and B · Enter is Option" },
  { id: "vb", label: "Virtual Boy", name: "Nintendo Virtual Boy", core: "beetle_vb", extensions: ["vb", "vboy"], maxBytes: 4 * MB, help: shoulder },
  { id: "doom", label: "Doom", name: "Doom engine (PrBoom)", core: "prboom", extensions: ["wad"], maxBytes: 64 * MB, magic: "wad", zip: false, help: "Arrows move · Enter opens the menu · See the emulator menu below for the other controls" },
  { id: "sgx", label: "SuperGrafx", name: "PC Engine SuperGrafx", core: "mednafen_pce", extensions: ["sgx"], maxBytes: 4 * MB, help: pad },
  { id: "zx81", label: "ZX81", name: "Sinclair ZX81", core: "81", extensions: ["p", "t81", "tzx"], minBytes: 1, maxBytes: 4 * MB, help: "Use the keyboard or the on-screen keypad" },
  { id: "atari5200", label: "Atari 5200", name: "Atari 5200", core: "a5200", extensions: ["a52", "bin"], maxBytes: MB, bios: [bios("5200.rom", 2048, true)], help: pad },
  { id: "lynx", label: "Lynx", name: "Atari Lynx", core: "handy", extensions: ["lnx", "lyx"], maxBytes: 2 * MB, bios: [bios("lynxboot.img", 512, true)], help: pad },
  { id: "jaguar", label: "Jaguar", name: "Atari Jaguar", core: "virtualjaguar", extensions: ["j64", "jag"], maxBytes: 8 * MB, help: pad },
  { id: "coleco", label: "ColecoVision", name: "ColecoVision", core: "gearcoleco", extensions: ["col", "cv", "rom", "bin"], maxBytes: 2 * MB, bios: [bios("colecovision.rom", 8192)], help: pad },
  { id: "intv", label: "Intellivision", name: "Mattel Intellivision", core: "freeintv", extensions: ["int", "rom", "bin"], maxBytes: MB, bios: [bios("exec.bin", 8192), bios("grom.bin", 2048)], help: "Use the emulator controls for the keypad and disc" },
  commodore("c128", "128", "x128", ["d71", "d81", "g64"]),
  commodore("vic20", "VIC-20", "xvic", ["20", "40", "60", "a0", "b0", "crt"]),
  commodore("plus4", "Plus/4", "xplus4", ["d81", "crt"]),
  commodore("pet", "PET", "xpet", ["d80", "d82"]),
  { id: "cpcalt", label: "CrocoDS", name: "Amstrad CPC (CrocoDS)", core: "crocods", extensions: ["sna", "dsk", "kcr"], maxBytes: 4 * MB, help: "Use the keyboard or a controller · The original CPC player is available under Amstrad CPC" },
  { id: "fds", label: "Famicom Disk", name: "Nintendo Famicom Disk System", core: "nestopia", extensions: ["fds"], maxBytes: 4 * MB, bios: [bios("disksys.rom", 8192)], help: pad },
  { id: "nds", label: "Nintendo DS", name: "Nintendo DS", core: "melonds", extensions: ["nds"], maxBytes: 512 * MB, zip: false, mouse: true, help: "Click the bottom screen for touch input · " + shoulder },
  { id: "psx", label: "PlayStation", name: "Sony PlayStation", core: "pcsx_rearmed", extensions: ["pbp", "img", "chd", "bin", "iso"], ...disc, bios: [bios("scph5501.bin", 512 * 1024, true)] },
  { id: "saturn", label: "Saturn", name: "Sega Saturn", core: "yabause", extensions: ["chd", "iso"], ...disc, bios: [bios("saturn_bios.bin", 512 * 1024, true)] },
  { id: "segacd", label: "Mega-CD", name: "Sega Mega-CD / Sega CD", core: "genesis_plus_gx", extensions: ["chd", "iso"], ...disc, bios: ["U", "E", "J"].map(region => bios("bios_CD_" + region + ".bin", 128 * 1024, true)), regionBios: true },
  { id: "pcecd", label: "PC Engine CD", name: "PC Engine CD / TurboGrafx-CD", core: "mednafen_pce", extensions: ["chd"], ...disc, bios: [bios("syscard3.pce", 256 * 1024)] },
  { id: "pcfx", label: "PC-FX", name: "NEC PC-FX", core: "mednafen_pcfx", extensions: ["chd"], ...disc, bios: [bios("pcfx.rom", MB)] },
  { id: "3do", label: "3DO", name: "3DO Interactive Multiplayer", core: "opera", extensions: ["iso", "chd"], ...disc, bios: [bios("panafz10.bin", MB)] },
  { id: "arcade", label: "Arcade", name: "Arcade (FinalBurn)", core: "fbneo", ...arcade },
  { id: "mame", label: "MAME", name: "Arcade (MAME)", core: "mame2003_plus", ...arcade },
  { id: "dos", label: "DOS", name: "MS-DOS (DOSBox Pure)", core: "dosbox_pure", extensions: ["dosz", "com", "exe"], minBytes: 1, maxBytes: 256 * MB, zip: false, threads: true, mouse: true, help: "Keyboard and mouse · Choose an executable from the DOSBox menu" },
  { id: "psp", label: "PSP", name: "PlayStation Portable", core: "ppsspp", extensions: ["cso", "pbp", "iso", "elf"], ...disc, threads: true },
  { id: "3ds", label: "Nintendo 3DS", name: "Nintendo 3DS", core: "azahar", extensions: ["3dsx", "cci", "cxi", "3ds"], ...disc, threads: true, mouse: true, help: "Use homebrew or a supported unencrypted image · Click for touch input" },
];

// Alternatives share the same library and media rules. Switching emulator
// never changes the original game files or converts existing save states.
const alternatives = {
  nes: ["nestopia"], snes: ["bsnes"], n64: ["parallel_n64"],
  c64: ["vice_x64"], nds: ["desmume", "desmume2015"],
  megadrive: ["genesis_plus_gx_wide", "picodrive"],
  mastersystem: ["smsplus"], gamegear: ["smsplus"], sg1000: ["smsplus"],
  arcade: ["fbalpha2012_cps1", "fbalpha2012_cps2"], mame: ["mame2003"],
};

export const emulatorSystems = new Map(
  list.map((system) => [system.id, { alternatives: alternatives[system.id] || [], zip: true, mouse: false, ...system }]),
);

export const cores = [...new Set([...emulatorSystems.values()].flatMap(
  info => [info.core, ...info.alternatives],
))];

// File extensions the library indexes for a system: its own plus ZIP.
export function indexedFormats(system) {
  const info = emulatorSystems.get(system);
  return info ? [...info.extensions, ...(info.zip ? ["zip"] : [])] : [];
}

const n64Magic = ["80371240", "37804012", "40123780"];
// Reject files that cannot be the expected type. Cheap checks only.
export function validRom(system, format, bytes, size = bytes.length) {
  const info = emulatorSystems.get(system);
  if (!info || !info.extensions.includes(format)) return false;
  if (size < (info.minBytes ?? 256) || size > info.maxBytes) return false;
  const head = String.fromCharCode(...bytes.subarray(0, 4));
  if (format === "chd") return String.fromCharCode(...bytes.subarray(0, 8)) === "MComprHD";
  if (format === "zip" || format === "dosz") return head === "PK\x03\x04";
  if (format === "3dsx") return head === "3DSX";
  if (format === "cso") return head === "CISO";
  if (format === "pbp") return head === "\x00PBP";
  if (format === "elf") return head === "\x7fELF";
  if (format === "exe") return head.startsWith("MZ");
  if (info.magic === "nes" && format === "nes") return head === "NES\x1a";
  if (info.magic === "nes") return head === "UNIF";
  if (info.magic === "wad") return head === "IWAD" || head === "PWAD";
  // Commodore tapes carry a signature; Spectrum tapes never do.
  const c64Tape =
    format === "tap" &&
    String.fromCharCode(...bytes.subarray(0, 12)) === "C64-TAPE-RAW";
  if (system === "c64" && format === "tap") return c64Tape;
  if (system === "zxspectrum" && format === "tap") return !c64Tape;
  if (info.magic === "n64")
    return n64Magic.includes(
      [...bytes.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join(""),
    );
  return true;
}
