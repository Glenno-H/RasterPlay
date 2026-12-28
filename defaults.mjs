// Which version of a game starts first, chosen in Versions. Shared by everyone
// who uses this server. Choices are kept per file, not per title, so a change to
// the grouping rules can't lose them.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readAction } from "./club.mjs";
import { versionIds } from "./game-search.mjs";
import { problem } from "./library-access.mjs";

const reference = /^([a-z0-9]{1,24}):([a-f0-9]{32})$/;
const maximum = 20000;

export function defaultVersions({ state, readers, readLibrary }) {
  const file = state && join(state, "default-versions.json");
  const systems = new Map();
  let enabled = Boolean(file), queue = Promise.resolve();

  // The same object stays attached to a library, so a new choice shows at once.
  function choices(system) {
    if (!systems.has(system)) systems.set(system, { ids: new Set(), revision: 0, enabled });
    return systems.get(system);
  }

  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (saved?.version !== 1 || !Array.isArray(saved.games)) throw Error("Invalid file");
      for (const ref of saved.games.slice(0, maximum)) {
        const [, system, id] = reference.exec(ref) ?? [];
        if (id) choices(system).ids.add(id);
      }
    } catch (error) {
      // Leave a damaged file alone. The library works without it.
      if (error.code !== "ENOENT") {
        enabled = false;
        systems.clear();
        console.warn("Default versions are off. Check default-versions.json in the library state folder.");
      }
    }
  }

  async function change({ system, id, on }) {
    if (typeof system !== "string" || !readers.has(system) || typeof id !== "string" ||
        !/^[a-f0-9]{32}$/.test(id) || typeof on !== "boolean")
      throw problem(400, "Choose a game version.");
    const library = await readLibrary(system);
    if (!library.entries.get(id)?.item.playable) throw problem(404, "This version is no longer in the library.");
    const current = choices(system);
    const ids = new Set(current.ids);
    if (on) {
      for (const other of versionIds(system, library, id)) ids.delete(other);
      ids.add(id);
    } else ids.delete(id);
    const games = [...systems].flatMap(([name, saved]) =>
      [...(name === system ? ids : saved.ids)].map(game => name + ":" + game));
    if (games.length > maximum) throw problem(413, "Too many default versions are saved.");
    const temporary = file + "." + randomBytes(6).toString("hex") + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, games }), { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => {});
    }
    current.ids = ids;
    current.revision++;
    return { system, id, on };
  }

  async function handle(req, res, url, json) {
    try {
      if (url.pathname !== "/api/versions/default") throw problem(404, "Not found.");
      if (req.method !== "POST") throw problem(405, "Use POST to choose a version.");
      if (!enabled) throw problem(404, "This server has nowhere to save default versions.");
      const body = await readAction(req, 1024);
      const job = queue.then(() => change(body));
      queue = job.catch(() => {});
      return json(await job);
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (!req.complete) res.setHeader("Connection", "close");
      res.statusCode = error.statusCode ?? 500;
      return json({ error: error.statusCode ? error.message : "The server could not save this choice." });
    }
  }

  return { choices, handle };
}
