import { extname } from "node:path";
import { emulatorSystems, indexedFormats } from "./app/systems.mjs";

const cpc = new Set([
  "dsk",
  "cdt",
  "voc",
  "wav",
  "sna",
  "cpr",
  "crt",
  "rom",
  "bin",
  "tap",
  "tzx",
  "zip",
  "7z",
  "rar",
  "mfi",
  "hfe",
  "ipf",
  "dsk.gz",
]);
const media = { cpc, amiga: new Set(["adf", "hdf", "dms"]) };
for (const id of emulatorSystems.keys()) media[id] = new Set(indexedFormats(id));
export const systems = Object.keys(media);
export function playable(system, format) {
  if (system === "cpc") return format === "dsk";
  return media[system].has(format);
}
export function formatOf(name, system = "cpc") {
  const ext = name.toLowerCase().endsWith(".dsk.gz")
    ? "dsk.gz"
    : extname(name).slice(1).toLowerCase();
  return media[system].has(ext) ? ext : null;
}
