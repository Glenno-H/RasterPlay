import { profileKey } from "./preferences.mjs";

const storageKey = profileKey("collections.v1");
const maxMembers = 200;
const facets = [
  ["folder", "Folder", "All folders"],
  ["region", "Region", "All regions"],
  ["genre", "Genre", "All genres"],
  ["year", "Year", "All years"],
];
const memberKey = (item) => item.system + ":" + item.id;
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))]
  .map((byte) => byte.toString(16).padStart(2, "0")).join("");

function readCollections() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved))
      return saved.filter((entry) => typeof entry?.id === "string" &&
        typeof entry.name === "string" && Array.isArray(entry.members));
  } catch {}
  return [];
}

export function setupCollections({ browse, updateHeading }) {
  const toolbar = document.createElement("div");
  toolbar.id = "library-collections";
  toolbar.innerHTML = `
    <div class="collection-picker">
      <label for="collection-select">Collection</label>
      <select id="collection-select"></select>
      <button type="button" class="manage-collections" aria-haspopup="dialog">Manage collections</button>
    </div>
    <details class="library-facets">
      <summary>Filters <span class="facet-count"></span></summary>
      <div class="facet-fields"></div>
      <p class="facet-status" role="status"></p>
    </details>
    <p class="collection-status" role="status"></p>`;
  document.querySelector("#browse").prepend(toolbar);
  const picker = toolbar.querySelector("#collection-select");
  const manage = toolbar.querySelector(".manage-collections");
  const status = toolbar.querySelector(".collection-status");
  const details = toolbar.querySelector("details");
  const fields = toolbar.querySelector(".facet-fields");
  const facetStatus = toolbar.querySelector(".facet-status");
  const count = toolbar.querySelector(".facet-count");
  const menus = facets.map(([field, label, all]) => {
    const wrapper = document.createElement("div");
    const text = document.createElement("label");
    const select = document.createElement("select");
    select.name = field;
    select.id = "library-facet-" + field;
    text.htmlFor = select.id;
    text.textContent = label;
    select.add(new Option(all, ""));
    select.disabled = true;
    wrapper.append(text, select);
    fields.append(wrapper);
    return select;
  });
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "Clear filters";
  fields.append(clear);

  const dialog = document.createElement("dialog");
  dialog.id = "collections-dialog";
  dialog.setAttribute("aria-labelledby", "collections-title");
  dialog.innerHTML = `
    <header class="collections-header">
      <h2 id="collections-title"></h2>
      <button type="button" aria-label="Close collections" autofocus>×</button>
    </header>
    <div class="collections-content">
      <p class="collection-game"></p>
      <form class="collection-memberships">
        <fieldset><legend>Save to collections</legend><div></div></fieldset>
        <button type="submit">Save memberships</button>
      </form>
      <form class="collection-name">
        <label>Collection name <input required maxlength="60" autocomplete="off"></label>
        <button type="submit">Create collection</button>
      </form>
      <ul class="collections-list"></ul>
      <p class="collection-feedback" role="status"></p>
    </div>`;
  document.body.append(dialog);
  const title = dialog.querySelector("h2");
  const nameForm = dialog.querySelector(".collection-name");
  const name = nameForm.querySelector("input");
  const nameSubmit = nameForm.querySelector("button");
  const memberForm = dialog.querySelector(".collection-memberships");
  const checkboxes = memberForm.querySelector("fieldset div");
  const collectionList = dialog.querySelector(".collections-list");
  const feedback = dialog.querySelector(".collection-feedback");
  const buttons = new WeakMap();
  let entries = readCollections();
  let activeId = "";
  let item;
  let editing;
  let deleting;
  let facetRequest;

  function syncPicker() {
    picker.replaceChildren(new Option("All games", ""), ...entries.map((entry) =>
      new Option(entry.name, entry.id)));
    picker.value = activeId;
  }

  function save(next, message) {
    entries = next;
    try {
      localStorage.setItem(storageKey, JSON.stringify(entries));
    } catch {
      message += " Browser storage unavailable. Changes will only last in this tab.";
    }
    syncPicker();
    status.textContent = feedback.textContent = message;
  }

  function renderDialog() {
    title.textContent = item ? "Game collections" : "Manage collections";
    const game = dialog.querySelector(".collection-game");
    game.hidden = !item;
    game.textContent = item?.folder ? item.folder + "/" + item.name : item?.name || "";
    memberForm.hidden = !item || !entries.length;
    checkboxes.replaceChildren();
    if (item) {
      for (const entry of entries) {
        const label = document.createElement("label");
        const select = document.createElement("input");
        select.type = "checkbox";
        select.value = entry.id;
        select.checked = entry.members.includes(memberKey(item));
        label.append(select, entry.name);
        checkboxes.append(label);
      }
    }
    collectionList.hidden = Boolean(item) || !entries.length;
    collectionList.replaceChildren();
    if (item) return;
    for (const entry of entries) {
      const row = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = entry.name + " (" + entry.members.length + ")";
      const rename = document.createElement("button");
      rename.type = "button";
      rename.textContent = "Rename";
      rename.setAttribute("aria-label", "Rename " + entry.name);
      rename.onclick = () => {
        editing = entry.id;
        name.value = entry.name;
        nameSubmit.textContent = "Save name";
        name.focus();
        name.select();
      };
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = deleting === entry.id ? "Confirm delete" : "Delete";
      remove.setAttribute("aria-label", remove.textContent + " " + entry.name);
      remove.onclick = () => {
        if (deleting !== entry.id) {
          deleting = entry.id;
          renderDialog();
          collectionList.querySelector(".confirm-delete").focus();
          return;
        }
        const wasActive = activeId === entry.id;
        if (wasActive) activeId = "";
        const next = entries.filter((other) => other.id !== entry.id);
        deleting = undefined;
        if (editing === entry.id) resetName();
        save(next, "Collection deleted.");
        renderDialog();
        name.focus();
        if (wasActive) browse();
      };
      remove.classList.toggle("confirm-delete", deleting === entry.id);
      row.append(label, rename, remove);
      collectionList.append(row);
    }
  }

  function resetName() {
    editing = undefined;
    name.value = "";
    nameSubmit.textContent = item ? "Create and add" : "Create collection";
  }

  function open(game) {
    item = game;
    deleting = undefined;
    feedback.textContent = "";
    resetName();
    renderDialog();
    dialog.showModal();
  }

  function close() {
    dialog.close();
    if (!document.querySelector("dialog[open]") &&
        document.activeElement === document.body)
      document.querySelector("#heading").focus({ preventScroll: true });
  }
  dialog.querySelector("header button").onclick = close;
  dialog.oncancel = (event) => {
    event.preventDefault();
    close();
  };

  nameForm.onsubmit = (event) => {
    event.preventDefault();
    const value = name.value.trim();
    if (!value || entries.some((entry) => entry.id !== editing &&
        entry.name.toLowerCase() === value.toLowerCase())) {
      feedback.textContent = value ? "That collection name is already in use." : "Enter a collection name.";
      name.focus();
      return;
    }
    const renamed = editing;
    const draft = new Map([...checkboxes.querySelectorAll("input")].map((input) => [input.value, input.checked]));
    const next = renamed
      ? entries.map((entry) => entry.id === renamed ? { ...entry, name: value } : entry)
      : [...entries, { id: newId(), name: value, members: item ? [memberKey(item)] : [] }];
    save(next, renamed ? "Collection renamed." : item ? "Game added to " + value + "." : "Collection created.");
    if (renamed === activeId) updateHeading();
    resetName();
    renderDialog();
    for (const input of checkboxes.querySelectorAll("input"))
      if (draft.has(input.value)) input.checked = draft.get(input.value);
    name.focus();
  };

  memberForm.onsubmit = (event) => {
    event.preventDefault();
    const key = memberKey(item);
    const selected = new Set([...checkboxes.querySelectorAll(":checked")].map((input) => input.value));
    const full = entries.find((entry) => selected.has(entry.id) &&
      !entry.members.includes(key) && entry.members.length >= maxMembers);
    if (full) {
      feedback.textContent = full.name + " has 200 games. Remove one before adding another.";
      return;
    }
    const changedActive = entries.some((entry) => entry.id === activeId &&
      selected.has(entry.id) !== entry.members.includes(key));
    const next = entries.map((entry) => ({
      ...entry,
      members: selected.has(entry.id) ? [...new Set([...entry.members, key])] : entry.members.filter((member) => member !== key),
    }));
    save(next, "Collection memberships saved.");
    close();
    if (changedActive) {
      const versions = document.querySelector("#versions-dialog[open]");
      if (versions) versions.querySelector(".versions-close").click();
      document.querySelector("#heading").focus({ preventScroll: true });
      browse();
    }
  };

  manage.onclick = () => open();
  picker.onchange = () => {
    activeId = picker.value;
    browse();
  };
  syncPicker();

  document.addEventListener("click", (event) => {
    const game = buttons.get(event.target.closest(".add-to-collection"));
    if (game) open(game);
  });

  function addButton(game) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "add-to-collection";
    button.title = "Manage game collections";
    button.setAttribute("aria-label", "Collections for " + game.name);
    button.setAttribute("aria-haspopup", "dialog");
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h6l2 2h10v11H3zM14 12v5m-2.5-2.5h5"/></svg>';
    buttons.set(button, game);
    return button;
  }

  function updateCount() {
    const selected = menus.filter((menu) => menu.value).length;
    count.textContent = selected ? "(" + selected + ")" : "";
    clear.hidden = selected === 0;
  }
  menus.forEach((menu) => menu.onchange = () => {
    updateCount();
    browse();
  });
  clear.onclick = () => {
    menus.forEach((menu) => menu.value = "");
    updateCount();
    details.querySelector("summary").focus();
    browse();
  };
  updateCount();

  async function setSystem(system) {
    facetRequest?.abort();
    facetRequest = new AbortController();
    const signal = facetRequest.signal;
    const previous = menus.map((menu) => menu.value);
    // Clear old scope immediately while the new choices load.
    menus.forEach((menu) => {
      menu.value = "";
      menu.disabled = true;
    });
    updateCount();
    facetStatus.textContent = "Loading filters…";
    try {
      const response = await fetch("/api/facets?" + new URLSearchParams({ system }), { signal });
      if (!response.ok) throw Error();
      const values = await response.json();
      if (signal.aborted) return;
      menus.forEach((menu, index) => {
        const options = values[menu.name] ?? [];
        menu.replaceChildren(new Option(facets[index][2], ""), ...options.map((value) =>
          new Option(value || "Library root", value || ".")));
        menu.disabled = !options.length;
        if ([...menu.options].some((option) => option.value === previous[index]))
          menu.value = previous[index];
      });
      facetStatus.textContent = "";
      updateCount();
      if (menus.some((menu) => menu.value)) browse();
    } catch {
      if (!signal.aborted) facetStatus.textContent = "Filters unavailable.";
    }
  }

  function params() {
    const value = {};
    for (const menu of menus)
      if (menu.value) value[menu.name] = menu.value === "." && menu.name === "folder" ? "" : menu.value;
    const collection = entries.find((entry) => entry.id === activeId);
    if (collection) value.collection = collection.members.join(",");
    return value;
  }

  function matches(game) {
    const selection = params();
    if ("collection" in selection && !entries.find((entry) => entry.id === activeId)?.members.includes(memberKey(game)))
      return false;
    return facets.every(([field]) => {
      if (!(field in selection)) return true;
      const { [field]: value } = selection;
      return game[field] === value || (field === "folder" && value && game.folder?.startsWith(value + "/"));
    });
  }

  const selectedName = () => entries.find((entry) => entry.id === activeId)?.name;
  function importList({ title, members }) {
    const base = title.slice(0, 52);
    let name = base, counter = 1;
    while (entries.some(entry => entry.name.toLowerCase() === name.toLowerCase()))
      name = base + " (" + (++counter) + ")";
    activeId = newId();
    save([...entries, { id: activeId, name, members }], "Copied " + name + " to your collections.");
    browse();
  }
  return { addButton, matches, params, selectedName, setSystem, importList,
    lists: () => entries.filter(entry => entry.members.length) };
}
