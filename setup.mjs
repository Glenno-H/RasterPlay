import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { systems } from "./formats.mjs";
import { problem } from "./library-access.mjs";
import { layoutSchema } from "./library-manager.mjs";
import { hidden } from "./scan-files.mjs";
import { appRelease, latestRelease } from "./tools/update-release.mjs";

const source = fileURLToPath(new URL(".", import.meta.url));
const run = promisify(execFile);
const actions = new Map([
  ["/api/setup/status", "GET"],
  ["/api/manage/setup/status", "GET"],
  ["/api/manage/setup/export", "GET"],
  ["/api/manage/setup/backup", "GET"],
  ["/api/manage/setup/import", "POST"],
  ["/api/manage/setup/check-update", "POST"],
  ["/api/manage/setup/install", "POST"],
]);

function pinLines(name) {
  return readFileSync(join(source, "tools", name), "utf8").split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith("#"))
    .map(line => line.split(/\s+/)[1]);
}

const optional = pinLines("extra.sha256").filter(name => name.endsWith(".data"))
  .map(name => name.split("-")[0]);
const base = pinLines("runtime.sha256").map(url => new URL(url).pathname.split("/").at(-1))
  .filter(name => name.endsWith("-legacy-wasm.data"))
  .map(name => name.replace("-legacy-wasm.data", ""));
const standardCore = ["core.js", "core.wasm.gz", "build.json", "core.json", "license.txt"];
const defaultRuntimeFiles = [
  "rvmplayer.cpc6128.0.1.1.min.js",
  "amiga/emulator.css", "amiga/src/emulator.js", "amiga/LICENSE.txt",
  ...["puae_libretro.js", "puae_libretro.wasm.gz", "build.json", "core.json", "license.txt"]
    .map(name => "amiga/cores/" + name),
  "ejs/cores/prboom/prboom.wad",
  ...base.filter(id => id !== "puae").flatMap(id =>
    standardCore.map(name => "ejs/cores/" + id + "/" + name)),
];

export function runtimeRoot() {
  return process.env.REPLAY_RUNTIME_ROOT || join(source, "vendor");
}

async function body(req) {
  // A custom request content type and an exact origin also protect paired sessions.
  const origin = process.env.REPLAY_PUBLIC_ORIGIN ||
    (req.socket.encrypted ? "https://" : "http://") + req.headers.host;
  if (req.headers.origin !== origin ||
      !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) {
    throw problem(403, "Use setup on this server.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512 * 1024) throw problem(413, "The setup file is too large.");
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw problem(400, "Invalid setup request.");
}

function libraryLayout(data) {
  if (data.schema !== layoutSchema || data.version !== 1 ||
      !Array.isArray(data.libraries) || !data.libraries.length ||
      data.libraries.length > systems.length) {
    throw problem(400, "Choose a RasterPlay library layout with at least one folder.");
  }
  const selected = new Set();
  return data.libraries.map(item => {
    const { system, root, folder, autoScan } = item || {};
    if (!systems.includes(system) || selected.has(system) || root !== "games" ||
        typeof folder !== "string" || folder.length > 4096 ||
        folder.split("/").some(name => !name || hidden(name))) {
      throw problem(400, "The layout contains a duplicate system or an invalid games folder.");
    }
    selected.add(system);
    return { system, root, folder, autoScan: autoScan === true };
  });
}

export function setupApi({ state, authorize, layout, readBackups, save } = {}) {
  const vendor = runtimeRoot();
  const installerEnabled = !!authorize && process.env.REPLAY_SETUP_INSTALL === "1" && isAbsolute(vendor);
  const demo = process.env.REPLAY_SETUP_DEMO === "1";
  let installation = null;
  let releaseCheck;

  const installed = (path) => existsSync(join(vendor, path));
  function publicStatus() {
    const runtimeReady = defaultRuntimeFiles.every(installed);
    return { runtimeReady, demo, needsSetup: !runtimeReady };
  }

  return async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    const json = (data, code = 200, headers = {}) =>
      res.writeHead(code, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...headers,
      }).end(JSON.stringify(data));
    try {
      if (!actions.has(path)) throw problem(404, "Setup action unavailable.");
      if (actions.get(path) !== req.method) throw problem(405, "Setup request method unavailable.");
      if (path === "/api/setup/status") return json(publicStatus());
      if (!state || !authorize) throw problem(403, "Enable the library manager first.");
      const data = req.method === "POST" ? await body(req) : {};
      if (!await authorize(req, res, "setup", data)) throw problem(401, "Sign in as the library administrator.");
      const action = path.split("/").at(-1);
      if (action === "status") {
        const backups = (await readBackups()).map(({ id, createdAt }) => ({ id, createdAt }));
        const cores = optional.map(id => ({
          id,
          installed: standardCore.every(name => installed("ejs/extra/" + id + "/" + name)) &&
            (id !== "ppsspp" || installed("ejs/extra/ppsspp-assets.zip")),
        }));
        return json({ ...publicStatus(), installerEnabled, installation, backups, appRelease, cores });
      }
      if (action === "export") {
        return json(layout(), 200,
          { "Content-Disposition": 'attachment; filename="rasterplay-library-layout.json"' });
      }
      if (action === "backup") {
        const backup = (await readBackups()).find(({ id }) => id === url.searchParams.get("id"));
        if (!backup) throw problem(404, "That layout backup is unavailable.");
        return json(backup.layout, 200,
          { "Content-Disposition": `attachment; filename="rasterplay-library-layout-${backup.createdAt.slice(0, 10)}.json"` });
      }
      if (action === "import") {
        const libraries = libraryLayout(data);
        await save(libraries, { replace: false });
        return json({ imported: libraries.length });
      }
      if (action === "check-update") {
        if (!releaseCheck || releaseCheck.expires < Date.now()) {
          releaseCheck = { expires: Date.now() + 60_000, result: latestRelease() };
        }
        try { return json(await releaseCheck.result); }
        catch { throw problem(502, "Could not check public RasterPlay releases. Try again in a minute."); }
      }
      if (!installerEnabled) throw problem(403, "Install runtime files from the host on this server.");
      if (installation?.state === "running")
        throw problem(409, "A runtime installation is already running.");
      const cores = data.cores ?? [];
      if (typeof data.base !== "boolean" || !Array.isArray(cores) ||
          cores.length > optional.length || new Set(cores).size !== cores.length ||
          cores.some(id => !optional.includes(id)) || !data.base && !cores.length) {
        throw problem(400, "Choose the base runtime or a pinned optional core.");
      }
      installation = { state: "running" };
      // Source installs use uv. Containers use their preinstalled Python environment.
      const python = process.env.REPLAY_INSTALL_PYTHON;
      const install = (script, args = []) => run(python || "uv", [
        ...(python ? [] : ["run"]),
        join(source, "tools", script), "--vendor-dir", vendor, ...args,
      ], {
        cwd: source, timeout: 45 * 60 * 1000, maxBuffer: 512 * 1024,
      });
      let installedBase = false;
      Promise.resolve().then(async () => {
        if (data.base) {
          await install("install-runtime.py");
          installedBase = true;
        }
        if (cores.length) await install("install-cores.py", cores.flatMap(id => ["--core", id]));
        installation = { state: "done", restartRequired: true };
      }).catch(error => {
        console.warn("RasterPlay runtime installer exited:", error.stderr?.trim() || error.code);
        installation = { state: "failed", installedBase };
      });
      return json({ state: "running" }, 202);
    } catch (error) {
      return json({
        error: error.statusCode ? error.message : "Unable to complete setup. Check the server configuration.",
      }, error.statusCode ?? 409);
    }
  };
}
