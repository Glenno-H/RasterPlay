import { constants } from "node:fs";
import {
  chmod,
  open,
  opendir,
  realpath,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { configuration, formatOf, summary } from "./library.mjs";

const system = process.argv[2] ?? "cpc";
const started = performance.now();
const paths = [];
// Never follow links, even if a subdirectory is replaced while scanning.
async function visit(location, folder = "") {
  const dir = await open(
    location,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const pinned = "/proc/self/fd/" + dir.fd;
    const entries = await opendir(pinned, { bufferSize: 256 });
    for await (const entry of entries) {
      const name = entry.name;
      if (
        name.startsWith(".") ||
        name.startsWith("@") ||
        name.startsWith("#recycle")
      )
        continue;
      const path = join(folder, name);
      if (entry.isDirectory()) await visit(join(pinned, name), path);
      else if (entry.isFile() && formatOf(name, system)) paths.push(path);
    }
  } finally {
    await dir.close();
  }
}

try {
  const { root, index } = configuration(system);
  const source = await realpath(root);
  const target = join(await realpath(dirname(index)), basename(index));
  if (source !== root || !relative(source, target).startsWith("../"))
    throw Error("Use a real source directory and an index outside it");
  await visit(source);
  if (!paths.length) throw Error("No " + system + " files found");
  const collator = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });
  paths.sort(
    (a, b) =>
      collator.compare(basename(a), basename(b)) ||
      collator.compare(a, b) ||
      (a === b ? 0 : a < b ? -1 : 1),
  );
  const data = {
    system,
    root,
    paths,
    scannedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started),
  };
  const temp = target + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await chmod(temp, 0o644);
    await rename(temp, target);
  } finally {
    await unlink(temp).catch(() => {});
  }
  console.log(JSON.stringify(summary(data)));
} catch (error) {
  console.error("Scan failed. Previous index retained.", error.message);
  process.exitCode = 1;
}
