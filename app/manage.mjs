import { emulatorSystems } from "./systems.mjs";
import { clean, icon, num } from "./settings-ui.mjs";

const names = { cpc: "Amstrad CPC", amiga: "Amiga", ...Object.fromEntries(
  [...emulatorSystems].map(([id, info]) => [id, info.name]),
) };
const systems = Object.entries(names).sort(([, a], [, b]) => a.localeCompare(b));
const titleOf = (id) => Object.hasOwn(names, id) ? names[id] : id;
const button = (action, label, kind = "secondary", glyph = "", disabled = false) =>
  `<button type="button" class="rp-${kind}" data-manage="${clean(action)}"${disabled ? " disabled" : ""}>${icon(glyph)}${clean(label)}</button>`;
const option = (value, label, selected = false) =>
  `<option value="${clean(value)}"${selected ? " selected" : ""}>${clean(label)}</option>`;
const gameCount = (count) => `${num(count ?? 0)} indexed ${count === 1 ? "file" : "files"}`;
const checked = (value) => value ? " checked" : "";
const formatBytes = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
function storageSize(bytes) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${formatBytes.format(bytes / 1024 ** index)} ${units[index]}`;
}

const fields = {
  alphabet: "First letter", region: "Region", year: "Year", genre: "Genre",
  publisher: "Publisher", release: "Release", custom: "Custom group",
};
const statuses = {
  ready: "Ready", duplicate: "Duplicate", ambiguous: "Needs a system", unrecognised: "Unrecognised",
  unsupported: "Unsupported", skipped: "Skipped", conflict: "Conflict",
};
const pageSize = 20;
const undoKey = "rasterplay.libraryOrganiser.undo";

function rememberedOperation() {
  try {
    const operation = JSON.parse(sessionStorage.getItem(undoKey));
    if (Date.parse(operation?.undoExpiresAt) > Date.now() && operation.operationId) return operation;
  } catch {
    // Closing and reopening the manager still works with storage disabled.
  }
}

function rememberOperation(operation) {
  try {
    if (operation?.operationId) sessionStorage.setItem(undoKey, JSON.stringify(operation));
    else sessionStorage.removeItem(undoKey);
  } catch {
    // Keep the current operation available while the manager is open.
  }
}

async function request(action, data, query) {
  const response = await fetch(`/api/manage/${action}${query ? "?" + new URLSearchParams(query) : ""}`, {
    cache: "no-store",
    ...(data !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-RasterPlay": "1" },
      body: JSON.stringify(data),
    }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = Error(result?.error || "Couldn’t reach the library manager. Try again.");
    error.status = response.status;
    throw error;
  }
  return result;
}

export async function openManager(system = "all") {
  const existing = document.querySelector(".rp-manage");
  if (existing?.open) return;
  const origin = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "rp-manage";
  dialog.setAttribute("aria-labelledby", "rp-manage-title");
  dialog.innerHTML = `
    <div class="rp-manage-frame">
      <div class="rp-manage-header"><div class="rp-manage-heading">
        <span class="rp-manage-mark">${icon("library")}</span><h2 id="rp-manage-title" tabindex="-1"></h2>
      </div><button class="rp-close" type="button" data-manage="done" aria-label="Close library manager">${icon("close")}</button></div>
      <div class="rp-manage-body"></div>
      <div class="rp-feedback" hidden role="status"></div>
      <div class="rp-manage-footer"></div>
    </div>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const heading = find("h2");
  const body = find(".rp-manage-body");
  const footer = find(".rp-manage-footer");
  const feedback = find(".rp-feedback");
  const close = find(".rp-close");
  let state, view, browsing, selected, edit, waiting = false, changed = false;
  let includeArtwork = false;
  let scope = Object.hasOwn(names, system) ? system : "all";
  let review = [];
  let organise = { root: "", folder: "", folders: [], overrides: Object.create(null) };
  let plan, operation = rememberedOperation(), pendingMove, overrideIndex;

  dialog.addEventListener("close", () => {
    dialog.remove();
    if (changed) location.reload();
    else origin?.focus();
  });
  dialog.addEventListener("cancel", (event) => {
    if (waiting) event.preventDefault();
  });
  dialog.showModal();

  function report(message = "", error = false) {
    feedback.hidden = !message;
    feedback.textContent = message;
    feedback.classList.toggle("rp-error", error);
    feedback.setAttribute("role", error ? "alert" : "status");
  }

  function page(name, title, content, actions) {
    view = name;
    heading.textContent = title;
    body.innerHTML = content;
    footer.innerHTML = actions;
    body.scrollTop = 0;
    report();
    heading.focus();
  }

  const done = () => button("done", "Done", "primary");
  const back = (where = "home") => button(where, "Back");
  const rootName = (id) => state.roots?.find((root) => root.id === id)?.name ?? id;
  const folderName = ({ root, folder }) => [rootName(root), folder].filter(Boolean).join(" / ");

  function home() {
    if (!state.enabled) {
      page("disabled", "Library management", `
        <h3>Library management is disabled</h3>
        <p>Create a <code>games</code> folder beside <code>serve.mjs</code> or set <code>REPLAY_LIBRARY_ROOT</code> to a shared games directory, then restart RasterPlay.</p>
        <a class="rp-link" href="/settings#setup" data-manage-link>Open setup instructions</a>`, done());
      return;
    }
    if (!state.authenticated) {
      if (state.pairing) {
        page("login", "Library management", `<p>Pair this browser with your RasterPlay server to manage game folders.</p>`,
          `${back("done")}${button("pair", "Pair this browser", "primary")}`);
        return;
      }
      page("login", "Library management", `
        <p>Enter the admin key from your RasterPlay server administrator to manage game folders.</p>
        <form id="rp-manage-login"><label>Admin key
          <input name="token" type="password" autocomplete="current-password" required>
        </label></form>`, `${button("done", "Cancel")}<button form="rp-manage-login" class="rp-primary" type="submit">Sign in</button>`);
      return;
    }
    const libraries = state.libraries.filter(({ system }) => scope === "all" || system === scope);
    page("home", "Library management", `
      <div class="rp-manage-toolbar">
        <label>System <select name="scope">${option("all", "All systems", scope === "all")}
          ${systems.map(([id, label]) => option(id, label, id === scope)).join("")}</select></label>
        ${button("add", "Add folders", "primary", "plus")}
      </div>
      ${libraries.length ? `<ul class="rp-library-list">${libraries.map((entry) => {
        const pos = state.libraries.indexOf(entry);
        const status = entry.online === false ? "Folder unavailable" : entry.scannedAt ? `Scanned ${new Date(entry.scannedAt).toLocaleString()}` : "";
        return `<li><div class="rp-library-copy"><h3>${clean(titleOf(entry.system))}</h3>
          <p>${entry.external ? "Configured on server" : clean(folderName(entry))}</p>
          <small>${gameCount(entry.files)}${entry.autoScan ? " · Auto-refresh" : ""}${status ? " · " + clean(status) : ""}</small>
        </div><div class="rp-actions">${button(`rescan:${pos}`, "Rescan", "secondary", "scan")}
          ${entry.external ? "" : button(`edit:${pos}`, "Edit folder")}</div></li>`;
      }).join("")}</ul>` : `<div class="rp-empty"><h3>${scope === "all" ? "No game folders yet" : `No folder for ${clean(titleOf(scope))}`}</h3>
        <p>Add a server folder to make its games available in RasterPlay.</p></div>`}
      <div class="rp-manage-links"><a class="rp-link" href="/settings#art" data-manage-link>Manage artwork</a>
        ${state.roots.some((root) => !root.destination) ? button("organise", "Library organiser", "link") : ""}
      </div>`, `${button("logout", "Sign out", "quiet")}${done()}`);
  }

  async function loadHome() {
    state = await request("status");
    home();
  }

  async function showBrowser(root, folder = "") {
    const result = await request("folders", undefined, { root, folder });
    browsing = { ...browsing, root, folder, ...result };
    browse();
  }

  async function startBrowse(mode, initial) {
    const roots = state.roots.filter((root) => !root.destination || mode !== "organise");
    if (!roots.length) throw Error("No server folders are available to browse.");
    browsing = { mode, roots };
    selected = new Map();
    await showBrowser(initial?.root ?? roots[0].id, initial?.folder ?? "");
  }

  function browse() {
    const { mode, roots, root, folder, folders, loose } = browsing;
    const single = mode !== "add";
    const source = mode === "organise";
    const parts = folder ? folder.split("/") : [];
    page("browse", source ? "Choose organise source" : mode === "edit" ? "Change game folder" : "Choose game folders", `
      <p>${source ? "Choose a source folder to preview. Its subfolders are included." : single ? "Choose a server folder for this system." : "Choose one folder per system. RasterPlay scans the files inside each folder and its subfolders."}</p>
      <label class="rp-field">Server location <select name="root">${roots.map(({ id, name }) => option(id, name, id === root)).join("")}</select></label>
      <nav class="rp-path" aria-label="Current folder">${button("path:0", rootName(root), "link")}
        ${parts.map((part, index) => `<span aria-hidden="true">/</span>${button(`path:${index + 1}`, part, "link")}`).join("")}</nav>
      <ul class="rp-folder-list">${folders.map((entry, index) => `<li>
        ${single ? "" : `<input type="checkbox" name="folder" value="${index}" aria-label="Select ${clean(entry.name)}"${checked(selected.has(JSON.stringify([root, entry.folder])))}>`}
        <button type="button" class="rp-folder" data-manage="folder:${index}"><span><strong>${clean(entry.name)}</strong>${entry.system ? `<small>${clean(titleOf(entry.system))} suggested</small>` : ""}</span>${icon("next")}</button></li>`).join("")}</ul>
      ${!folders.length ? '<p class="rp-empty">No subfolders here.</p>' : ""}
      ${loose ? `<small>${num(loose)} ${loose === 1 ? "file" : "files"} at this level</small>` : ""}`,
    `${back(mode === "edit" ? "edit-back" : source ? "organise-back" : "home")}<div class="rp-actions">
      ${folder || source ? button("current", single ? "Use this folder" : "Add this folder", "secondary", "", selected.has(JSON.stringify([root, folder]))) : ""}
      ${single ? "" : button("review", `Review selection (${selected.size})`, "primary", "", !selected.size)}</div>`);
  }

  function showReview() {
    const available = systems.filter(([id]) => !state.libraries.some((entry) => entry.system === id));
    page("review", "Assign systems", `
      <p>Confirm which system each folder belongs to. Games are available once the scan finishes.</p>
      <form id="rp-manage-review"><ul class="rp-library-list">${review.map((entry, index) => `
        <li><div class="rp-library-copy"><h3>${clean(folderName(entry))}</h3>
        ${entry.suggestion && !available.some(([id]) => id === entry.suggestion) ? `<small>${clean(titleOf(entry.suggestion))} already has a folder assigned.</small>` : ""}
        </div><label>System <select name="system-${index}" required>${option("", "Choose a system")}
        ${available.map(([id, label]) => option(id, label, id === entry.system)).join("")}</select></label></li>`).join("")}</ul>
        <label class="rp-checkbox"><input type="checkbox" name="autoScan"${checked(review[0]?.autoScan)}> Scan these folders daily</label>
        ${state.artworkEnabled ? `<div><label class="rp-checkbox"><input type="checkbox" name="artwork" aria-describedby="rp-artwork-detail"${checked(includeArtwork)}> Download missing covers after scanning</label>
        <p id="rp-artwork-detail">RasterPlay sends game titles to configured artwork providers.</p></div>` : ""}
        ${!available.length ? '<p>All systems have a folder. Edit an existing library to change its folder.</p>' : ""}
      </form>`, `${back("browse-back")}<button form="rp-manage-review" class="rp-primary" type="submit"${available.length ? "" : " disabled"}>Add and scan</button>`);
  }

  function showEdit() {
    page("edit", "Edit game folder", `
      <div class="rp-empty"><h3>${clean(titleOf(edit.system))}</h3><p>${clean(folderName(edit))}</p></div>
      <form id="rp-manage-edit"><label class="rp-checkbox"><input type="checkbox" name="autoScan"${checked(edit.autoScan)}> Scan this folder daily</label></form>
      <div class="rp-actions">${button("choose-edit", "Change folder")}${button("confirm-remove", "Remove folder", "danger")}</div>`,
    `${back()}<button form="rp-manage-edit" class="rp-primary" type="submit">Save changes</button>`);
  }

  function showRemove() {
    page("remove", "Remove game folder", `<p>Remove <strong>${clean(titleOf(edit.system))}</strong> from RasterPlay? The files in <strong>${clean(folderName(edit))}</strong> will stay on the server.</p>`,
      `${back("edit-back")}${button("remove", "Remove from library", "danger")}`);
  }

  const entryFor = ({ system, root, folder, autoScan }) => ({ system, root, folder, autoScan });
  async function save(entries, artwork = false) {
    const result = await request("save", { libraries: entries.map(entryFor), ...(artwork && { artwork: true }) });
    changed = true;
    if (!entries.some((entry) => entry.system === scope)) scope = "all";
    await loadHome();
    const message = entries.length > 1 ? "Game folders added and scanned." : "Game folder saved and scanned.";
    report(result.artworkMessage ? `${message} ${result.artworkMessage}` : message);
  }

  function showOrganiser() {
    const source = organise.root ? folderName(organise) : "No source selected";
    const ordered = [...organise.folders, ""];
    page("organise", "Library organiser", `
      <p>Preview an organised copy of a mixed game folder. RasterPlay groups files by system first.</p>
      <div class="rp-library-item"><div class="rp-library-copy"><h3>Source folder</h3><p>${clean(source)}</p></div>
        ${button("choose-source", organise.root ? "Change source" : "Choose source")}</div>
      <fieldset class="rp-organise-fields"><legend>Grouping inside each system</legend>
        ${ordered.slice(0, Object.keys(fields).length).map((field, index) => `<label>${index === 0 ? "First group" : "Then group by"}
          <select name="group" data-index="${index}">${option("", index ? "No further grouping" : "No additional grouping")}
          ${Object.entries(fields).filter(([id]) => id === field || !organise.folders.includes(id))
            .map(([id, label]) => option(id, label, id === field)).join("")}</select></label>`).join("")}
      </fieldset>
      ${state.canCopy ? quotaNote() : '<p class="rp-empty">Preview is available. Ask the server administrator to configure a destination to copy files.</p>'}
      ${operation?.operationId ? `<div class="rp-library-item"><p>Last operation ${clean(operation.mode)} · ${num(operation.applied)} files</p>${button("undo", "Undo last operation")}</div>` : ""}`,
    `${back()}${button("make-plan", "Preview organisation", "primary", "", !organise.root)}`);
  }

  function quotaNote() {
    return state.maxBytes > 0 ? `<p>Organised copies can use up to ${storageSize(state.maxBytes)} in total.</p>` : "";
  }

  async function preview(offset) {
    const data = offset === undefined
      ? { ...organise, offset: 0, limit: pageSize }
      : { planId: plan.planId, offset, limit: pageSize };
    plan = await request("preview", data);
    showPlan();
  }

  function showPlan() {
    const start = plan.total ? plan.offset + 1 : 0;
    const end = plan.offset + plan.rows.length;
    const summary = Object.entries(plan.summary ?? {}).filter(([id, count]) => statuses[id] && count > 0)
      .map(([id, count]) => `${num(count)} ${statuses[id].toLowerCase()}`).join(" · ");
    page("preview", "Review organised files", `
      <p>${plan.total ? `Showing ${num(start)}–${num(end)} of ${num(plan.total)} files` : "No files to organise"}${summary ? " · " + clean(summary) : ""}</p>
      <ol class="rp-library-list" start="${start}">${plan.rows.map((row, index) => `<li>
        <div class="rp-library-copy"><h3>${clean(row.source)}</h3>
        ${row.target ? `<p>${clean(row.target)}</p>` : ""}
        <small>${clean(statuses[row.status] ?? row.status)}${row.reason ? " · " + clean(row.reason) : ""}</small></div>
        ${button(`override:${index}`, "Edit", "secondary", "edit")}</li>`).join("")}</ol>
      <div class="rp-actions" aria-label="Preview pages">${button("prev", "Previous", "secondary", "", !plan.offset)}
        ${button("next", "Next", "secondary", "", end >= plan.total)}</div>`,
    `${back("organise-back")}<div class="rp-actions">
      ${plan.canMove ? button("move", "Move files", "secondary", "", !plan.summary?.ready) : ""}
      ${button("copy", "Copy files", "primary", "", !plan.canApply || !plan.summary?.ready)}</div>`);
  }

  function showOverride() {
    const row = plan.rows[overrideIndex];
    const settings = { ...row.metadata, ...organise.overrides[row.source] };
    page("override", "Edit file assignment", `<p>${clean(row.source)}</p>
      <form id="rp-manage-override"><label>System <select name="system">
        ${option("", row.system ? `Detect automatically (${titleOf(row.system)})` : "Detect automatically", !settings.system)}
        ${systems.map(([id, label]) => option(id, (row.candidates ?? []).includes(id) ? `${label} (suggested)` : label, id === settings.system)).join("")}</select></label>
        <div class="rp-override-fields">${Object.entries({ title: "Title", region: "Region", year: "Year", genre: "Genre", publisher: "Publisher", release: "Release", custom: "Custom group" })
          .map(([id, label]) => `<label>${label}<input maxlength="80" name="${id}" value="${clean(settings[id] ?? "")}"></label>`).join("")}</div>
        <label class="rp-checkbox"><input type="checkbox" name="skip"${checked(settings.skip)}> Skip this file</label>
      </form>`, `${back("plan-back")}<button form="rp-manage-override" class="rp-primary" type="submit">Update preview</button>`);
  }

  function showApply(move) {
    pendingMove = move;
    page("apply", move ? "Move organised files?" : "Copy organised files?", `
      <p>${move ? "RasterPlay will move the ready files out of the source folder. Rescan any libraries that use the source folder when the move finishes." : "RasterPlay will create copies of the ready files in the configured destination. The files in the source folder will stay there."}</p>
      <p>Files marked as duplicates, conflicts, or needing review will be skipped.</p>${quotaNote()}`,
    `${back("plan-back")}${button("apply", move ? "Move files" : "Copy files", move ? "danger" : "primary")}`);
  }

  async function apply() {
    const result = await request("apply", { planId: plan.planId, move: pendingMove });
    if (result.operationId) {
      operation = result;
      rememberOperation(operation);
      changed = true;
    }
    showOrganiser();
    const errors = result.errorCount ?? result.errors?.length ?? 0;
    const moved = result.moved ?? 0;
    const copied = result.applied - moved;
    const counts = pendingMove ? [`${num(moved)} moved`, ...(copied ? [`${num(copied)} copied with source retained`] : [])] : [`${num(copied)} copied`];
    counts.push(`${num(result.skipped ?? 0)} skipped`);
    if (errors) counts.push(`${num(errors)} ${errors === 1 ? "error" : "errors"}`);
    report(`${counts.join(" · ")}. ${pendingMove ? "Rescan libraries that use the source folder." : "Use Add folders to connect the organised folders."}`, errors > 0);
    if (result.errors?.length) showFileErrors(result.errors);
  }

  function showFileErrors(errors) {
    const list = document.createElement("ul");
    list.className = "rp-file-errors";
    for (const error of errors) {
      const item = document.createElement("li");
      item.textContent = typeof error === "string" ? error : [error.source, error.reason ?? error.error].filter(Boolean).join(" · ");
      list.append(item);
    }
    body.append(list);
  }

  async function run(work, message = "Working…") {
    if (waiting || !dialog.open) return;
    waiting = true;
    close.disabled = true;
    body.inert = footer.inert = true;
    report(message);
    try {
      await work();
      if (feedback.textContent === message) report();
    } catch (error) {
      if (error.status === 401 && state?.authenticated) {
        await loadHome();
      }
      if (view === "loading") page("offline", "Library management", `<p>Library management is unavailable.</p><a class="rp-link" href="/settings#setup" data-manage-link>Open setup instructions</a>`, `${button("retry", "Try again")}${done()}`);
      report(error.message, true);
    } finally {
      waiting = false;
      close.disabled = false;
      body.inert = footer.inert = false;
    }
  }

  let pairTimer;
  dialog.addEventListener("close", () => clearTimeout(pairTimer));
  async function pair() {
    const result = await request("pair", {});
    const expires = Date.now() + result.expiresIn * 1000;
    page("pair", "Pair this browser", `<p>Ask your RasterPlay server administrator to approve this code.</p>
      <output class="rp-pair-code">${clean(result.code)}</output>
      <p>On the server, run <code>node approve-library.mjs ${clean(result.code)}</code>.</p>
      <p>This browser opens the manager automatically once approved.</p>`, `${button("home", "Back")}${button("pair", "Get new code")}`);
    clearTimeout(pairTimer);
    async function check() {
      if (!dialog.open || view !== "pair") return;
      if (Date.now() >= expires) {
        report("This code expired. Get a new code to try again.", true);
        return;
      }
      try {
        const next = await request("status");
        if (!dialog.open || view !== "pair") return;
        if (next.authenticated) {
          state = next;
          home();
          return;
        }
      } catch {
        // Retry temporary connection errors while the code is valid.
      }
      pairTimer = setTimeout(check, 3000);
    }
    pairTimer = setTimeout(check, 3000);
  }

  dialog.addEventListener("change", (event) => {
    const field = event.target;
    if (field.name === "scope") {
      scope = field.value;
      home();
      find("[name=scope]")?.focus();
    } else if (field.name === "root") {
      run(() => showBrowser(field.value)).then(() => {
        const rootField = find("[name=root]");
        if (rootField) rootField.value = browsing.root;
      });
    } else if (field.name === "folder") {
      const entry = browsing.folders[Number(field.value)];
      const key = JSON.stringify([browsing.root, entry.folder]);
      if (field.checked) selected.set(key, { root: browsing.root, folder: entry.folder, suggestion: entry.system });
      else selected.delete(key);
      const next = find('[data-manage="review"]');
      next.textContent = `Review selection (${selected.size})`;
      next.disabled = !selected.size;
    } else if (field.name === "group") {
      const index = Number(field.dataset.index);
      if (field.value) organise.folders[index] = field.value;
      else organise.folders.splice(index);
      showOrganiser();
      find(`[name=group][data-index="${index}"]`)?.focus();
    }
  });

  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
    if (waiting) return;
    const data = new FormData(event.target);
    if (view === "login") {
      run(async () => {
        await request("login", { token: data.get("token") });
        await loadHome();
      }, "Signing in…");
    } else if (view === "review") {
      includeArtwork = data.has("artwork");
      review = review.map((entry, index) => ({ ...entry, system: data.get(`system-${index}`), autoScan: data.has("autoScan") }));
      if (new Set(review.map(({ system }) => system)).size !== review.length) {
        report("Choose a different system for each folder.", true);
        return;
      }
      run(() => save(review, includeArtwork), "Adding folders and scanning files…");
    } else if (view === "edit") {
      edit.autoScan = data.has("autoScan");
      run(() => save([edit]), "Saving folder and scanning files…");
    } else if (view === "override") {
      const { source } = plan.rows[overrideIndex];
      const previous = organise.overrides[source];
      const settings = Object.fromEntries([...data].filter(([name, value]) => name !== "skip" && value.trim()));
      organise.overrides[source] = { ...settings, skip: data.has("skip") };
      run(async () => {
        try {
          await preview();
        } catch (error) {
          if (previous) organise.overrides[source] = previous;
          else delete organise.overrides[source];
          throw error;
        }
      }, "Updating preview…");
    }
  });

  dialog.addEventListener("click", (event) => {
    const control = event.target.closest("[data-manage], [data-manage-link]");
    if (!control || waiting) return;
    if (control.hasAttribute("data-manage-link")) {
      if (location.pathname === control.pathname) {
        event.preventDefault();
        location.hash = control.hash;
        dialog.close();
      }
      return;
    }
    const [action, value] = control.dataset.manage.split(":");
    const index = Number(value);
    const entry = state?.libraries?.[index];
    switch (action) {
      case "done": dialog.close(); break;
      case "retry": run(loadHome); break;
      case "home": home(); break;
      case "pair": run(pair, "Getting a pairing code…"); break;
      case "logout": run(async () => {
        await request("logout", {});
        operation = undefined;
        rememberOperation();
        await loadHome();
      }); break;
      case "add": review = []; includeArtwork = false; run(() => startBrowse("add")); break;
      case "path": run(() => showBrowser(browsing.root, browsing.folder.split("/").slice(0, index).join("/"))); break;
      case "folder": run(() => showBrowser(browsing.root, browsing.folders[index].folder)); break;
      case "browse-back": browse(); break;
      case "current": {
        const { root, folder, mode } = browsing;
        if (mode === "edit") {
          Object.assign(edit, { root, folder });
          showEdit();
        } else if (mode === "organise") {
          if (root !== organise.root || folder !== organise.folder) organise.overrides = Object.create(null);
          Object.assign(organise, { root, folder });
          showOrganiser();
        } else {
          selected.set(JSON.stringify([root, folder]), { root, folder });
          control.disabled = true;
          const next = find('[data-manage="review"]');
          next.textContent = `Review selection (${selected.size})`;
          next.disabled = false;
          next.focus();
        }
        break;
      }
      case "review": {
        const assigned = new Set(state.libraries.map(({ system }) => system));
        const saved = review;
        review = [...selected.values()].map((folder) => {
          const previous = saved.find((entry) => entry.root === folder.root && entry.folder === folder.folder);
          const suggested = folder.suggestion || (selected.size === 1 && scope !== "all" ? scope : "");
          const id = previous?.system || suggested;
          const system = id && !assigned.has(id) ? id : "";
          if (system) assigned.add(system);
          return { ...folder, system, autoScan: previous?.autoScan ?? false };
        });
        showReview();
        break;
      }
      case "rescan": run(async () => {
        await request("rescan", { system: entry.system });
        changed = true;
        await loadHome();
        report(`${titleOf(entry.system)} was rescanned. You can also download artwork in Settings.`);
      }, `Scanning ${titleOf(entry.system)}…`); break;
      case "edit": edit = { ...entry }; showEdit(); break;
      case "edit-back": showEdit(); break;
      case "choose-edit":
        edit.autoScan = find("[name=autoScan]").checked;
        run(() => startBrowse("edit", { root: edit.root, folder: "" }));
        break;
      case "confirm-remove": showRemove(); break;
      case "remove": run(async () => {
        await request("remove", { system: edit.system });
        changed = true;
        await loadHome();
        report(`${titleOf(edit.system)} was removed from the library. Its files are still on the server.`);
      }, "Removing folder…"); break;
      case "organise": case "organise-back": showOrganiser(); break;
      case "choose-source": run(() => startBrowse("organise", organise.root ? organise : undefined)); break;
      case "make-plan": run(() => preview(), "Preparing preview…"); break;
      case "plan-back": showPlan(); break;
      case "prev": run(() => preview(Math.max(0, plan.offset - pageSize))); break;
      case "next": run(() => preview(plan.offset + pageSize)); break;
      case "override": overrideIndex = index; showOverride(); break;
      case "copy": case "move": showApply(action === "move"); break;
      case "apply": run(apply, pendingMove ? "Moving files…" : "Copying files…"); break;
      case "undo": run(async () => {
        let result;
        try {
          result = await request("undo", { operationId: operation.operationId });
        } catch (error) {
          if (error.status === 404) {
            operation = undefined;
            rememberOperation();
            showOrganiser();
          }
          throw error;
        }
        const errors = result.errors?.length ?? 0;
        if (!errors) {
          operation = undefined;
          rememberOperation();
        }
        if (result.undone) changed = true;
        showOrganiser();
        report(`${num(result.undone)} file ${result.undone === 1 ? "change" : "changes"} undone${errors ? ` · ${num(errors)} ${errors === 1 ? "error" : "errors"}` : ""}.`, errors > 0);
        if (errors) showFileErrors(result.errors);
      }, "Undoing changes…"); break;
    }
  });

  page("loading", "Library management", "<p>Checking the server…</p>", done());
  await run(loadHome, "");
}
