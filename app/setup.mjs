import { emulatorSystems } from "./systems.mjs";
import { canInstall, installApp } from "./pwa.mjs";

const steps = new Map([
  ["runtime", ["Emulators", "Install emulators"]],
  ["library", ["Game folders", "Connect your game folders"]],
  ["backup", ["Backups", "Back up or migrate"]],
  ["finish", ["Finish", "Open RasterPlay"]],
]);
const systems = [
  ["cpc", "Amstrad CPC"], ["amiga", "Amiga"],
  ...[...emulatorSystems].map(([id, entry]) => [id, entry.name]),
].sort(([, a], [, b]) => a.localeCompare(b));
const names = new Map(systems);

const $ = query => document.querySelector(query);
const esc = value => String(value).replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);
const action = (id, text, extra = "") =>
  `<button type="button" data-action="${id}" ${extra}>${text}</button>`;

let host, administrator, runtime;
let stage = "runtime";
let pairingCode, folderView, configPreview;
let release;
let busy = false;
let runtimePoll;

async function request(path, data) {
  const response = await fetch(path, data === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "The server could not complete the request.");
  return result;
}
const manager = (path, data) => request("/api/manage/" + path, data);
const setup = (path, data) => manager("setup/" + path, data);

async function refresh() {
  [host, administrator] = await Promise.all([request("/api/setup/status"), manager("status")]);
  runtime = administrator.authenticated ? await setup("status") : null;
  scheduleRuntimePoll();
}

function scheduleRuntimePoll() {
  clearTimeout(runtimePoll);
  if (runtime?.installation?.state !== "running") return;
  runtimePoll = setTimeout(async () => {
    try {
      runtime = await setup("status");
      host = runtime;
      if (runtime.installation?.state !== "running" && stage === "runtime" && !busy) render();
      scheduleRuntimePoll();
    } catch (error) {
      if (stage === "runtime") report(error.message, true);
    }
  }, 2000);
}

function report(message, error = false) {
  const feedback = $("#feedback");
  feedback.hidden = !message;
  feedback.textContent = message;
  feedback.classList.toggle("error", error);
}

function authMessage() {
  if (!administrator.enabled) return `<section class="card"><h3>Enable the library manager</h3>
    <p>Create a <code>games</code> folder beside <code>serve.mjs</code> or mount your games as <code>REPLAY_LIBRARY_ROOT</code>, then restart the server.</p></section>`;
  if (pairingCode) return `<section class="card"><h3>Approve this browser</h3>
    <p>Run the approval command on your RasterPlay host within 10 minutes.</p>
    <pre>node approve-library.mjs ${esc(pairingCode)}</pre>
    <p>For Docker Compose</p><pre>docker compose exec rasterplay node approve-library.mjs ${esc(pairingCode)}</pre>
    ${action("paired", "Check approval", 'class="primary"')}
    ${action("pair", "Request new code")}</section>`;
  if (administrator.pairing) return `<section class="card"><h3>Administrator access</h3>
    <p>Pair this browser with the server to install emulators, add game folders or migrate your layout.</p>
    ${action("pair", "Pair this browser", 'class="primary"')}</section>`;
  return `<form class="card" id="login"><h3>Administrator access</h3>
    <label class="form-field">Admin key <input name="token" type="password" autocomplete="current-password" required></label>
    <button class="primary">Sign in</button></form>`;
}

function labelCore(id) {
  const compatible = [...emulatorSystems.values()].filter(item =>
    item.core === id || item.alternatives.includes(id));
  return compatible.map(item => item.label).join(", ");
}

function runtimeStep() {
  const installation = runtime?.installation;
  const installStatus = {
    running: "Downloading and verifying pinned emulator files…",
    done: "Runtime files installed. Restart RasterPlay before launching a game.",
    failed: (installation?.installedBase ? "The base runtime installed. The optional core install failed. " :
      "Runtime installation failed. ") + "Check the server log for checksum, network or storage errors.",
  }[installation?.state];
  return `<section class="card">
    <div class="badge${host.runtimeReady ? "" : " pending"}">${host.runtimeReady ? "Base runtime installed" : "Base runtime needed"}</div>
    <p>The base runtime covers CPC, Amiga and consoles including NES, SNES, Game Boy and Mega Drive. You can add other cores below.</p>
  </section>${!runtime?.installerEnabled ? `<section class="card"><h3>Install on the host</h3>
    <p>Run the pinned installers from the RasterPlay checkout. Add one <code>--core</code> argument for each optional core you want.</p>
    <pre>uv run tools/install-runtime.py
uv run tools/install-cores.py --core pcsx_rearmed</pre>
    <p>With Compose, use <code>docker compose run --rm --no-deps rasterplay</code> followed by the Python installer command.</p>
    <pre>docker compose run --rm --no-deps rasterplay /opt/rasterplay-python/bin/python tools/install-runtime.py --vendor-dir /runtime</pre>
    <p>Restart RasterPlay after installation.</p></section>` : `
    <form class="card" id="runtime-install">
      <h3>Install or refresh pinned emulators</h3>
      <p>Stop any running games first. RasterPlay checks every download against the checksum in this app release. Supply your own firmware for systems that require it.</p>
      <label class="selection"><input type="checkbox" name="base" ${host.runtimeReady ? "" : "checked"}> Install or refresh the base runtime</label>
      <details ${host.runtimeReady ? "open" : ""}><summary>Optional emulator cores</summary>
        <div class="core-list">${runtime.cores.map(({ id, installed }) =>
          `<label><input type="checkbox" name="core" value="${esc(id)}">
            <span>${esc(id)} <small>${esc(labelCore(id) || "Optional core")} · ${installed ? "Installed" : "Available"}</small></span></label>`).join("")}</div>
      </details>
      <button class="primary" ${installation?.state === "running" ? "disabled" : ""}>Install selected</button>
      ${installStatus ? `<p role="status">${installStatus}</p>` : ""}
    </form>`}
    ${administrator.authenticated ? "" : authMessage()}`;
}

function suggestions() {
  if (!folderView) return "";
  const assigned = new Set(administrator.libraries.map(item => item.system));
  const reserved = new Set(assigned);
  const folders = folderView.folders.slice(0, 200);
  const libraryCount = folders.length;
  return libraryCount ? `<form class="card" id="folder-mapping"><h3>Review folder mappings</h3>
    <p>${libraryCount} ${libraryCount === 1 ? "folder" : "folders"} in ${esc(folderView.path || "Games")}. Existing system mappings are kept.</p>
    ${folderView.folders.length > libraryCount ? "<p>Showing the first 200 folders. Choose a narrower parent folder to see more.</p>" : ""}
    <div>${folders.map(({ name, system }, index) => {
      const guessed = system && !reserved.has(system) ? system : "";
      if (guessed) reserved.add(guessed);
      return `<label class="folder"><span>${esc(name)}</span><select name="${index}" aria-label="System for ${esc(name)}">
        <option value="">Skip this folder</option>${systems.filter(([id]) => !assigned.has(id))
        .map(([id, label]) => `<option value="${esc(id)}" ${id === guessed ? "selected" : ""}>${esc(label)}</option>`).join("")}
      </select></label>`;
    }).join("")}</div>
    <label class="selection"><input type="checkbox" name="refresh"> Rescan these folders automatically</label>
    <button class="primary">Scan and add folders</button></form>` :
    `<section class="card"><p>No system subfolders found in ${esc(folderView.path || "Games")}.</p></section>`;
}

function libraryStep() {
  return `<p>Point RasterPlay at the folders you already use. The scan reads games in place.</p>
    ${administrator.authenticated ? `
    <form class="card" id="folder-browse">
      <h3>Browse a games collection</h3>
      <p>For a RomM library mounted at Games, enter <code>roms</code> if it contains the platform folders there. Leave blank when Games is already the platform parent.</p>
      <label class="form-field">Folder inside Games <input name="folder" value="${esc(folderView?.path || "")}" maxlength="4096" placeholder="roms"></label>
      <button class="primary">Find system folders</button>
    </form>${suggestions()}
    <a href="/settings#library">Manage existing libraries in Settings</a>` : authMessage()}`;
}

function backupStep() {
  return `<p>Export the system-to-folder layout, then mount the same folder structure under Games on the new server.</p>
    ${administrator.authenticated ? `
    <div class="cards">
      <section class="card"><h3>Export layout</h3><p>Includes folders added through the Games library manager.</p>
        <a class="button" href="/api/manage/setup/export" download>Download layout</a>
      </section>
      <form class="card" id="read-backup"><h3>Import layout</h3>
        <label class="form-field">Layout file <input name="layout" type="file" accept="application/json,.json" required></label>
        <button>Review import</button>
      </form>
    </div>
    <section class="card"><h3>Automatic layout backups</h3>
      <p>RasterPlay keeps up to five previous folder layouts. Download a copy to restore on another server.</p>
      ${runtime.backups.length ? `<ul>${runtime.backups.map(({ id, createdAt }) =>
        `<li><a href="/api/manage/setup/backup?id=${encodeURIComponent(id)}" download>Download backup</a>
          · <time datetime="${esc(createdAt)}">${esc(new Date(createdAt).toLocaleString())}</time></li>`).join("")}</ul>`
        : "<p>No previous layouts yet.</p>"}
    </section>${configPreview ? `<form class="card" id="apply-backup"><h3>Review library layout</h3>
      <p>RasterPlay scans the selected folders. Libraries already configured for these systems are kept and the import will stop.</p>
      <ul>${configPreview.libraries.map(item => `<li>${esc(names.get(item.system) || item.system)} · ${esc(item.folder)}</li>`).join("")}</ul>
      <button class="primary">Import and scan</button></form>` : ""}` : authMessage()}
    <section class="card"><h3>Back up the full server</h3>
      <p>Stop RasterPlay and back up your server data directory, Compose configuration, and game storage. Keep firmware and save exports from the browsers where you play.</p>
      <p>For Compose, see the backup and rollback commands in <code>docs/self-hosting.md</code>.</p>
    </section>`;
}

function finishStep() {
  return `<p>Open the library and choose a system to play a local file or browse your shared folders.</p>
    <div class="actions"><a class="button primary" href="/">Open the library</a>
      ${host.demo && host.runtimeReady ? `
        <a class="button" href="/?demo=1">Play the CPC demo</a>
        <a class="button" href="/?demo=signal">Play Signal Shift</a>
        <a class="button" href="/?demo=moth">Play Moon Moth</a>` : ""}
    </div>
    ${host.demo && host.runtimeReady ? "<p>Use Left and Right in Signal Shift and the arrow keys in Moon Moth.</p>" : ""}
    <section class="card"><h3>Install on this device</h3>
      <p>Use your browser’s Install app or Add to Home Screen command on HTTPS or localhost.</p>
      ${canInstall() ? action("install-app", "Install RasterPlay") : ""}
    </section>
    <section class="card"><h3>Updates and rollback</h3>
      ${runtime ? `<p>Installed source · ${runtime.appRelease ? `<code>${esc(runtime.appRelease.slice(0, 12))}</code>` : "Source checkout"}</p>
        ${action("check-update", "Check public source")}
        ${release ? `<p>${runtime.appRelease === release.revision ? "This server is on the latest public commit." : "Latest public commit"} <code>${esc(release.revision)}</code></p>
          <p><a href="${esc(release.url)}">Review on GitHub</a></p>` : ""}` : ""}
      <p>Check for a public source revision here, then prepare the commit you reviewed on the host with <code>tools/update-app.mjs</code>. See <code>docs/self-hosting.md</code> for activation and rollback.</p>
    </section>${administrator.authenticated ? "" : authMessage()}`;
}

function render({ focus = false } = {}) {
  const index = [...steps.keys()].indexOf(stage);
  $("#steps").innerHTML = [...steps].map(([id, [label]]) =>
    `<a href="#${id}" ${stage === id ? 'aria-current="step"' : ""}>${label}</a>`).join("");
  $("#stage").textContent = steps.get(stage)[1];
  $("#content").innerHTML = { runtime: runtimeStep, library: libraryStep, backup: backupStep, finish: finishStep }[stage]();
  const pages = [...steps.keys()];
  const nav = (id, label) => `<a class="button" href="#${id}">${label}</a>`;
  $("#navigation").innerHTML = `<div>${index ? nav(pages[index - 1], "Back") : ""}</div>
    ${pages[index + 1] ? nav(pages[index + 1], "Continue") : '<a href="/settings">Back to Settings</a>'}`;
  if (focus) $("#stage").focus();
}

async function operate(change) {
  if (busy) return;
  busy = true;
  const buttons = [...$("#content").querySelectorAll("button:not(:disabled)")];
  for (const button of buttons) button.disabled = true;
  report("Working…");
  try {
    const message = await change();
    render();
    report(message);
  } catch (error) {
    report(error.message, true);
  } finally {
    busy = false;
    for (const button of buttons) button.disabled = false;
  }
}

$("#content").addEventListener("click", event => {
  const id = event.target.closest("[data-action]")?.dataset.action;
  if (id === "pair") operate(async () => {
    pairingCode = (await manager("pair", {})).code;
    return "Pairing code requested.";
  });
  if (id === "paired") operate(async () => {
    await refresh();
    if (!administrator.authenticated) throw Error("Approval is still pending. Run the command on the host and try again.");
    pairingCode = null;
    return "This browser is paired.";
  });
  if (id === "install-app") operate(async () => {
    await installApp();
  });
  if (id === "check-update") operate(async () => {
    release = await setup("check-update", {});
    return "Public source checked.";
  });
});

$("#content").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.target;
  const fields = new FormData(form);
  operate(async () => {
    switch (form.id) {
      case "login":
        await manager("login", { token: fields.get("token") });
        await refresh();
        return "Signed in.";
      case "runtime-install": {
        const base = fields.has("base"), cores = fields.getAll("core");
        if (!base && !cores.length) throw Error("Select the base runtime or an optional emulator core first.");
        await setup("install", { base, cores });
        await refresh();
        return;
      }
      case "folder-browse": {
        const path = fields.get("folder").trim();
        const params = new URLSearchParams({ root: "games", folder: path });
        folderView = { ...await manager("folders?" + params), path };
        return "Review the matched platform folders below.";
      }
      case "folder-mapping": {
        const libraries = folderView.folders.slice(0, 200).map(({ folder }, index) => ({
          root: "games", folder, system: fields.get(String(index)), autoScan: fields.has("refresh"),
        })).filter(item => item.system);
        if (!libraries.length) throw Error("Choose a system for at least one folder.");
        await importLayout({ schema: "rasterplay-library-layout", version: 1, libraries });
        folderView = null;
        return `Added ${libraries.length} system ${libraries.length === 1 ? "folder" : "folders"}.`;
      }
      case "read-backup": {
        const file = fields.get("layout");
        if (!file.size || file.size > 512 * 1024) throw Error("Choose a layout file under 512 KB.");
        let parsed;
        try { parsed = JSON.parse(await file.text()); }
        catch { throw Error("Choose a valid RasterPlay JSON layout."); }
        if (parsed?.schema !== "rasterplay-library-layout" || parsed.version !== 1 ||
            !Array.isArray(parsed.libraries) || !parsed.libraries.length ||
            parsed.libraries.length > systems.length || parsed.libraries.some(item =>
              !item || !names.has(item.system) || typeof item.folder !== "string" || item.folder.length > 4096)) {
          throw Error("Choose a RasterPlay library layout with at least one system folder.");
        }
        configPreview = parsed;
        return "Check the listed folders before importing.";
      }
      case "apply-backup":
        await importLayout(configPreview);
        configPreview = null;
        return "Layout imported and folders scanned.";
    }
  });
});

$("#content").addEventListener("change", event => {
  if (event.target.name === "layout") {
    configPreview = null;
    $("#apply-backup")?.remove();
  }
});

async function importLayout(layout) {
  await setup("import", layout);
  await refresh();
}

function navigate() {
  const target = location.hash.slice(1);
  stage = steps.has(target) ? target : "runtime";
  if (!host || !administrator) return;
  if (!busy) report();
  render({ focus: true });
}
window.addEventListener("hashchange", navigate);
window.addEventListener("rasterplay-install-ready", () => {
  if (stage === "finish" && administrator && !busy) render();
});

try {
  await refresh();
  navigate();
} catch {
  $("#stage").textContent = "Setup is unavailable";
  report("Reconnect to your RasterPlay server, then reload this page.", true);
}
