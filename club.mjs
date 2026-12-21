// Shared on this server only. Profiles are nicknames, not identities.
// Room offers are temporary. Neither game files nor streams pass through here.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { problem } from "./library-access.mjs";

export async function readAction(req, max = 32768) {
  const origin = process.env.REPLAY_PUBLIC_ORIGIN || (req.socket.encrypted ? "https://" : "http://") + req.headers.host;
  if (req.method !== "POST" || req.headers.origin !== origin ||
      !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
    throw problem(403, "Use this server's app.");
  let bytes = 0;
  const parts = [];
  for await (const part of req) {
    bytes += part.length;
    if (bytes > max) throw problem(413, "Request too large.");
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {}
  throw problem(400, "Invalid request.");
}

const key = /^[a-z0-9]{1,20}:[a-f0-9]{32}$/;
const valid = (s, length) => typeof s === "string" && s.trim() && s.length <= length;
const week = () => Math.floor((Date.now() / 86400000 + 3) / 7);
export function clubApi({state, readLibrary, readers}) {
  let db;
  function storage() {
    if (db) return db;
    if (!state) throw problem(403, "Set up shared server storage to use the household board.");
    const store = new DatabaseSync(join(state, "club.sqlite"));
    store.exec(`
      PRAGMA max_page_count = 4096;
      CREATE TABLE IF NOT EXISTS posts(
        id INTEGER PRIMARY KEY, kind TEXT, game TEXT, name TEXT, score INTEGER,
        content TEXT, week INTEGER, posted INTEGER);
      CREATE INDEX IF NOT EXISTS posts_game ON posts(game,kind,score);
    `);
    return db = store;
  }

  const rooms = new Map(), limits = new Map();
  function signal(action, data) {
    const now = Date.now();
    for (const [id, room] of rooms) if (room.end <= now) rooms.delete(id);
    const { code, sdp, host } = data;
    if (action === "offer" || action === "answer") {
      if (!valid(sdp, 24576) || !sdp.startsWith("v=0") || !sdp.includes("m=video"))
        throw problem(400, "Invalid video offer.");
    }
    if (action === "offer") {
      if (rooms.size >= 32) throw problem(429, "No rooms left. Try in two minutes.");
      const code = randomBytes(8).toString("hex"), host = randomBytes(24).toString("hex");
      rooms.set(code, { host, offer: sdp, end: now + 120000 });
      return { code, host };
    }
    const room = rooms.get(code);
    if (!room) throw problem(404, "Room closed or code expired.");
    if (action === "join" && !room.answer) return { sdp: room.offer };
    if (action === "answer" && !room.answer) {
      room.answer = sdp;
      return { ok: true };
    }
    if (host === room.host) {
      if (action === "cancel" || room.answer) rooms.delete(code);
      return { sdp: room.answer || "" };
    }
    throw problem(409, "Room unavailable.");
  }

  async function challenge() {
    const available = [];
    let total = 0;
    for (const system of [...readers.keys()].sort()) {
      const lib = await readLibrary(system).catch(() => null);
      if (!lib) continue;
      available.push([system, lib.entries]);
      total += lib.info.disks;
    }
    // Stable across clients throughout a UTC week for a given library.
    let slot = ((Math.imul(week(), 2654435761) >>> 0) % total);
    for (const [system, entries] of available)
      for (const { item } of entries.values())
        if (item.playable && !slot--) return { ...item, system };
    return null;
  }
  return async (req, res, url, json) => {
    try {
      const action = url.pathname.slice("/api/club/".length);
      if (req.method === "GET") {
        if (action === "weekly") return json({ item: await challenge(), week: week(), shared: !!state });
        if (action === "collections") return json(storage().prepare(
          "SELECT name,content FROM posts WHERE kind='collection' ORDER BY id DESC LIMIT 40").all());
        const game = url.searchParams.get("game");
        if (action !== "game" || !key.test(game)) throw problem(400, "Choose a game.");
        const query = storage();
        const best = query.prepare("SELECT name, max(score) score FROM posts WHERE game=? AND kind='score' AND week>=? GROUP BY name ORDER BY score DESC LIMIT 20");
        return json({ scores: best.all(game, 0), weekly: best.all(game, week()),
          reports: query.prepare("SELECT name, content FROM posts WHERE game=? AND kind='report' ORDER BY id DESC LIMIT 24").all(game) });
      }
      const data = await readAction(req);
      const addr = req.socket.remoteAddress, now = Date.now();
      for (const [id, t] of limits) if (t.end <= now) limits.delete(id);
      const limit = limits.get(addr) || { count: 0, end: now + 60000 };
      limits.set(addr, limit);
      limit.count += action === "poll" ? 1 : 6;
      if (limit.count > 240) throw problem(429, "Please wait a minute and try again.");
      if (["offer","join","answer","poll","cancel"].includes(action)) return json(signal(action, data));
      const { game, name, score, content } = data;
      const invalid = problem(400, "Check your game, nickname and entry.");
      if (!valid(name, 32)) throw invalid;
      if (action === "collection") {
        if (!valid(content?.title, 60) || !Array.isArray(content.members) ||
            !content.members.length || content.members.length > 200 ||
            !content.members.every(m => typeof m === "string" && key.test(m))) throw invalid;
      } else {
        if (typeof game !== "string" || !key.test(game)) throw invalid;
        const [system, id] = game.split(":");
        if (!readers.has(system) || !(await readLibrary(system)).entries.has(id)) throw invalid;
        if (action === "score") {
          if (!Number.isSafeInteger(score) || score < 0 || score > 999999999999) throw invalid;
        } else if (action !== "report" || !valid(content, 800)) throw invalid;
      }
      const query = storage();
      query.prepare("INSERT INTO posts(kind,game,name,score,content,week,posted) VALUES(?,?,?,?,?,?,?)")
        .run(action, action === "collection" ? "" : game, name.trim(), action === "score" ? score : 0,
          action === "collection" ? JSON.stringify({title: content.title, members: content.members}) :
          action === "report" ? content.trim() : "", week(), now);
      query.prepare("DELETE FROM posts WHERE kind=? AND id <= (SELECT id FROM posts WHERE kind=? ORDER BY id DESC LIMIT 1 OFFSET ?)")
        .run(action, action, action === "collection" ? 100 : action === "score" ? 5000 : 1500);
      return json({ ok: true });
    } catch (err) {
      res.statusCode = err.statusCode || 503;
      return json({ error: err.statusCode ? err.message : "Board unavailable." });
    }
  };
}
