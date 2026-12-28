const pageSize = 30;
const groupedTitles = new WeakMap();

function versionButton(item, title) {
  const button = document.createElement("button");
  const count = item.versionCount.toLocaleString("en-AU");
  button.type = "button";
  button.className = "versions-button";
  button.dataset.versions = item.id;
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-label", count + " versions of " + title);
  button.title = count + " versions";
  button.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="7" width="13" height="13" rx="2"></rect>
      <path d="M8 3h11a2 2 0 0 1 2 2v11"></path>
    </svg>
    <span class="versions-count"></span><span class="versions-word">versions</span>`;
  button.querySelector(".versions-count").textContent = count;
  groupedTitles.set(button, { item, title });
  return button;
}

export function decorateRow(li, item, shortLabel) {
  const description = li.querySelector(".description");
  const title = description.querySelector(".game-title");
  const line = document.createElement("div");
  const platform = document.createElement("span");
  line.className = "platform-title";
  platform.className = "platform-badge";
  platform.textContent = shortLabel;
  title.before(line);
  line.append(platform, title);
  if (item.versionCount > 1) {
    const button = versionButton(item, title.textContent || item.name);
    if (document.body.dataset.mode === "list")
      li.querySelector(".play, .indexed").before(button);
    else
      li.append(button);
  }
}

export function decorateSpotlight(item, shortLabel) {
  const actions = document.querySelector("#spotlight .actions");
  actions.querySelector(".versions-button")?.remove();
  if (item.versionCount > 1) {
    const title = document.querySelector("#spot-title");
    const button = versionButton(item, title.textContent || item.name);
    button.title += " · " + shortLabel;
    actions.append(button);
  }
}

export function setupVersions({ play, heart, photo, label, groupDisks, collectionButton, filters, changed }) {
  const dialog = document.createElement("dialog");
  dialog.id = "versions-dialog";
  dialog.setAttribute("aria-labelledby", "versions-title");
  dialog.innerHTML = `
    <div class="versions-header">
      <div>
        <p class="versions-platform overline"></p>
        <h2 id="versions-title"></h2>
      </div>
      <button type="button" class="versions-close" aria-label="Close versions" autofocus>×</button>
    </div>
    <div class="versions-content">
      <p class="versions-status" role="status"></p>
      <ul class="versions-list"></ul>
      <button type="button" class="versions-more" hidden>Load more</button>
    </div>`;
  document.body.append(dialog);
  const title = dialog.querySelector("h2");
  const platform = dialog.querySelector(".versions-platform");
  const closeButton = dialog.querySelector(".versions-close");
  const content = dialog.querySelector(".versions-content");
  const status = dialog.querySelector(".versions-status");
  const list = dialog.querySelector(".versions-list");
  const more = dialog.querySelector(".versions-more");
  const template = document.querySelector("#entry").content;
  let active;

  function close(restoreFocus = true) {
    const origin = active?.origin;
    active?.controller.abort();
    active = undefined;
    dialog.close();
    if (restoreFocus && !origin?.isConnected) {
      // Changing the default redraws the card. Return to its new button.
      const position = origin?.closest("li")?.ariaPosInSet;
      const card = document.querySelector(position
        ? `#results li[aria-posinset="${position}"] .versions-button` : "#spotlight .versions-button");
      (card ?? document.querySelector("#heading")).focus({ preventScroll: true });
    }
  }

  // The choice is kept on the server, so it's the same on every device.
  function defaultButton(item, selection) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "version-default";
    button.dataset.default = item.id;
    markDefault(button, item.default === true);
    button.addEventListener("click", async () => {
      if (selection.saving) return;
      selection.saving = true;
      const on = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-busy", "true");
      try {
        const response = await fetch("/api/versions/default", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ system: item.system, id: item.id, on }),
        });
        if (!response.ok) throw Error((await response.json().catch(() => ({}))).error);
        changed?.();
        if (active !== selection) return;
        for (const other of list.querySelectorAll(".version-default"))
          markDefault(other, on && other === button);
        // Clearing a choice can move it to a later page. Overlap by one row.
        selection.offset = Math.max(0, selection.offset - 1);
        status.textContent = on
          ? "This version now starts first, on every device that uses this server."
          : "RasterPlay picks the version again.";
      } catch (error) {
        if (active === selection) status.textContent = error.message || "Couldn’t save this choice.";
      } finally {
        selection.saving = false;
        button.removeAttribute("aria-busy");
      }
    });
    return button;
  }

  function markDefault(button, on) {
    button.setAttribute("aria-pressed", on);
    button.textContent = on ? "✓ Starts by default" : "Start this version by default";
    button.title = on ? "Select again to let RasterPlay pick" : "Play this version from the main card";
  }

  function releaseRow(item, selection) {
    const row = document.createElement("li");
    row.className = "version-row";
    const copy = document.createElement("div");
    copy.className = "version-copy";
    const name = document.createElement("p");
    name.className = "version-name";
    name.textContent = item.name;
    const format = document.createElement("span");
    format.className = "version-format";
    format.textContent = item.set
      ? item.set.length + " disks"
      : item.format.toUpperCase();
    if (item.folder) format.textContent += " · " + item.folder;
    copy.append(name, format);
    if (selection.canSetDefault && item.playable !== false) copy.append(defaultButton(item, selection));

    const star = template.querySelector(".favourite").cloneNode(true);
    heart(star, item);
    const launch = template.querySelector(".play").cloneNode(true);
    if (item.playable === false) {
      launch.disabled = true;
      launch.textContent = "Indexed only";
    } else {
      launch.setAttribute("aria-label", "Play " + item.name);
      launch.addEventListener("click", () => {
        const origin = selection.origin.isConnected
          ? selection.origin
          : document.querySelector("#heading");
        close(false);
        const trigger = document.createElement("button");
        play(trigger, item, origin);
        trigger.click();
      });
    }
    const actions = document.createElement("div");
    actions.className = "version-actions";
    actions.append(launch, star);
    if (collectionButton) actions.append(collectionButton(item));
    row.append(photo(item, "screen"), copy, actions);
    return row;
  }

  async function loadPage(selection) {
    const { item, controller } = selection;
    // Resolve the same group that supplied the card, including disk sides.
    const filter = groupDisks ? "games" : "disks";
    const params = new URLSearchParams({
      ...selection.filters,
      system: item.system,
      filter,
      versions: item.id,
      limit: pageSize,
      offset: selection.offset,
    });
    more.setAttribute("aria-disabled", "true");
    status.textContent = "Loading versions…";
    try {
      const response = await fetch("/api/games?" + params, { signal: controller.signal });
      if (!response.ok) throw Error("Versions unavailable");
      const { items, total, canSetDefault } = await response.json();
      if (active !== selection) return;
      // In single-disk mode a "version" is one disk, so there's nothing to pick.
      selection.canSetDefault = canSetDefault === true && groupDisks && total > 1;
      const rows = items.filter(({ id }) => !selection.seen.has(id)).map((release) => releaseRow(release, selection));
      const fromMore = document.activeElement === more;
      list.append(...rows);
      selection.offset += items.length;
      for (const { id } of items) selection.seen.add(id);
      const loaded = selection.seen.size;
      status.textContent = loaded
        ? (loaded < total ? loaded + " of " + total : total) + " versions"
        : "No versions are available.";
      more.textContent = "Load more";
      more.hidden = loaded >= total || items.length === 0;
      if (fromMore) (rows[0]?.querySelector("button:not(:disabled)") || closeButton).focus();
    } catch {
      if (active !== selection) return;
      status.textContent = "Couldn’t load versions.";
      more.textContent = "Try again";
      more.hidden = false;
    } finally {
      if (active === selection) more.removeAttribute("aria-disabled");
    }
  }

  closeButton.addEventListener("click", () => close());
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  more.addEventListener("click", () => {
    if (active && !more.hasAttribute("aria-disabled")) loadPage(active);
  });
  document.addEventListener("click", (event) => {
    const origin = event.target.closest("button[data-versions]");
    const group = groupedTitles.get(origin);
    if (!group || dialog.open) return;
    active = { ...group, origin, controller: new AbortController(), offset: 0, seen: new Set(), filters: filters?.() };
    title.textContent = group.title;
    platform.textContent = label(group.item.system);
    list.replaceChildren();
    more.hidden = true;
    dialog.showModal();
    content.scrollTop = 0;
    loadPage(active);
  });
}
