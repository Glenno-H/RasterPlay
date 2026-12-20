// One-shot importer. Run independently of the game scanners with read-only
// artwork sources and a new, empty local destination. Never mutate the NAS.
import { constants } from "node:fs";
import {
  mkdir,
  open,
  opendir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";
import { entryKey } from "./library.mjs";
import { emulatorSystems } from "./app/systems.mjs";
import { gameTitle } from "./app/artwork.mjs";
import { digest, maxImageBytes, imageType } from "./artwork-cache.mjs";

export function titleKey(name) {
  return gameTitle({ name })
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

async function visit(location, accept) {
  const dir = await open(location, flags | constants.O_DIRECTORY);
  try {
    const root = "/proc/self/fd/" + dir.fd;
    for await (const entry of await opendir(root, { bufferSize: 256 })) {
      if (/^(?:[.@]|#recycle)/i.test(entry.name)) continue;
      const path = join(root, entry.name);
      if (entry.isDirectory()) await visit(path, accept);
      else if (entry.isFile() && /\.(png|jpe?g|gif|webp)$/i.test(entry.name))
        await accept(entry.name, path);
    }
  } finally {
    await dir.close();
  }
}

export async function importArt(index, output, screens, covers) {
  const { system = "cpc", paths } = JSON.parse(await readFile(index, "utf8"));
  if ((!["cpc", "amiga"].includes(system) && !emulatorSystems.has(system)) || !paths?.length)
    throw Error("Invalid game index");
  const titles = new Map();
  for (const path of paths) {
    const key = titleKey(basename(path));
    if (!key) continue;
    if (!titles.has(key)) titles.set(key, []);
    titles
      .get(key)
      .push(digest(entryKey(system, path)).slice(0, 32));
  }
  const gamebase = covers === "--gamebase";
  const sources = gamebase
    ? [["gamebase", screens]]
    : [
        ["screen", screens],
        ["cover", covers],
      ].filter(([, s]) => s && s !== "-");
  if (
    !sources.length ||
    !isAbsolute(output) ||
    resolve(output) !== output ||
    (await realpath(dirname(output))) !== dirname(output)
  )
    throw Error("Specify a new absolute local cache path");
  for (const [, source] of sources) {
    if (
      !isAbsolute(source) ||
      source !== (await realpath(source)) ||
      !relative(source, output).startsWith("../")
    )
      throw Error("Choose a real source directory separate from the cache");
  }
  await mkdir(output, { mode: 0o755 });
  const items = {},
    written = new Set(),
    stats = {};
  for (const [category, source] of sources) {
    // GameBase stores the box and screenshots together in Pictures/A, etc.
    // Reject a title if normalisation collapses separate GameBase entries.
    const records = new Map();
    if (gamebase) {
      await visit(source, (name) => {
        if (!/\.png$/i.test(name)) return;
        const stem = name.replace(/(?:_\d+)?\.png$/i, "");
        const key = titleKey(stem + ".png");
        if (key.length < 5 || !titles.has(key)) return;
        const record = records.get(key) ?? { stem, first: Infinity };
        if (record.stem !== stem) record.ambiguous = true;
        const number = /_(\d+)\.png$/i.exec(name);
        if (number) record.first = Math.min(record.first, Number(number[1]));
        records.set(key, record);
      });
    }
    const counts = { cover: 0, screen: 0 };
    const matched = new Set();
    let candidates = 0,
      bytes = 0;
    await visit(source, async (name, path) => {
      candidates++;
      const key = titleKey(
        gamebase ? name.replace(/_\d+\.png$/i, ".png") : name,
      );
      if (!titles.has(key)) return;
      let kind = category;
      if (gamebase) {
        const record = records.get(key);
        if (!/\.png$/i.test(name) || !record || record.ambiguous) return;
        const number = /_(\d+)\.png$/i.exec(name);
        if (number && Number(number[1]) !== record.first) return;
        kind = number ? "screen" : "cover";
      }
      if (matched.has(key + "/" + kind)) return;
      const file = await open(path, flags);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size > maxImageBytes || info.size < 24)
          return;
        const data = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
          const { bytesRead } = await file.read(
            data,
            offset,
            info.size - offset,
            offset,
          );
          if (!bytesRead) throw Error("Artwork changed while reading");
          offset += bytesRead;
        }
        const type = imageType(data);
        if (!type) return;
        if (
          gamebase &&
          kind === "cover" &&
          type === "image/png" &&
          data.readUInt32BE(16) > data.readUInt32BE(20)
        ) {
          if (Number.isFinite(records.get(key).first)) return;
          kind = "screen";
        }
        const hash = digest(data);
        if (!written.has(hash)) {
          await writeFile(join(output, hash), data, {
            flag: "wx",
            mode: 0o644,
          });
          written.add(hash);
          bytes += data.length;
        }
        for (const id of titles.get(key)) (items[id] ??= {})[kind] = hash;
        matched.add(key + "/" + kind);
        counts[kind]++;
      } finally {
        await file.close();
      }
    });
    stats[category] = { candidates, matched: matched.size, bytes, ...counts };
  }
  if (!written.size) throw Error("No images matched. Keep the previous cache.");
  await writeFile(
    join(output, "index.json"),
    JSON.stringify({ system, items }),
    { flag: "wx", mode: 0o644 },
  );
  return {
    system,
    files: Object.keys(items).length,
    images: written.size,
    ...stats,
  };
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await importArt(...process.argv.slice(2))));
}
