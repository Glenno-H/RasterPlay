import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, opendir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseBackup } from "./app/player-plus-store.mjs";

export const maxOnlineVault = 18 * 1024 ** 2;
const maxStorage = 144 * 1024 ** 2;
const maxVaults = 16;
const lifetime = 30 * 86400000;
const codePattern = /^[A-Za-z0-9_-]{43}$/;
let busy = false;

function error(status, message) {
  return Object.assign(Error(message), { status });
}
export function sameOrigin(req) {
  if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") return false;
  try {
    const origin = new URL(req.headers.origin);
    // TLS may terminate at the same-host reverse proxy.
    return ["http:", "https:"].includes(origin.protocol) &&
      origin.origin === req.headers.origin && origin.host === req.headers.host &&
      (!req.socket.encrypted || origin.protocol === "https:");
  } catch {
    return false;
  }
}
const oversized = () => error(413, "Online vault backups are limited to 18 MiB. Use an offline backup for larger saves.");

async function json(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
    throw error(415, "Use JSON for the save vault.");
  const length = Number(req.headers["content-length"] ?? maxOnlineVault);
  if (length > maxOnlineVault) throw oversized();
  const data = Buffer.allocUnsafe(length);
  let offset = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (offset + chunk.length > length) throw oversized();
    chunk.copy(data, offset);
    offset += chunk.length;
  }
  try {
    const body = JSON.parse(data.toString("utf8", 0, offset));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw error(400, "Invalid save vault request.");
}

export function vaultApi(options = {}) {
  const directory = resolve(process.env.REPLAY_LIBRARY_STATE || options.libraryState || ".rasterplay", "save-vault");
  let queue = Promise.resolve();
  const path = code => join(directory, createHash("sha256").update(code).digest("hex") + ".json");
  const serial = task => {
    const next = queue.then(task);
    queue = next.catch(() => {});
    return next;
  };
  async function load(code) {
    if (typeof code !== "string" || !codePattern.test(code)) throw error(400, "Enter a valid private vault code.");
    let handle;
    try {
      handle = await open(path(code), "r");
      const { size } = await handle.stat();
      if (size > maxOnlineVault) throw error(500, "Invalid stored save vault.");
      // Metadata is written first so updates can check the revision and
      // expiry without decoding the stored base64 states.
      const header = Buffer.alloc(128);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      const match = /^\{"revision":([1-9]\d*),"expires":(\d+),"backup":/.exec(header.toString("utf8", 0, bytesRead));
      if (!match) throw error(500, "Invalid stored save vault.");
      const [, revision, expires] = match;
      if (Number(expires) > Date.now()) return { handle, revision: Number(revision), size };
      await unlink(path(code));
    } catch (cause) {
      await handle?.close();
      if (cause.code !== "ENOENT") throw cause;
      throw error(404, "This vault code is invalid or expired.");
    }
    await handle.close();
    throw error(404, "This vault code is invalid or expired.");
  }
  async function write(code, value, oldSize = 0) {
    const encoded = JSON.stringify(value);
    const size = Buffer.byteLength(encoded);
    if (size > maxOnlineVault) throw oversized();
    const storage = await cleanExpired();
    if ((!oldSize && storage.count >= maxVaults) || storage.size - oldSize + size > maxStorage - maxOnlineVault)
      throw error(507, "This server has reached its save vault limit.");
    const file = path(code);
    const temporary = file + "." + randomBytes(8).toString("hex") + ".tmp";
    try {
      await writeFile(temporary, encoded, { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
  async function cleanExpired() {
    let count = 0;
    let size = 0;
    for await (const entry of await opendir(directory)) {
      const scratch = /^[a-f0-9]{64}\.json\.[a-f0-9]{16}\.tmp$/.test(entry.name);
      if (!entry.isFile() || !scratch && !/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
      const file = join(directory, entry.name);
      // Expiry is set from the last upload, which also controls mtime.
      const metadata = await stat(file);
      if (metadata.mtimeMs + (scratch ? 3600000 : lifetime) <= Date.now()) await unlink(file);
      else {
        count++;
        size += metadata.size;
      }
    }
    return { count, size };
  }
  const cleanup = setInterval(() => serial(cleanExpired).catch(() => {}), 3600000);
  cleanup.unref();
  const operations = new Set(["create", "download", "upload", "delete"]);
  return async (req, res) => {
    const route = req.url.split("?")[0];
    if (!route.startsWith("/api/vault/")) return false;
    const operation = route.slice("/api/vault/".length);
    let acquired = false;
    let finished, deadline;
    const release = () => {
      if (!acquired) return;
      acquired = false;
      clearTimeout(deadline);
      busy = false;
    };
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    const reply = (status, value) => {
      if (res.destroyed || res.headersSent) return;
      res.writeHead(status, headers);
      res.end(JSON.stringify(value));
    };
    try {
      if (!operations.has(operation)) throw error(404, "Vault route not found.");
      if (req.method !== "POST") throw error(405, "Use POST for the save vault.");
      if (!sameOrigin(req)) throw error(403, "Open the save vault from this server.");
      // A client can receive its whole answer just before this server notices.
      // Give the previous request a moment before turning the next one away.
      for (let tries = 0; busy && tries < 10; tries++)
        await new Promise(resolve => setTimeout(resolve, 25));
      if (busy) throw error(429, "The save vault is busy. Try again.");
      busy = true;
      acquired = true;
      finished = new Promise(resolve => {
        const done = () => {
          res.off("finish", done);
          res.off("close", done);
          resolve();
        };
        res.once("finish", done);
        res.once("close", done);
      });
      // Keep the shared slot through backpressure on slow downloads, with an
      // absolute deadline across request reception, processing and response.
      deadline = setTimeout(() => res.destroy(), 60000);
      deadline.unref();
      const body = await json(req);
      let backup;
      if (operation === "upload" || operation === "create") {
        try {
          backup = { version: 1, checkpoints: parseBackup(body.backup) };
        } catch (cause) {
          throw error(400, cause.message);
        }
      }
      const value = await serial(async () => {
        if (operation === "create") {
          await mkdir(directory, { recursive: true, mode: 0o700 });
          const code = randomBytes(32).toString("base64url");
          const expires = Date.now() + lifetime;
          await write(code, { revision: 1, expires, backup });
          return { code, revision: 1, expires };
        }
        const current = await load(body.code);
        if (operation === "download") return current;
        await current.handle.close();
        if (operation === "delete") {
          await unlink(path(body.code));
          return { deleted: true };
        }
        if (body.revision !== current.revision)
          throw error(409, "The vault changed on another device. Download it before uploading.");
        const revision = current.revision + 1;
        const expires = Date.now() + lifetime;
        await write(body.code, { revision, expires, backup }, current.size);
        return { revision, expires };
      });
      if (operation === "download") {
        if (res.destroyed) await value.handle.close();
        else {
          res.writeHead(200, { ...headers, "Content-Length": value.size });
          // A following request may arrive after finish but before pipeline
          // resolves while closing the file descriptor.
          res.once("finish", release);
          await pipeline(value.handle.createReadStream(), res);
        }
      } else reply(200, value);
    } catch (cause) {
      reply(cause.status || 500, { error: cause.status ? cause.message : "Save vault unavailable." });
    } finally {
      req.resume();
      if (acquired) {
        await finished;
        release();
      }
    }
    return true;
  };
}
