// Administrator access is separate from local player profiles. Pairing works
// without a reusable password. Only the server operator can approve a request.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const hash = text => createHash("sha256").update(text).digest();
const random = () => randomBytes(32).toString("hex");
const lifetime = 30 * 86400;

export const problem = (statusCode, message) => Object.assign(Error(message), { statusCode });

export async function approve(state, code) {
  if (!/^[A-F0-9]{8}$/.test(code)) throw Error("Invalid pairing code");
  const path = join(state, "request-" + code);
  const request = JSON.parse(await readFile(path, "utf8"));
  if (!/^[a-f0-9]{64}$/.test(request.id) || !(request.until > Date.now()))
    throw Error("Expired request");
  await rename(path, join(state, "approved-" + request.id));
}

export function libraryAccess(state, token) {
  const attempts = new Map();
  const key = token ? hash(token) : null;
  // A token change invalidates old sessions without storing the key on disk.
  const sessionId = value => key
    ? createHmac("sha256", key).update(value).digest("hex")
    : hash(value).toString("hex");
  const name = "rp_library";
  const cookie = (res, value, seconds) => res.setHeader("Set-Cookie",
    name + "=" + value + "; Path=/api/manage; HttpOnly; SameSite=Strict; Max-Age=" + seconds +
    (res.req.socket.encrypted || process.env.REPLAY_PUBLIC_ORIGIN?.startsWith("https://") ? "; Secure" : ""));
  async function session(res, value) {
    const data = { until: Date.now() + lifetime * 1000, paired: !key };
    await writeFile(join(state, "session-" + sessionId(value)), JSON.stringify(data), { flag: "wx", mode: 0o600 });
    cookie(res, value, lifetime);
  }
  async function load(path) {
    try {
      const info = JSON.parse(await readFile(path, "utf8"));
      if (info.until > Date.now()) return info;
      await unlink(path);
    } catch { /* No matching live session. */ }
  }
  async function cleanup() {
    for (const file of await readdir(state))
      if (/^(?:request-[0-9A-F]{8}|(?:approved|session)-[a-f0-9]{64})$/.test(file))
        await load(join(state, file));
  }
  const timer = setInterval(() => cleanup().catch(() => {}), 3600000);
  timer.unref();
  return async function authorize(req, res, action, data) {
    const value = req.headers.cookie?.match(/(?:^|;\s*)rp_library=([a-f0-9]{64})(?:;|$)/)?.[1];
    const id = value && sessionId(value);
    const file = join(state, "session-" + id);
    const pending = join(state, "approved-" + id);
    if (action === "logout") {
      if (value) await Promise.allSettled([unlink(file), unlink(pending)]);
      cookie(res, "", 0);
      return false;
    }
    if (action === "login" || action === "pair") {
      const address = req.socket.remoteAddress;
      const now = Date.now();
      for (const [addr, info] of attempts) if (info.until < now) attempts.delete(addr);
      const attempt = attempts.get(address) ?? { hits: 0, until: now + 60000 };
      attempts.set(address, attempt);
      if (++attempt.hits > 10) throw problem(429, "Too many attempts. Wait a minute and try again.");
      if (action === "login" && key && typeof data.token === "string" &&
          timingSafeEqual(key, hash(data.token))) {
        await session(res, random());
        return true;
      }
      if (action === "pair" && !key) {
        const challenge = random();
        const code = randomBytes(4).toString("hex").toUpperCase();
        await writeFile(join(state, "request-" + code), JSON.stringify({
          id: sessionId(challenge), until: now + 600000,
        }), { flag: "wx", mode: 0o600 });
        cookie(res, challenge, 600);
        return { code, expiresIn: 600 };
      }
      throw problem(401, "That administrator key was not accepted.");
    }
    if (!value) return false;
    const auth = await load(file);
    if (auth && auth.paired === !key) return true;
    if (!key && action === "status" && (await load(pending))?.id === id) {
      await unlink(pending);
      await session(res, random());
      return true;
    }
    return false;
  };
}
