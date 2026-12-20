import { libraryApi } from "./library.mjs";
import { cores } from "./app/systems.mjs";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const corePaths = new Map();
for (const core of cores) {
  for (const pack of ["cores", "extra"]) {
    const path = "vendor/ejs/" + pack + "/" + core + "/";
    if (existsSync(new URL(path + "core.wasm.gz", import.meta.url))) {
      corePaths.set(core, path);
      break;
    }
  }
}

const assets = new Map([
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
  ...[...corePaths].flatMap(([core, directory]) =>
    [
      ["core.js", "core.js"],
      ["core.wasm", "core.wasm.gz"],
      ["core.json", "core.json"],
      ["build.json", "build.json"],
      ["license.txt", "license.txt"],
    ].map(([served, file]) => [
      "/cores/" + core + "/" + served,
      directory + file,
    ]),
  ),
  ...(corePaths.has("ppsspp") ? [["/cores/ppsspp/assets.zip", "vendor/ejs/extra/ppsspp-assets.zip"]] : []),
  ["/cores/prboom/prboom.wad", "vendor/ejs/cores/prboom/prboom.wad"],
  ...[
    "style.css",
    "browse.css",
    "manage.css", "manage.mjs", "collections.mjs", "collections.css",
    "catalogue.css",
    "catalogue.mjs",
    "art-manager.mjs",
    "preferences.mjs",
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
    if (req.method === "GET" && req.url === "/api/cores")
      return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify([...corePaths.keys()]));
    if ((req.method === "GET" && req.url.startsWith("/api/")) ||
        (req.method === "POST" && (req.url.startsWith("/api/artwork/") || req.url.startsWith("/api/manage/"))))
      return api(req, res);
    const path = assets.get(req.url);
    if (req.method !== "GET" || !path) return res.writeHead(404).end();
    try {
      const data = await readFile(new URL(path, import.meta.url));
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
            "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data: 'self'; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'self'; base-uri 'none'",
        })
        .end(data);
    } catch {
      res.writeHead(500).end("Missing player asset");
    }
  });
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const missing = [...assets.values()].find(path =>
    path.startsWith("vendor/") && !existsSync(new URL(path, import.meta.url)));
  if (missing) {
    const installer = missing.startsWith("vendor/ejs/extra/") ? "install-cores" : "install-runtime";
    console.error(`Missing ${missing}. Run "uv run tools/${installer}.py" and restart RasterPlay.`);
    process.exit(1);
  }
  const server = localServer();
  server.listen(Number(process.env.PORT || 5173), "127.0.0.1", () => {
    console.log(
      "RasterPlay running at http://127.0.0.1:" + server.address().port + "/",
    );
  });
}
