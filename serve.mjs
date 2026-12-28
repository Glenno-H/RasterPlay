import { libraryApi } from "./library.mjs";
import { cores } from "./app/systems.mjs";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const runtime = process.env.REPLAY_RUNTIME_ROOT || fileURLToPath(new URL("vendor/", import.meta.url));
function asset(path) {
  return path.startsWith("vendor/") ? resolve(runtime, path.slice(7)) : new URL(path, import.meta.url);
}

const corePaths = new Map();
function refreshCores() {
  corePaths.clear();
  for (const core of cores) {
    for (const pack of ["cores", "extra"]) {
      const path = "vendor/ejs/" + pack + "/" + core + "/";
      if (existsSync(asset(path + "core.wasm.gz"))) {
        corePaths.set(core, path);
        break;
      }
    }
  }
}
refreshCores();

const assets = new Map([
  ["/setup", "app/setup.html"],
  ...["manifest.webmanifest","sw.js","offline.html","brand/pwa-192.png","brand/pwa-512.png","brand/pwa-maskable.png"]
    .map(path => ["/" + path, "app/" + path]),
  ...(process.env.REPLAY_SETUP_DEMO === "1" ? ["replay","signal","moth"].map(id => ["/demo/"+id+".dsk","demo/"+id+".dsk"]) : []),
  ["/", "app/index.html"],
  ["/settings", "app/settings.html"],
  ...["favicon-on-dark", "wordmark-on-dark", "wordmark-on-light"].map(
    (name) => ["/brand/" + name + ".svg", "app/brand/" + name + ".svg"],
  ),
  [
    "/amiga/cores/puae_libretro.wasm",
    "vendor/amiga/cores/puae_libretro.wasm.gz",
  ],
  ["/amiga", "app/amiga.html"],
  ["/amiga/LICENSE.txt", "vendor/amiga/LICENSE.txt"],
  ["/amiga.mjs", "app/amiga.mjs"],
  ...[
    "emulator.css",
    "src/emulator.js",
    "cores/puae_libretro.js",
    "cores/license.txt",
    "cores/core.json",
    "cores/build.json",
  ].map((f) => ["/amiga/" + f, "vendor/amiga/" + f]),
  ["/player", "app/player.html"],
  ["/emu", "app/emu.html"],
  ["/cores/prboom/prboom.wad", "vendor/ejs/cores/prboom/prboom.wad"],
  ...[
    "style.css",
    "setup.css", "setup.mjs", "pwa.mjs",
    "discover.css", "discover.mjs",
    "player-plus.css", "player-plus.mjs", "player-plus-store.mjs",
    "media.mjs", "club.mjs", "club.css", "cabinet.mjs", "health.mjs", "room.mjs", "extras.mjs",
    "browse.css",
    "manage.css", "manage.mjs", "collections.mjs", "collections.css",
    "catalogue.css",
    "catalogue.mjs",
    "art-manager.mjs",
    "preferences.mjs",
    "amiga-needs.mjs",
    "settings.css",
    "settings.mjs",
    "settings-ui.mjs",
    "main.mjs",
    "library.mjs",
    "versions.mjs",
    "saved-games.mjs",
    "player.mjs",
    "disk.mjs",
    "art.mjs",
    "scenes/header.mjs", "scenes/orbit.mjs", "scenes/keep.mjs",
    "scenes/metro.mjs", "scenes/reef.mjs", "scenes/drive.mjs",
    "kickstart.mjs",
    "firmware.mjs",
    "arcade.mjs",
    "ejs.mjs",
    "emu.mjs",
    "systems.mjs",
    "zip.mjs",
    "artwork.mjs",
  ].map((f) => ["/" + f, "app/" + f]),
  ["/engine.js", "vendor/rvmplayer.cpc6128.0.1.1.min.js"],
]);
const types = {
  png: "image/png",
  webmanifest: "application/manifest+json",
  svg: "image/svg+xml",
  html: "text/html; charset=utf-8",
  mjs: "text/javascript",
  js: "text/javascript",
  css: "text/css",
  gz: "application/wasm",
  txt: "text/plain",
  json: "application/json",
  dsk: "application/octet-stream",
  zip: "application/zip",
  wad: "application/octet-stream",
};

export function localServer(options) {
  const api = libraryApi(options);
  return createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/api/cores") {
      if (process.env.REPLAY_SETUP_INSTALL === "1") refreshCores();
      return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify([...corePaths.keys()]));
    }
    if ((req.method === "GET" && req.url.startsWith("/api/")) ||
        (req.method === "POST" && (req.url.startsWith("/api/club/") || req.url.startsWith("/api/vault/") || req.url.startsWith("/api/kickstarts/") || req.url.startsWith("/api/versions/") || req.url.startsWith("/api/artwork/") || req.url.startsWith("/api/manage/"))))
      return api(req, res);
    let path = assets.get(req.url.split("?")[0]);
    const core = /^\/cores\/([a-z0-9_]+)\/(core\.js|core\.wasm|build\.json|core\.json|license\.txt)$/.exec(req.url);
    if (core && corePaths.has(core[1]))
      path = corePaths.get(core[1]) + core[2] + (core[2] === "core.wasm" ? ".gz" : "");
    if (req.url === "/cores/ppsspp/assets.zip" && corePaths.has("ppsspp"))
      path = "vendor/ejs/extra/ppsspp-assets.zip";
    if (req.method !== "GET" || !path) return res.writeHead(404).end();
    try {
      const file = await open(asset(path));
      res
        .writeHead(200, {
          ...(path.endsWith(".gz") ? { "Content-Encoding": "gzip" } : {}),
          "Content-Type": types[path.split(".").pop()],
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Cache-Control": "no-cache",
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
          "Content-Security-Policy":
            "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src blob: data: 'self'; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'self'; base-uri 'none'",
        });
      await pipeline(file.createReadStream(), res);
    } catch {
      if (res.headersSent || res.destroyed) return res.destroy();
      res.writeHead(500).end("Missing player asset");
    }
  });
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const missing = [...assets.values()].find(path =>
    path.startsWith("vendor/") && !existsSync(asset(path)));
  if (missing && process.env.REPLAY_SETUP_INSTALL !== "1") {
    const installer = missing.startsWith("vendor/ejs/extra/") ? "install-cores" : "install-runtime";
    console.error(`Missing ${missing}. Run "uv run tools/${installer}.py" and restart RasterPlay.`);
    process.exit(1);
  }
  const server = localServer();
  server.listen(Number(process.env.PORT || 5173), process.env.REPLAY_BIND || "127.0.0.1", () => {
    console.log(
      "RasterPlay running at http://127.0.0.1:" + server.address().port + "/",
    );
  });
}
