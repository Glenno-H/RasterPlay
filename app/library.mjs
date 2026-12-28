import "./media.mjs";
import { setupDiscover } from "./discover.mjs";
import { listCheckpoints } from "./player-plus-store.mjs";
import { node, button, request as requestJSON } from "./extras.mjs";
import { showHealth } from "./health.mjs";
import { cancelLoad, installed, loadOriginWithin, openDisk } from "./main.mjs";
import { setupVersions, decorateRow, decorateSpotlight } from "./versions.mjs";
import { remember, favouritesFor, saveFavourites, savedGames } from "./saved-games.mjs";
import { createCatalogue } from "./catalogue.mjs";
import { setupCollections } from "./collections.mjs";
import { artwork, gameTitle, gameYear } from "./artwork.mjs";
import { emulatorSystems } from "./systems.mjs";
import {
  getPreferences,
  selectedCore,
  keyLabel,
  updatePreferences,
} from "./preferences.mjs";

const prefs = getPreferences();
const id = (name) => document.getElementById(name);
const search = id("search");
const results = id("results");
const filters = [...document.querySelectorAll("#filters button")];
let systems = [...document.querySelectorAll("#system button")];
// Display names for every system the library can show.
export function systemName(value, short = false) {
  if (value === "all") return "All games";
  if (value === "cpc") return short ? "CPC" : "Amstrad CPC";
  if (value === "amiga") return "Amiga";
  const info = emulatorSystems.get(value);
  return info ? (short ? info.label : info.name) : value;
}
const views = [...document.querySelectorAll("#views button")];
const limit = 30;
let view = prefs.view,
  selected = 0,
  connected = [],
  system,
  filter = prefs.start,
  personal,
  request,
  debounce;
let total = 0,
  rowHeight,
  scrollFrame,
  returnPosition;
const blocks = new Map();
const favourites = new Map();
let multiple = false, legacyCpc = false;
let collections;
const number = (value) => value.toLocaleString("en-AU");
const scope = () => system === "all" ? connected : [system];

function showLibrary() {
  if (!id("library").hidden) return;
  id("library").hidden = false;
  id("feature").hidden = false;
  id("search-area").hidden = false;
  id("tools").append(id("local-system"), id("open"));
  id("home").classList.add("connected");
}

function updateHeart(button, item) {
  const saved = favourites.get(item.system).has(item.id);
  button.setAttribute("aria-pressed", saved);
  button.title = saved ? "Remove from favourites" : "Add to favourites";
  button.setAttribute("aria-label", button.title + " · " + item.name);
}

function toggleFavourite(button, item) {
  const saved = favourites.get(item.system);
  if (saved.has(item.id)) saved.delete(item.id);
  else {
    if (saved.size >= 200) {
      id("notice").textContent = "You can save 200 favourites per system. Remove one to add another.";
      return;
    }
    saved.add(item.id);
  }
  for (const heart of document.querySelectorAll(".favourite"))
    if (heart.dataset.key === item.id && heart.dataset.machine === item.system) updateHeart(heart, item);
  id("notice").textContent = saveFavourites(item.system, saved) ? ""
    : "Browser storage unavailable. Favourites will only last in this tab.";
  if (filter === "favourites") {
    id("heading").focus();
    browse();
  }
}

async function fetchDisk(system, key, signal) {
  try {
    const response = await fetch(
      "/api/" + system + "/disk/" + encodeURIComponent(key),
      {
        signal,
      },
    );
    if (response.status === 404)
      throw Error("This game file is no longer available. Refresh the library.");
    if (response.status === 422)
      throw Error(
        system === "cpc"
          ? "This CPC disk is incomplete or unsupported. Try a different release."
          : "This " + systemName(system) + " file is incomplete or unsupported.",
      );
    if (!response.ok)
      throw Error("Couldn’t load this game. Try again or choose a local file.");
    const blob = await response.blob();
    blob.romFormat = response.headers.get("X-Rom-Format") || undefined;
    return blob;
  } catch (error) {
    if (error instanceof TypeError)
      throw Error("Lost contact with the library. Try again.");
    throw error;
  }
}

function bindPlay(play, item, origin = play, options) {
  const system = item.system;
  if (!prefs.groupDisks && item.set) {
    item = { ...item };
    delete item.set;
  }
  play.setAttribute("aria-label", "Play " + item.name);
  play.onclick = () =>
    openDisk(
      item.name,
      origin,
      async (signal) => {
        if (!item.set) return fetchDisk(system, item.id, signal);
        const disks = [];
        for (const part of item.set)
          disks.push(await fetchDisk("amiga", part.id, signal));
        return disks;
      },
      system,
      item,
      options,
    );
}

function bindHeart(button, item) {
  button.dataset.key = item.id;
  button.dataset.machine = item.system;
  updateHeart(button, item);
  button.onclick = () => toggleFavourite(button, item);
}

function photo(item, kind) {
  const frame = document.createElement("span");
  frame.className = "photo";
  frame.append(artwork(item, item.system, kind, prefs));
  frame.setAttribute("aria-hidden", "true");
  return frame;
}

function row(item, index) {
  const li = id("entry").content.firstElementChild.cloneNode(true);
  li.setAttribute("aria-posinset", index + 1);
  li.setAttribute("aria-setsize", total);
  li.dataset.library = item.system;
  li.title = systemName(item.system) + " · " + (item.folder ? item.folder + "/" : "") + item.name;
  const name = li.querySelector(".name");
  name.textContent = item.name;
  const title = gameTitle(item) || item.name;
  li.querySelector(".game-title").textContent = title;
  if (!prefs.filenames) li.setAttribute("aria-label", item.name);
  const format = item.format.toUpperCase();
  li.querySelector(".format").textContent = item.set
    ? item.set.length + " disks"
    : format;
  const play = li.querySelector(".play");
  const indexed = li.querySelector(".indexed");
  const heart = li.querySelector(".favourite");
  const image = photo(
    item,
    view === "shelf" && filter !== "recent" ? "cover" : "screen",
  );
  if (view === "spotlight") {
    heart.remove();
    indexed.remove();
    play.replaceChildren(image);
    play.className = "pick";
    play.setAttribute("aria-label", "Select " + item.name);
    play.setAttribute("aria-pressed", index === selected);
    play.onclick = () => selectGame(item, index);
    li.prepend(play);
  } else {
    bindHeart(heart, item);
    if (item.playable) {
      indexed.remove();
      bindPlay(play, item);
    } else play.remove();
    if (view === "shelf" && item.playable) {
      const badge = document.createElement("span");
      badge.className = "play-tag";
      badge.append(play.querySelector("svg"));
      play.replaceChildren(image, badge);
      li.prepend(play);
    } else li.prepend(image);
  }
  decorateRow(li, item, systemName(item.system, true));
  if (discovery && view !== "spotlight") {
    const title = li.querySelector(".game-title");
    const action = button(title.textContent, () => discovery.details(item), "game-title");
    action.title = "Game details";
    action.setAttribute("aria-label", "Details for " + item.name);
    title.replaceWith(action);
  }
  if (collections && view !== "spotlight")
    li.querySelector(".platform-title").append(collections.addButton(item));
  return li;
}

function clearSpotlightDetails() {
  for (const panel of id("spotlight").querySelectorAll("#details, #error")) {
    panel.hidden = true;
    id("personal").append(panel);
  }
}
function selectGame(item, index) {
  const system = item.system;
  clearSpotlightDetails();
  // Selecting another Spotlight entry invalidates a launch that is still
  // resolving firmware, even after its disk-read busy marker has gone away.
  cancelLoad();
  selected = index;
  id("spotlight").hidden = id("spot-controls").hidden = false;
  const title = gameTitle(item) || item.name;
  id("spot-title").textContent = title;
  id("spot-title").classList.toggle("long", title.length > 18);
  if (prefs.artwork !== false && item.art?.logo) {
    const logo = new Image();
    logo.alt = title;
    logo.src = "/api/" + system + "/art/" + item.art.logo;
    logo.onload = () => {
      if (index === selected && id("spot-title").textContent === title &&
          id("spotlight").title === item.name)
        id("spot-title").replaceChildren(logo);
    };
  }
  id("spot-kicker").textContent = systemName(system);
  id("spot-info").textContent = [
    gameYear(item),
    item.format.toUpperCase(),
    item.set && item.set.length + " disks",
  ]
    .filter(Boolean)
    .join(" · ");
  id("spotlight").title = item.name;
  id("spot-title").setAttribute("aria-label", item.name);
  id("spot-cover").replaceChildren(artwork(item, system, "cover", prefs));
  id("spot-haze").replaceChildren(artwork(item, system, "screen", prefs));
  const play = id("spotlight").querySelector(".play");
  play.hidden = !item.playable;
  id("spotlight").querySelector(".indexed").hidden = item.playable;
  if (item.playable) bindPlay(play, item);
  else play.onclick = null;
  bindHeart(id("spotlight").querySelector(".favourite"), item);
  decorateSpotlight(item, systemName(system, true));
  const spot = id("spotlight").querySelector(".actions");
  spot.querySelector(".club-about")?.remove();
  if (discovery) spot.append(button("Details", () => discovery.details(item), "club-about"));
  const actions = id("spotlight").querySelector(".actions");
  actions.querySelector(".add-to-collection")?.remove();
  if (collections) actions.append(collections.addButton(item));
  id("spot-position").textContent = number(index + 1) + " / " + number(total);
  id("spot-prev").disabled = index === 0;
  id("spot-next").disabled = index === total - 1;
  for (const button of results.querySelectorAll(".pick"))
    button.setAttribute(
      "aria-pressed",
      Number(button.closest("li").ariaPosInSet) === index + 1,
    );
}

function stepGame(direction) {
  const picks = [...results.querySelectorAll(".pick")];
  if (!picks.length) return;
  const current = picks.findIndex(
    (b) => b.getAttribute("aria-pressed") === "true",
  );
  let next = picks[current + direction];
  if (current < 0) {
    const bounds = id("spot-controls").getBoundingClientRect();
    next = picks.find((b) => b.getBoundingClientRect().top >= bounds.bottom);
  }
  if (!next) return;
  if (document.activeElement.matches(".pick"))
    next.focus({ preventScroll: true });
  next.click();
  next.scrollIntoView({ block: "nearest" });
}
id("spot-prev").onclick = () => stepGame(-1);
id("spot-next").onclick = () => stepGame(1);

function switchView(value) {
  view = value;
  cancelLoad();
  document.body.dataset.mode = view;
  id("views").hidden = false;
  for (const button of views)
    button.setAttribute("aria-pressed", button.dataset.view === view);
  id("feature").hidden = view !== "shelf";
  const box = document.querySelector(".search-box");
  if (view === "shelf") id("count").before(box);
  else id("machine").before(box);
}
for (const button of views) {
  button.onclick = async () => {
    if (view === button.dataset.view) return;
    switchView(button.dataset.view);
    await updatePreferences({ view });
    browse();
  };
}

// Call this before removing or redrawing cards.
function releaseCards(block) {
  // A launch may have finished its disk read (and lost its busy marker) while
  // firmware is still being read. If its origin is scrolled away, cancel it.
  if (
    block.querySelector(".play[aria-busy]") ||
    loadOriginWithin(block)
  )
    cancelLoad();
  // The same picker and error node are shared with local CPC disks.
  for (const node of block.querySelectorAll("#details, #error")) {
    node.hidden = true;
    id("personal").append(node);
  }
}

function dropBlock(block) {
  block.controller?.abort();
  releaseCards(block);
  block.remove();
}

async function query(offset, signal) {
  const q = search.value.trim();
  let data;
  if (filter === "favourites" || filter === "recent") {
    personal ??= savedGames(scope(), filter, q, favourites, request.signal, legacyCpc)
      .then((page) => {
        if (!collections) return page;
        const items = page.items.filter(collections.matches);
        return { ...page, items, total: items.length };
      });
    const page = await personal;
    data = { ...page, items: page.items.slice(offset, offset + limit) };
  } else {
    const selection = collections?.params() ?? {};
    const params = new URLSearchParams({
      ...selection,
      system, q, offset, limit,
      filter: filter === "all" || "collection" in selection ? "all" : prefs.groupDisks ? "games" : "disks",
    });
    if (legacyCpc && filter !== "all") params.set("filter", "disks");
    const response = await fetch((legacyCpc ? "/api/cpc?" : "/api/games?") + params, { signal });
    if (!response.ok) throw Error();
    data = await response.json();
    if (legacyCpc) {
      data.games = data.disks;
      for (const item of data.items) item.system = "cpc";
    }
  }
  // All filters return the full disk set on each part. In single-disk mode,
  // keep the part number for display and pass only this disk to the player.
  if (!prefs.groupDisks) {
    for (const item of data.items) {
      if (!item.set) continue;
      item.diskNumber = item.set.find((part) => part.id === item.id)?.number;
      delete item.set;
    }
  }
  return data;
}

function populate(block, start, items) {
  const list = document.createElement("ul");
  list.append(...items.map((item, i) => row(item, start + i)));
  block.style.height = "";
  block.replaceChildren(list);
}

// Redraw the mounted cards where they are after a default version changes.
async function refreshCards() {
  const current = request?.signal;
  await Promise.all([...blocks].map(async ([index, block]) => {
    try {
      const start = index * limit;
      const { items } = await query(start, current);
      if (current?.aborted || !block.isConnected || blocks.get(index) !== block) return;
      const position = selected - start;
      releaseCards(block);
      populate(block, start, items);
      if (view === "spotlight" && items[position]) selectGame(items[position], selected);
    } catch {
      // The old card still works. It catches up on the next search.
    }
  }));
}

function atBottom() {
  return (
    window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1
  );
}

// Keep the visible rows still when wrapped filenames change an estimated height.
async function loadBlock(block, start) {
  const message = document.createElement("div");
  message.className = "batch-message";
  message.setAttribute("role", "status");
  message.textContent = "Loading…";
  block.replaceChildren(message);
  block.controller = new AbortController();
  const { signal } = block.controller;
  try {
    const data = await query(start, signal);
    if (signal.aborted) return;
    if (data.total !== total && !id("home").hidden) return browse();
    const bottom = atBottom();
    const rect = block.getBoundingClientRect();
    populate(block, start, data.items);
    if (id("home").hidden) return;
    if (bottom) window.scrollTo(0, document.documentElement.scrollHeight);
    else if (rect.bottom <= 0)
      window.scrollBy(0, block.getBoundingClientRect().height - rect.height);
    schedule();
  } catch {
    if (signal.aborted) return;
    message.textContent = "Couldn’t load more files.";
    const retry = document.createElement("button");
    retry.textContent = "Try again";
    retry.onclick = () => loadBlock(block, start);
    message.append(retry);
  }
}

// At most three consecutive batches remain mounted. Distant jumps target the
// implied row in the spacer directly, without fetching the intervening files.
function syncWindow(initial) {
  if (!total || id("home").hidden) return;
  const rect = results.getBoundingClientRect();
  id("browse").classList.toggle("scrolled", rect.top < 0);
  const middle = innerHeight / 2;
  const last = Math.floor((total - 1) / limit);
  let target = Math.floor((middle - rect.top) / (rowHeight * limit));
  let anchor;
  for (const [index, block] of blocks) {
    const bounds = block.getBoundingClientRect();
    if (bounds.top <= middle && middle < bounds.bottom) {
      target = index;
      anchor = block;
      break;
    }
  }
  if (
    middle >
    (results.lastElementChild?.getBoundingClientRect().bottom ?? Infinity)
  ) {
    target = Math.floor((total - (rect.bottom - middle) / rowHeight) / limit);
  }
  target = Math.max(0, Math.min(target, last));
  const first = Math.max(0, target - 1);
  const end = Math.min(last, target + 1);
  const top = anchor?.getBoundingClientRect().top;
  for (const [index, block] of blocks) {
    if (index < first || index > end) {
      dropBlock(block);
      blocks.delete(index);
    }
  }
  results.style.paddingTop = first * limit * rowHeight + "px";
  results.style.paddingBottom =
    Math.max(0, total - (end + 1) * limit) * rowHeight + "px";
  for (let index = first; index <= end; index++) {
    if (blocks.has(index)) continue;
    const block = document.createElement("div");
    blocks.set(index, block);
    results.insertBefore(block, results.children[index - first] || null);
    const start = index * limit;
    if (initial && !index) populate(block, start, initial);
    else {
      block.style.height = Math.min(limit, total - start) * rowHeight + "px";
      loadBlock(block, start);
    }
  }
  if (anchor) {
    const delta = anchor.getBoundingClientRect().top - top;
    if (delta) window.scrollBy(0, delta);
  }
}

function schedule() {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = null;
    syncWindow();
  });
}
window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("resize", () => {
  measure();
  schedule();
});
function measure() {
  const style = getComputedStyle(results);
  rowHeight = parseFloat(style.getPropertyValue("--row-height"));
  if (view !== "list") {
    const columns = Number(style.getPropertyValue("--columns"));
    const width = (results.clientWidth - 16 * (columns - 1)) / columns;
    const ratio = view === "spotlight" || filter === "recent" ? 1.48 : 0.81;
    rowHeight = (width / ratio + (prefs.filenames ? 90 : 70)) / columns;
  }
}

function clearRows() {
  request?.abort();
  personal = null;
  clearTimeout(debounce);
  cancelLoad();
  for (const block of blocks.values()) dropBlock(block);
  blocks.clear();
  total = 0;
  selected = 0;
  clearSpotlightDetails();
  id("spotlight").hidden = id("spot-controls").hidden = true;
  results.classList.toggle("recent", filter === "recent");
  results.style.paddingTop = results.style.paddingBottom = "";
  id("browse").classList.remove("scrolled");
  id("retry").hidden = true;
  id("notice").textContent = "";
  id("summary").textContent = "Loading…";
}

function updateHeading() {
  const label = filters.find((button) => button.dataset.filter === filter).textContent.trim();
  const collection = collections?.selectedName();
  id("heading").textContent = !collection ? label : filter === "disks" ? collection : collection + " · " + label;
}

async function browse() {
  clearRows();
  updateHeading();
  request = new AbortController();
  const { signal } = request;
  try {
    const data = await query(0, signal);
    if (signal.aborted) return;
    total = data.total;
    const count = prefs.groupDisks ? data.games : data.disks;
    id("count").textContent = number(count) + (count === 1 ? " game" : " games") +
      (system === "all" ? " across " + number(data.systems) + (data.systems === 1 ? " system" : " systems") : "") +
      " · " + number(data.files) + (data.files === 1 ? " file indexed" : " files indexed");
    const unavailable = (data.unavailable ?? []).map(value => systemName(value)).join(", ");
    if (unavailable) {
      id("notice").textContent = "Library unavailable · " + unavailable;
      id("retry").hidden = false;
    }
    id("summary").textContent =
      number(total) + (total === 1 ? " result" : " results");
    if (!total) {
      if (!unavailable)
        id("notice").textContent = collections?.params().collection === ""
          ? "This collection is empty. Add a game using its collections button."
          : search.value.trim() || Object.keys(collections?.params() ?? {}).length
          ? "No matches. Try a different search or filter."
          : filter === "recent"
            ? "Games you launch from this library will appear here."
            : filter === "favourites"
              ? "Select the heart beside a game to save it in this browser."
              : "No files in this view.";
      return;
    }
    if (view === "spotlight") selectGame(data.items[0], 0);
    measure();
    syncWindow(data.items);
  } catch {
    if (signal.aborted) return;
    id("count").textContent = "Library unavailable";
    id("summary").textContent = "";
    id("notice").textContent =
      "Can’t reach the library. You can still choose a game file from this computer.";
    id("retry").hidden = false;
  }
}

function focusSearch() {
  window.scrollTo(0, 0);
  search.focus({ preventScroll: true });
  search.select();
}
id("top").onclick = focusSearch;
for (const button of filters) {
  button.onclick = () => {
    filter = button.dataset.filter;
    for (const other of filters)
      other.setAttribute("aria-pressed", other === button);
    browse();
  };
}
search.oninput = () => {
  clearRows();
  id("summary").textContent = "Searching…";
  debounce = setTimeout(browse, 180);
};
document.addEventListener("keydown", (event) => {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    (event.shiftKey && event.key.length !== 1) ||
    id("home").hidden ||
    document.querySelector("dialog[open]") ||
    id("library").hidden ||
    event.target.isContentEditable ||
    event.target.matches("input, select, textarea")
  )
    return;
  const key = event.key.toLowerCase();
  const matches = (action) => key === prefs.keys[action].toLowerCase();
  // Preserve Enter and Space on links and buttons, except Play on the selected game.
  if ((key === "enter" || key === " ") && event.target.closest("button, a")) {
    if (!matches("play") || !event.target.matches(".pick[aria-pressed=true]"))
      return;
  }
  if (matches("search")) {
    event.preventDefault();
    focusSearch();
    return;
  }
  if (view !== "spotlight" || id("spotlight").hidden) return;
  if (matches("left") || matches("right")) {
    event.preventDefault();
    stepGame(matches("left") ? -1 : 1);
  } else if (matches("play")) {
    event.preventDefault();
    const play = id("spotlight").querySelector(".play");
    if (!play.hidden && !event.repeat) play.click();
  }
});
id("retry").onclick = browse;

function describe(machine) {
  if (!machine) {
    document.title = "RasterPlay · Play your own game";
    id("machine").textContent = "Local games";
    id("edition").textContent = "RasterPlay";
    id("engine").textContent = "Browser player";
    return;
  }
  if (machine === "all") {
    document.title = "RasterPlay · All games";
    id("machine").textContent = "All games";
    id("edition").textContent = "RasterPlay";
    id("engine").textContent = "Browser player";
    return;
  }
  const cpc = machine === "cpc";
  const name = systemName(machine);
  document.title = "RasterPlay · " + name;
  id("machine").textContent = cpc ? "Amstrad CPC 6128" : name;
  id("edition").textContent =
    "RasterPlay  /  " + systemName(machine, true) + " player";
  id("engine").textContent = cpc
    ? "RVMPlayer 0.1.1"
    : "EmulatorJS · " + (emulatorSystems.has(machine) ? selectedCore(emulatorSystems.get(machine)) : "PUAE");
}

function switchSystem(value) {
  if (system !== value) collections?.setSystem(value);
  system = value;
  describe(system);
  const label = system === "all" ? "all games" : "the " + systemName(system, true) + " library";
  search.setAttribute("aria-label", "Search " + label);
  search.placeholder = "Search " + label + "…";
  id("library").setAttribute("aria-label", systemName(system));
  id("count").textContent = "Loading the library…";
  id("primary-filter").textContent = system === "all" ? "All games" : "Games";
  id("details").hidden = id("error").hidden = true;
  for (const button of systems)
    button.setAttribute("aria-pressed", button.dataset.system === system);
  if (id("system-menu")) id("system-menu").value = system;
  browse();
}

document.addEventListener("replaylaunch", (event) => {
  const played = event.detail.item;
  if (prefs.history && played) discovery?.started({...played, system:event.detail.system});
  if (prefs.history && played && !played.local && connected.includes(event.detail.system))
    remember(event.detail.system, played.id);
  const active = document.activeElement.closest("li");
  returnPosition = {
    y: window.scrollY,
    active,
    top: active?.getBoundingClientRect().top,
  };
  describe(event.detail.system);
  id("system").hidden = true;
  id("machine").hidden = false;
});
document.addEventListener("replayback", () => {
  discovery?.ended();
  if (id("library").hidden) return describe();
  describe(system);
  id("system").hidden = !multiple;
  id("machine").hidden = !id("system").hidden;
  if (returnPosition) {
    const { y, active, top } = returnPosition;
    if (active?.isConnected)
      window.scrollBy(0, active.getBoundingClientRect().top - top);
    else window.scrollTo(0, y);
  }
  schedule();
});

// Keep the same combined view available from every connected machine.
function buildSystemMenu(enabled) {
  const group = id("system");
  const label = document.createElement("span");
  label.className = "library-switch-label";
  label.textContent = "System";
  label.setAttribute("aria-hidden", "true");
  const options = ["all", ...enabled];
  if (options.length <= 4) {
    group.replaceChildren(
      label,
      ...options.map((value) => {
        const button = document.createElement("button");
        button.dataset.system = value;
        button.setAttribute("aria-pressed", "false");
        if (value === "cpc") {
          const prefix = document.createElement("span");
          prefix.textContent = "Amstrad ";
          button.append(prefix, "CPC");
        } else button.textContent = systemName(value, true);
        button.onclick = () => switchSystem(value);
        return button;
      }),
    );
  } else {
    const menu = document.createElement("select");
    menu.id = "system-menu";
    menu.setAttribute("aria-label", "Filter games by system");
    for (const value of options)
      menu.add(new Option(systemName(value), value));
    menu.onchange = () => switchSystem(menu.value);
    group.classList.add("menu");
    group.replaceChildren(label, menu);
  }
  systems = [...group.querySelectorAll("button")];
}

function returnToHome() {
  if (!id("session").hidden) id("exit").click();
}

const catalogue = createCatalogue({
  installed,
  browseLibrary(value) {
    returnToHome();
    search.value = "";
    filter = "disks";
    for (const button of filters)
      button.setAttribute("aria-pressed", button.dataset.filter === filter);
    switchSystem(value);
    focusSearch();
  },
  chooseFile(value) {
    returnToHome();
    const picker = id("local-system");
    picker.value = value;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    id("open").focus();
    id("open").click();
  },
});

let discovery;
function playFromShelf(item, options) {
  const trigger = node("button");
  bindPlay(trigger, item, id("heading"), options);
  trigger.click();
}
function launchClub(item) {
  return import("./club.mjs").then(m => m.openClub({item, collections, systemName,
    play:playFromShelf, openDisk, fetchDisk, details:discovery.details}));
}
async function checkpoints() {
  const shelf = id("continue-playing");
  const records = await listCheckpoints().catch(() => []);
  shelf.replaceChildren();
  for (const record of records.filter(row => !row.local && connected.includes(row.system)).slice(0,6)) {
    const entry = button("Continue " + record.title, async () => {
      const page = await requestJSON("/api/" + record.system + "?ids=" + record.id);
      if (!page.items?.length) throw Error("This game is no longer in the library.");
      playFromShelf({...page.items[0], system:record.system}, {resume:record.variant});
    });
    const screen = new Image();
    screen.src = record.screenshot;
    screen.alt = "";
    entry.prepend(screen);
    shelf.append(entry);
  }
  shelf.hidden = !shelf.childElementCount;
}
function setupHub() {
  discovery = setupDiscover({play:bindPlay, systemName, photo, club:launchClub, showArtwork:()=>prefs.artwork !== false});
  const links = id("quick-links");
  id("setup-link").remove();
  links.prepend(button("Discover", discovery.open, "club-feature"),
    button("Arcade", async () => {
      const { openArcade } = await import("./cabinet.mjs");
      await openArcade({ play:playFromShelf, systemName, photo, query, search, scope: () => system });
    }), button("Household", () => launchClub()), button("Library health", () => showHealth(systemName)));
  id("library-collections").append(links);
  const shelf = node("div");
  shelf.id = "continue-playing";
  id("library-collections").after(shelf);
  document.addEventListener("replaycheckpoint", checkpoints);
  checkpoints();
}
async function init() {
  let enabled, unavailable = false;
  try {
    const response = await fetch("/api/systems", { signal: AbortSignal.timeout(12000) });
    if (response.status === 404) {
      // Servers predating the system selector used 404 for a local-only player.
      const fallback = await fetch("/api/cpc?limit=1", { signal: AbortSignal.timeout(12000) });
      if (fallback.status === 404) {
        catalogue.setLibraries([]);
        return;
      }
      legacyCpc = true;
      enabled = ["cpc"];
    } else {
      if (!response.ok) throw Error();
      enabled = await response.json();
    }
  } catch {
    enabled = ["cpc"];
    unavailable = true;
  }
  enabled = Array.isArray(enabled)
    ? enabled.filter(value => value === "cpc" || value === "amiga" || emulatorSystems.has(value))
    : [];
  catalogue.setLibraries(unavailable ? null : enabled);
  if (!enabled.length) return;
  connected = enabled;
  for (const machine of connected) favourites.set(machine, favouritesFor(machine));
  if (!legacyCpc) {
    collections = setupCollections({ browse, updateHeading });
    setupHub();
  }
  setupVersions({
    play: bindPlay, heart: bindHeart, photo, label: systemName, groupDisks: prefs.groupDisks,
    collectionButton: collections?.addButton,
    filters: collections?.params,
    changed: refreshCards,
  });
  showLibrary();
  results.dataset.density = prefs.density;
  results.dataset.filenames = prefs.filenames;
  const hint = document.querySelector(".search-box kbd");
  hint.textContent = keyLabel(prefs.keys.search);
  hint.parentElement.classList.toggle("long-key", hint.textContent.length > 1);
  for (const button of filters) {
    button.hidden = button.dataset.filter === "recent" && !prefs.history;
    button.setAttribute("aria-pressed", button.dataset.filter === filter);
  }
  switchView(view);
  multiple = enabled.length > 1;
  buildSystemMenu(enabled);
  id("system").hidden = !multiple;
  id("tools-label").hidden = enabled.length === 1 && enabled[0] === "cpc";
  id("tools-label").textContent = "Your own games";
  id("machine").hidden = multiple;
  switchSystem(enabled.includes(prefs.system) ? prefs.system : multiple ? "all" : enabled[0]);
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted && id("session").hidden) location.reload();
});
describe();
init();
requestJSON("/api/setup/status").then(status => {
  if (status.needsSetup) id("setup-link")?.classList.add("primary");
  const demo = new Map([["1",["replay","Star Catch"]], ["signal",["signal","Signal Shift"]], ["moth",["moth","Moon Moth"]]])
    .get(new URLSearchParams(location.search).get("demo"));
  if (status.demo && demo)
    openDisk(demo[1] + ".dsk", id("open"), async () => {
      const response = await fetch("/demo/" + demo[0] + ".dsk");
      if (!response.ok) throw Error("The demo is unavailable.");
      return response.blob();
    }, "cpc", {local:true, name:demo[1] + ".dsk", format:"dsk"});
}).catch(() => {});
if (window.RTCPeerConnection && window.isSecureContext)
  import("./room.mjs").then(m => m.enableRooms()).catch(() => {});
