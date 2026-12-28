// Which Kickstart a floppy game needs when 1.3 won't start it.

// Disks that failed on Kickstart 1.3 and started on this one. Each entry is a
// file name without its extension, because another copy may need another ROM.
const tested = {
  "3.1": [
    "Code Name Nano (1995)(M. Lavery - F1 Licenceware)",
    "Doctor Strange 2 (1995)(Ouiji Board)(PD)",
    "Gladiators of Dagania, The (19xx)(Psychosoft)[cr LSD]",
    "Super Trail (1995)(H. Hoffmann)(De)",
    "Tetrix - Next Generation (1991)(Computec Verlag)",
  ],
};
const key = (name) =>
  name.split(/[\\/]/).pop().replace(/\.[a-z0-9]{2,4}$/i, "").toLowerCase();
const versions = new Map(Object.entries(tested).flatMap(([version, names]) =>
  names.map((name) => [name.toLowerCase(), version])));

// "1.2" for a tested disk or a name with a [KS1.2] tag, otherwise "".
export function neededKickstart(item) {
  if (typeof item?.name !== "string") return "";
  return versions.get(key(item.name)) ??
    item.name.match(/\[KS ?([123]\.\d)/i)?.[1] ?? "";
}
