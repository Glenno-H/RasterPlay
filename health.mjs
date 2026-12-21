// Explicit admin jobs only. One bounded streaming read at a time, never part of indexing.
import { createHash, randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { readAction } from "./club.mjs";
import { problem } from "./library-access.mjs";

export function missingParts(entries) {
  const sets = new Map();
  for (const { path } of entries.values()) {
    const match = /\b(disk|disc|side|part)\s*(\d{1,2})\s*(?:of|\/)\s*(\d{1,2})\b/i.exec(path);
    if (!match) continue;
    const name = path.replace(match[0], match[1] + " # of " + match[3]);
    const set = sets.get(name) ?? { name, count: Number(match[3]), parts: new Set() };
    set.parts.add(Number(match[2]));
    sets.set(name, set);
  }
  const result = [];
  for (const { name, count, parts } of sets.values()) {
    const missing = Array.from({length: count}, (_,i) => i + 1).filter(i => !parts.has(i));
    if (missing.length) result.push({ name, missing });
  }
  return result;
}

export function healthApi({ authorize, librariesConfig, readLibrary, readDisk }) {
  let job;
  async function verify(task, selected) {
    const seen = new Map();
    try {
      for (const system of selected) {
        const config = librariesConfig.get(system);
        const { entries } = await readLibrary(system);
        for (const { path, item } of entries.values()) {
          if (task.cancelled || librariesConfig.get(system) !== config) {
            task.cancelled = true;
            return;
          }
          if (!item.playable) continue;
          const record = { system, id: item.id, path };
          try {
            const read = await readDisk(config, path);
            if (!read) throw Error();
            const sha1 = createHash("sha1"), sha256 = createHash("sha256");
            let crc = 0, size = 0;
            for await (const bytes of read.stream || [read.bytes ?? read]) {
              if (task.cancelled) return;
              sha1.update(bytes);
              sha256.update(bytes);
              crc = crc32(bytes, crc);
              size += bytes.length;
            }
            if (read.stream && size !== read.size) throw Error();
            record.size = size;
            record.sha1 = sha1.digest("hex");
            record.sha256 = sha256.digest("hex");
            record.crc = crc.toString(16).padStart(8, "0");
            const first = seen.get(record.sha256);
            if (first) {
              record.duplicate = first;
              task.duplicates++;
            } else seen.set(record.sha256, system + "/" + path);
            task.bytes += size;
          } catch { record.invalid = true; task.failed++; }
          task.rows.push(record);
        }
      }
    } catch { task.error = "Library unavailable. Run the check again after reconnecting it."; }
    finally { task.running = false; }
  }
  return async (req, res, url, json) => {
    try {
      const data = req.method === "POST" ? await readAction(req) : {};
      if (!authorize || !await authorize(req, res, "health", {})) throw problem(401, "Pair this browser in Manage libraries first.");
      if (req.method === "POST") {
        if (data.cancel && job?.id === data.cancel) job.cancelled = true;
        else {
          if (job?.running) throw problem(409, "A check is already running.");
          const ids = data.system === "all" ? [...librariesConfig.keys()] : [data.system];
          if (!ids.length || !ids.every(id => librariesConfig.has(id))) throw problem(400, "Choose a library.");
          job = { running: true, id: randomUUID(), bytes: 0, duplicates: 0, failed: 0, rows: [] };
          void verify(job, ids);
        }
      }
      if (url.searchParams.has("summary")) {
        const result = [];
        for (const system of librariesConfig.keys()) {
          try {
            const lib = await readLibrary(system);
            const missing = missingParts(lib.entries);
            let covers = 0;
            for (const {item} of lib.entries.values()) if (item.art?.cover) covers++;
            result.push({system, ...lib.info, covers, missing: missing.length, sets: missing.slice(0, 100)});
          } catch { result.push({ system, offline: true }); }
        }
        return json(result);
      }
      if (!job) return json({});
      const offset = Number(url.searchParams.get("offset") ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0) throw problem(400, "Invalid page.");
      const {rows, ...status} = job;
      return json({ ...status, checked: rows.length, rows: rows.slice(offset, offset + 500) });
    } catch (err) {
      res.statusCode = err.statusCode || 503;
      return json({error: err.statusCode ? err.message : "Check unavailable."});
    }
  };
}
