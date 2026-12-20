// Open every directory by descriptor, including parents of a managed folder.
import { constants as C } from "node:fs";
import { open, opendir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

export const hidden = name => /^(?:[.@]|#recycle|_bios$|archive$)/i.test(name) ||
  /[\\/\x00-\x1f\x7f]/.test(name);
export const descriptor = dir => "/proc/self/fd/" + dir.fd;
const flags = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW;

export async function openFolder(path) {
  if (!path.startsWith("/") || resolve(path) !== path || path === "/")
    throw Error("Expected an absolute folder");
  let dir = await open("/", flags);
  try {
    for (const name of path.slice(1).split("/")) {
      const child = await open(join(descriptor(dir), name), flags);
      await dir.close();
      dir = child;
    }
    return dir;
  } catch (error) {
    await dir.close();
    throw error;
  }
}

export async function scanFiles(root, system, formatOf) {
  const started = performance.now();
  const paths = [];
  async function visit(dir, folder, depth) {
    try {
      if (depth > 96) throw Error("Directory tree too deep");
      const location = descriptor(dir);
      for await (const entry of await opendir(location, { bufferSize: 256 })) {
        if (hidden(entry.name)) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory())
          await visit(await open(join(location, entry.name), flags), path, depth + 1);
        else if (entry.isFile() && formatOf(entry.name, system)) paths.push(path);
      }
    } finally {
      await dir.close();
    }
  }
  await visit(await openFolder(root), "", 0);
  if (!paths.length) throw Error("No " + system + " files found");
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  paths.sort((a, b) => collator.compare(basename(a), basename(b)) ||
    collator.compare(a, b) || (a === b ? 0 : a < b ? -1 : 1));
  return { system, root, paths, scannedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started) };
}
