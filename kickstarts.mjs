// An optional shared store for the owner's Amiga Kickstart ROMs. It is off
// unless REPLAY_KICKSTART_DIR is set. Only known dumps are accepted, so it can
// never hold more than one file for each entry in the list.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { KICKSTARTS, identifyKickstart, kickstartById } from "./app/kickstart.mjs";
import { sameOrigin } from "./vault.mjs";

const maxBytes = Math.max(...KICKSTARTS.map(rom => rom.size));
const problem = (status, message) => Object.assign(Error(message), { status });

async function body(req) {
  if (!/^application\/octet-stream$/i.test(req.headers["content-type"] ?? ""))
    throw problem(415, "Send the Kickstart as a file.");
  const large = () => problem(413, "This file is too large for a Kickstart ROM.");
  if (Number(req.headers["content-length"]) > maxBytes) throw large();
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw large();
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}

export function kickstartApi({ kickstartDirectory = process.env.REPLAY_KICKSTART_DIR } = {}) {
  const directory = kickstartDirectory && resolve(kickstartDirectory);
  let enabled = false;
  if (directory) {
    const probe = join(directory, ".write-test-" + randomBytes(6).toString("hex"));
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(probe, "", { flag: "wx" });
      rmSync(probe);
      enabled = true;
    } catch {
      console.warn("Shared Kickstarts are off. Check that REPLAY_KICKSTART_DIR is writable.");
    }
  }
  const path = id => join(directory, id + ".rom");
  let uploads = 0;

  async function list() {
    const roms = [];
    for (const name of await readdir(directory)) {
      const rom = kickstartById(/^([a-f\d]{40})\.rom$/.exec(name)?.[1]);
      if (!rom) continue;
      const file = await stat(path(rom.id)).catch(() => null);
      if (file?.isFile() && file.size === rom.size) roms.push({ id: rom.id, addedAt: Math.round(file.mtimeMs) });
    }
    return roms;
  }

  return async (req, res, url, json) => {
    try {
      const action = url.pathname.slice("/api/kickstarts".length);
      if (req.method === "GET" && !action)
        return json({ enabled, roms: enabled ? await list() : [] });
      if (!enabled) throw problem(404, "Shared Kickstarts are not set up on this server.");
      const id = /^\/([a-f\d]{40})$/.exec(action)?.[1];
      if (req.method === "GET" && kickstartById(id)) {
        const bytes = await readFile(path(id)).catch(() => null);
        if (!bytes) throw problem(404, "This Kickstart is not on the server.");
        return res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        }).end(bytes);
      }
      if (req.method !== "POST") throw problem(404, "Not found.");
      if (!sameOrigin(req)) throw problem(403, "Open Settings from this server.");
      if (action === "/add") {
        if (uploads >= 4) throw problem(429, "The server is busy. Try again in a moment.");
        uploads++;
        try {
          const bytes = await body(req);
          const rom = await identifyKickstart(bytes);
          if (!rom) throw problem(422, "This is not a recognised Kickstart ROM.");
          const temporary = path(rom.id) + "." + randomBytes(6).toString("hex") + ".tmp";
          try {
            await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
            await rename(temporary, path(rom.id));
          } finally {
            await unlink(temporary).catch(() => {});
          }
          return json({ id: rom.id });
        } finally {
          uploads--;
        }
      }
      const removed = /^\/remove\/([a-f\d]{40})$/.exec(action)?.[1];
      if (!kickstartById(removed)) throw problem(404, "Not found.");
      await unlink(path(removed)).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      return json({ id: removed });
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (!req.complete) res.setHeader("Connection", "close");
      res.statusCode = error.status ?? 500;
      return json({ error: error.status ? error.message : "The server could not store or read its Kickstarts." });
    }
  };
}
