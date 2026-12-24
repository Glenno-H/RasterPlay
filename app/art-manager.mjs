import { clean, num } from "./settings-ui.mjs";

export const artKinds = {
  cover: "Cover",
  screen: "Screenshot",
  title: "Title screen",
  logo: "Logo",
};

const webTerms = { cover: "box art", screen: "screenshot", title: "title screen", logo: "logo png" };
const active = (job) => ["running", "paused"].includes(job?.state);
const option = (id, name) => `<option value="${clean(id)}">${clean(name)}</option>`;
const count = (value, singular) => `${num(value)} ${singular}${value === 1 ? "" : "s"}`;
const cacheSize = (bytes) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1048576) + " MiB";

const localImage = (url) => {
  if (typeof url !== "string") return "";
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin === window.location.origin && parsed.pathname.startsWith("/api/"))
      return clean(parsed.pathname + parsed.search);
  } catch {
    // An invalid preview is treated as unavailable.
  }
  return "";
};

async function request(action, data, signal) {
  const deadline = AbortSignal.timeout(data ? 30000 : 10000);
  const image = data instanceof Blob;
  const res = await fetch("/api/artwork/" + action, {
    cache: "no-store",
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    ...(data && {
      method: "POST",
      headers: { "X-RasterPlay": "1", "Content-Type": image ? data.type : "application/json" },
      body: image ? data : JSON.stringify(data),
    }),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload)
    throw Error(payload?.error || "Couldn’t reach the artwork service. Try again.");
  return payload;
}

const uploadTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const uploadLimit = 2 * 1048576, longestSide = 1200;

// Shrink large photos and scans here, so the server never has to decode one.
async function preparePicture(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw Error("Choose a PNG, JPEG, WebP or GIF image."); }
  try {
    const scale = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= uploadLimit && uploadTypes.includes(file.type)) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.88));
    if (!blob || blob.size > uploadLimit) throw Error("That image is too large. Choose a smaller one.");
    return blob;
  } finally { bitmap.close(); }
}

export function mountArtManager(panel, correction, systems, onCoverageChange, getGame) {
  let status, timer, pending = false, poll, selection, search, candidates = [];
  const owner = new AbortController();
  const ownsView = () => panel.isConnected && !owner.signal.aborted;
  panel.innerHTML = `
    <p class="art-manager-status" role="status">Checking the artwork service…</p>
    <button type="button" class="secondary art-retry" hidden>Retry connection</button>
    <div class="art-progress" hidden>
      <div class="between"><h3></h3><span class="art-progress-count"></span></div>
      <p class="art-progress-scope"></p>
      <progress aria-label="Artwork download progress"></progress>
      <p class="art-progress-stats"></p>
      <p class="art-progress-message" role="status" hidden></p>
      <div class="art-buttons">
        <button type="button" class="secondary" data-job="pause">Pause</button>
        <button type="button" class="secondary" data-job="resume">Resume</button>
        <button type="button" class="secondary" data-job="cancel">Cancel download</button>
      </div>
    </div>
    <form class="art-download" hidden>
      <fieldset class="art-fields">
        <div class="art-fields-pair">
          <label>System <select name="system"></select></label>
          <label>Provider <select name="provider"></select></label>
        </div>
        <fieldset class="art-kinds">
          <legend>Artwork types</legend>
          ${Object.entries(artKinds).map(([id, label]) =>
            `<label><input type="checkbox" name="kinds" value="${id}"${id === "logo" ? "" : " checked"}> ${label}</label>`
          ).join("")}
        </fieldset>
        <p class="art-hint">Screenshots and title screens are small. Covers and logos use the most space.</p>
        <button class="primary" type="submit">Download missing artwork</button>
      </fieldset>
    </form>
    <p class="art-cache"></p>
    <p class="art-manager-error" role="alert" hidden></p>`;

  const find = (selector) => panel.querySelector(selector);
  const download = find(".art-download");
  const controls = find(".art-fields");
  const progress = find(".art-progress");
  const retry = find(".art-retry");
  const connection = find(".art-manager-status");
  const jobButtons = [...panel.querySelectorAll("[data-job]")];
  const start = download.querySelector("button");
  const systemField = download.elements.system;
  const providerField = download.elements.provider;
  const kindFields = [...download.querySelectorAll("[name=kinds]")];

  function reportError(message = "") {
    const el = find(".art-manager-error");
    el.hidden = !message;
    el.textContent = message;
  }

  function choices(system, kind) {
    return (status?.providers ?? []).filter((provider) =>
      (system === "all"
        ? provider.systems.some((id) => Object.hasOwn(systems, id))
        : provider.systems.includes(system)) &&
      // Some catalogues are only for choosing a picture by hand.
      (kind ? provider.kinds.includes(kind) : !provider.manual),
    );
  }

  function updateOptions(field, values) {
    const html = values.map(([id, name]) => option(id, name)).join("");
    if (field.dataset.options === html) return;
    const selected = field.value;
    field.innerHTML = html;
    field.dataset.options = html;
    if (values.some(([id]) => id === selected)) field.value = selected;
  }

  function syncForm() {
    const supported = new Set(choices("all").flatMap((provider) => provider.systems));
    updateOptions(systemField, [
      ["all", "All connected systems"],
      ...Object.entries(systems).filter(([id]) => supported.has(id)),
    ]);
    const providers = choices(systemField.value);
    updateOptions(providerField, [["all", "All providers"], ...providers.map(({ id, name }) => [id, name])]);
    const kinds = new Set(providers
      .filter(({ id }) => providerField.value === "all" || providerField.value === id)
      .flatMap((provider) => provider.kinds));
    for (const field of kindFields) field.disabled = !kinds.has(field.value);
    start.disabled = !kindFields.some((field) => field.checked && !field.disabled);
    controls.disabled = pending || active(status?.job);
  }

  function show(next) {
    const previous = status?.job;
    status = next;
    const job = status?.job;
    retry.hidden = Boolean(status);
    download.hidden = !status?.enabled || !choices("all").length;
    const notice = !status
      ? "The artwork service is unavailable. You can still look up cached images."
      : !status.enabled
        ? status.reason || "Artwork downloads are disabled on this server."
        : !choices("all").length
          ? "No connected systems have a configured artwork provider."
          : "RasterPlay matches games by title and fills missing artwork. Downloads continue when you leave this page.";
    if (connection.textContent !== notice) connection.textContent = notice;
    const cache = find(".art-cache");
    cache.hidden = !status?.limit;
    if (status?.limit) cache.textContent = `${cacheSize(status.bytes)} of ${cacheSize(status.limit)} used by downloaded artwork`;
    syncForm();
    progress.hidden = !job;
    if (job) {
      const title = {
        running: "Downloading artwork",
        paused: "Download paused",
        cancelled: "Download cancelled",
        completed: "Download complete",
        failed: "Download stopped",
      }[job.state];
      const heading = progress.querySelector("h3");
      heading.textContent = title;
      const preparing = job.state === "running" && !job.total;
      progress.querySelector(".art-progress-count").textContent = preparing
        ? "Preparing game list…"
        : `${num(job.processed)} of ${num(job.total)} games checked`;
      const provider = status.providers.find(({ id }) => id === job.provider)?.name;
      const scope = job.systems.map((id) => systems[id] ?? id).join(", ");
      progress.querySelector(".art-progress-scope").textContent =
        [scope, provider ?? (job.provider === "all" ? "All providers" : job.provider),
          job.kinds.map((kind) => artKinds[kind]).join(", ")].filter(Boolean).join(" · ");
      const bar = progress.querySelector("progress");
      bar.max = Math.max(1, job.total);
      if (preparing) bar.removeAttribute("value");
      else bar.value = job.total ? job.processed : 0;
      progress.querySelector(".art-progress-stats").textContent =
        [`${count(job.downloaded, "image")} downloaded`, `${count(job.matched, "game")} matched`,
          job.failed ? count(job.failed, "error") : "", job.state === "running" && systems[job.system]].filter(Boolean).join(" · ");
      const message = progress.querySelector(".art-progress-message");
      message.hidden = !job.message;
      if (message.textContent !== (job.message ?? "")) message.textContent = job.message ?? "";
      for (const button of jobButtons) {
        button.hidden = !active(job) ||
          (button.dataset.job === "pause" && job.state !== "running") ||
          (button.dataset.job === "resume" && job.state !== "paused");
        button.disabled = pending;
      }
      if (job.downloaded !== (previous?.downloaded ?? 0) ||
          (previous?.id === job.id && active(previous) && !active(job)))
        onCoverageChange();
    }
    if (selection) syncCorrection();
  }

  function schedule() {
    clearTimeout(timer);
    if (ownsView() && !document.hidden)
      timer = setTimeout(load, active(status?.job) ? 1100 : 5000);
  }

  async function load() {
    if (pending || poll || !ownsView()) return;
    const current = (poll = new AbortController());
    try {
      const next = await request("status", undefined, current.signal);
      if (!current.signal.aborted && ownsView()) show(next);
    } catch {
      if (!current.signal.aborted && ownsView()) show(null);
    } finally {
      if (poll === current) poll = undefined;
      schedule();
    }
  }

  async function command(action, data, movingFocus) {
    if (pending) return;
    pending = true;
    poll?.abort();
    reportError();
    syncForm();
    jobButtons.forEach((button) => { button.disabled = true; });
    let next = status;
    try {
      next = await request(action, data);
    } catch (error) {
      if (ownsView()) reportError(error.message);
    } finally {
      pending = false;
      if (ownsView()) {
        show(next);
        if (movingFocus && document.activeElement === document.body) {
          (jobButtons.find((button) => !button.hidden) || start).focus({ preventScroll: true });
        }
        schedule();
      }
    }
  }

  retry.addEventListener("click", load);
  download.addEventListener("change", syncForm);
  download.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!status?.enabled || start.disabled || active(status.job)) return;
    const fields = new FormData(download);
    command("start", {
      system: systemField.value,
      provider: providerField.value,
      kinds: fields.getAll("kinds"),
    }, document.activeElement === start);
  });
  for (const button of jobButtons)
    button.addEventListener("click", () =>
      command(button.dataset.job, { id: status.job.id }, document.activeElement === button),
    );
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    if (document.hidden) poll?.abort();
    else load();
  }, { signal: owner.signal });

  const correctionForm = () => correction.querySelector("form");
  const resultList = () => correction.querySelector(".art-candidates");

  function message(text, error = false) {
    const element = correction.querySelector(error ? ".art-correction-error" : ".art-correction-status");
    element.textContent = text;
    element.hidden = !text;
  }

  function syncCorrection() {
    const form = correctionForm();
    const kind = form.elements.kind.value;
    const providers = choices(selection.system, kind);
    const availability = correction.querySelector(".art-replace-note");
    availability.textContent = !status?.enabled
      ? "Artwork catalogue search is unavailable."
      : !providers.length
        ? "No configured provider offers this artwork type for this system."
        : "";
    availability.hidden = !availability.textContent;
    updateOptions(form.elements.provider, [["all", "All providers"], ...providers.map(({ id, name }) => [id, name])]);
    form.querySelector(".art-replace-fields").disabled =
      !status?.enabled || !providers.length || selection.busy || selection.needsRefresh;
    form.elements.kind.disabled = selection.busy || selection.needsRefresh;
    for (const button of resultList().querySelectorAll("button"))
      button.disabled = !status?.enabled || selection.busy || selection.needsRefresh;
    const own = correction.querySelector(".art-own fieldset");
    own.disabled = !status?.enabled || selection.busy || selection.needsRefresh;
    const title = form.elements.query.value.replace(/\.[a-z0-9]{1,6}$/i, "").replace(/\s*[([].*$/, "").trim();
    correction.querySelector(".art-web").href = "https://www.google.com/search?" + new URLSearchParams({
      udm: "2", q: [title, systems[selection.system] ?? selection.system, webTerms[kind]].join(" "),
    });
    const isManual = selection.item.manual?.includes(kind);
    const clear = form.querySelector("[data-clear-art]");
    clear.hidden = selection.needsRefresh || !isManual;
    clear.disabled = !status?.enabled || selection.busy;
    correction.querySelector(".art-selection-note").textContent =
      selection.needsRefresh
        ? "Current artwork unavailable."
        : isManual
          ? "Using a manual selection."
          : selection.item.art?.[kind]
            ? "Using cached artwork."
            : "No image for this artwork type.";
    const current = correction.querySelector(".art-current-img");
    const hash = selection.item.art?.[kind];
    if (!selection.needsRefresh && /^[0-9a-f]{64}$/.test(hash ?? "")) {
      const src = `/api/${encodeURIComponent(selection.system)}/art/${hash}`;
      if (current.getAttribute("src") !== src) current.src = src;
      current.hidden = false;
    } else {
      current.hidden = true;
      current.removeAttribute("src");
    }
  }

  function resetResults() {
    search?.abort();
    candidates = [];
    resultList().replaceChildren();
    message("");
    message("", true);
  }

  async function lookUp(event) {
    event.preventDefault();
    const chosen = selection;
    const form = event.currentTarget;
    if (chosen.busy || !status?.enabled || form.querySelector(".art-replace-fields").disabled) return;
    const q = form.elements.query.value.trim();
    resetResults();
    if (!q) {
      message("Enter a title to search the catalogue.", true);
      return;
    }
    const current = (search = new AbortController());
    message("Searching the artwork catalogue…");
    try {
      const result = await request("search", {
        system: chosen.system,
        kind: form.elements.kind.value,
        provider: form.elements.provider.value,
        q,
      }, current.signal);
      if (current.signal.aborted || !ownsView()) return;
      candidates = result.items;
      const waiting = result.waiting?.length
        ? ` ${result.waiting.join(" and ")} is still getting its list. Search again in a minute for more.` : "";
      message((candidates.length ? count(candidates.length, "artwork result") + "."
        : waiting ? "Nothing yet." : "No artwork found. Try a shorter title, another provider or your own picture.") + waiting);
      resultList().innerHTML = candidates.map((item, index) => {
        const src = localImage(item.preview);
        const provider = status?.providers.find(({ id }) => id === item.provider)?.name ?? item.provider;
        return `<article class="art-candidate">
          <div class="art-preview">${src ? `<img src="${src}" alt="${clean(artKinds[item.kind] || "Artwork")} preview" loading="lazy">` : '<p>No preview</p>'}</div>
          <div class="art-candidate-copy"><h3>${clean(item.name)}</h3><p>${clean(provider)}</p></div>
          <button type="button" class="secondary" data-art-result="${index}" aria-label="Use artwork for ${clean(item.name)}">Use artwork</button>
        </article>`;
      }).join("");
    } catch (error) {
      if (current.signal.aborted || !ownsView()) return;
      message("");
      message(error.message, true);
    }
  }

  // Apply a catalogue result, store the player's own picture, or clear either.
  async function changeSelection(action, value) {
    const chosen = selection;
    if (!chosen || chosen.busy || chosen.needsRefresh || !status?.enabled) return;
    const form = correctionForm();
    const kind = form.elements.kind.value;
    if (action === "apply" && value?.kind !== kind) return;
    const versions = form.elements.versions.checked;
    const target = { system: chosen.system, game: chosen.item.id, kind, ...(versions && { versions }) };
    chosen.busy = true;
    search?.abort();
    syncCorrection();
    message(action === "clear" ? "Clearing manual artwork…" : "Saving selected artwork…");
    message("", true);
    let saved = false;
    try {
      let result;
      if (action === "upload") {
        const picture = await preparePicture(value);
        result = await request("upload?" + new URLSearchParams({ ...target, ...(versions && { versions: "1" }) }), picture);
      } else result = await request(action, value ? { ...target, provider: value.provider, id: value.id } : target);
      saved = true;
      if (ownsView()) onCoverageChange();
      if (selection !== chosen || !ownsView()) return;
      await getGame(chosen.system, chosen.item.id).then((item) => {
        chosen.item = item;
      });
      if (selection !== chosen || !ownsView()) return;
      resetResults();
      message((action === "clear" ? "Manual selection cleared" : "Artwork saved") +
        (result.games > 1 ? ` for ${num(result.games)} versions.` : "."));
    } catch (error) {
      if (selection !== chosen || !ownsView()) return;
      if (saved) {
        chosen.needsRefresh = true;
        resetResults();
      }
      message("");
      message(saved ? "The change was saved. Search for the game again to refresh its artwork." : error.message, true);
    } finally {
      chosen.busy = false;
      if (selection === chosen && ownsView()) {
        syncCorrection();
        if (!correction.contains(document.activeElement))
          correction.querySelector("h3").focus({ preventScroll: true });
      }
    }
  }

  function closeGame() {
    search?.abort();
    selection = undefined;
    correction.hidden = true;
    correction.replaceChildren();
  }

  function openGame(system, item, button) {
    if (selection?.busy) return;
    closeGame();
    selection = { system, item, busy: false, needsRefresh: false };
    correction.hidden = false;
    correction.innerHTML = `
      <div class="between"><div class="fill"><h3 tabindex="-1">${clean(item.name)}</h3><p>${clean(systems[system] ?? system)}</p></div>
        <button type="button" class="secondary" data-close-art>Close</button></div>
      <form class="art-correction-form">
        <label>Artwork type <select name="kind">${Object.entries(artKinds).map(([id, name]) => option(id, name)).join("")}</select></label>
        <div class="art-current">
          <img class="art-current-img" alt="Current artwork" hidden>
          <p class="art-selection-note"></p>
          <button type="button" class="secondary" data-clear-art hidden>Clear manual selection</button>
        </div>
        <label class="art-versions"><input type="checkbox" name="versions" checked> Change every version of this game</label>
        <p class="art-replace-note" hidden></p>
        <fieldset class="art-replace-fields">
          <legend>Find replacement artwork</legend>
          <div class="art-fields-pair">
            <label>Provider <select name="provider"></select></label>
            <label>Game title <input name="query" type="search" value="${clean(item.name.slice(0, 160))}" maxlength="160" required></label>
          </div>
          <button type="submit" class="primary">Search artwork</button>
        </fieldset>
      </form>
      <div class="art-own"><fieldset>
        <legend>Or use your own picture</legend>
        <p>Choose a file, drop one here, or copy a picture and paste it on this page.</p>
        <div class="art-own-actions">
          <label class="art-file">Choose a picture <input type="file" accept="${uploadTypes.join(",")}"></label>
          <a class="art-web" target="_blank" rel="noopener noreferrer">Find pictures on the web ↗</a>
        </div>
      </fieldset></div>
      <p class="art-correction-status" role="status" hidden></p>
      <p class="art-correction-error" role="alert" hidden></p>
      <div class="art-candidates"></div>`;
    const form = correctionForm();
    form.addEventListener("submit", lookUp);
    form.elements.kind.addEventListener("change", () => { resetResults(); syncCorrection(); });
    form.elements.provider.addEventListener("change", resetResults);
    form.elements.query.addEventListener("input", () => { resetResults(); syncCorrection(); });
    const own = correction.querySelector(".art-own");
    own.querySelector("input").addEventListener("change", ({ target }) => {
      if (target.files[0]) changeSelection("upload", target.files[0]);
      target.value = "";
    });
    for (const type of ["dragenter", "dragover"]) own.addEventListener(type, (event) => {
      event.preventDefault();
      own.classList.add("dropping");
    });
    own.addEventListener("dragleave", (event) => {
      if (!own.contains(event.relatedTarget)) own.classList.remove("dropping");
    });
    own.addEventListener("drop", (event) => {
      event.preventDefault();
      own.classList.remove("dropping");
      const [file] = event.dataTransfer.files;
      if (file) changeSelection("upload", file);
      else message("Save the picture first, then drop the file here. You can also copy and paste it.", true);
    });
    form.querySelector("[data-clear-art]").addEventListener("click", () => changeSelection("clear"));
    correction.querySelector("[data-close-art]").addEventListener("click", () => {
      closeGame();
      (button?.isConnected ? button : document.querySelector("h1"))?.focus();
    });
    resultList().addEventListener("click", (event) => {
      const button = event.target.closest("[data-art-result]");
      if (button) changeSelection("apply", candidates[Number(button.dataset.artResult)]);
    });
    syncCorrection();
    correction.querySelector("h3").focus();
  }

  document.addEventListener("paste", (event) => {
    const file = [...event.clipboardData?.files ?? []].find(({ type }) => type.startsWith("image/"));
    if (!selection || !file) return;
    event.preventDefault();
    changeSelection("upload", file);
  }, { signal: owner.signal });

  if (!document.hidden) load();
  return {
    openGame,
    closeGame,
    dispose() {
      owner.abort();
      poll?.abort();
      search?.abort();
      clearTimeout(timer);
    },
  };
}
