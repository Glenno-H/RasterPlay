// Optional local cache. Only the import job sees the original artwork tree.
// An absent or damaged cache must never prevent search or gameplay.
import { constants } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";

export function imageType(data) {
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
    return "image/png";
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (/^GIF8[79]a/.test(data.toString("ascii", 0, 6))) return "image/gif";
  if (
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export const maxImageBytes = 2 * 1024 * 1024;
export const digest = (data) => createHash("sha256").update(data).digest("hex");

export async function attachArtwork(system, entries) {
  const dir = process.env["REPLAY_" + system.toUpperCase() + "_ART"];
  if (!dir || !isAbsolute(dir) || dir === "/") return;
  const allowed = new Set();
  try {
    const manifest = JSON.parse(
      await readFile(join(dir, "index.json"), "utf8"),
    );
    if (manifest?.system !== system || !manifest.items) return;
    for (const [id, files] of Object.entries(manifest.items)) {
      const entry = entries.get(id);
      if (!entry) continue;
      for (const kind of ["cover", "screen"]) {
        const key = files?.[kind];
        if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)) continue;
        allowed.add(key);
        (entry.item.art ??= {})[kind] = key;
      }
    }
  } catch {
    console.warn("Artwork unavailable for", system);
    return;
  }
  return async (key) => {
    if (!allowed.has(key)) return;
    const file = await open(
      join(dir, key),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > maxImageBytes) return;
      const bytes = Buffer.alloc(stat.size);
      const { bytesRead } = await file.read(bytes);
      if (bytesRead !== stat.size || digest(bytes) !== key) return;
      const type = imageType(bytes);
      if (type) return { bytes, type };
    } finally {
      await file.close();
    }
  };
}
