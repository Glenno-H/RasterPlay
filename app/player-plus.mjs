import {
  checkpointKey, deleteCheckpoint, exportBackup, findCheckpoint, listCheckpoints,
  maxRecords, maxState, maxVault, restoreBackup, saveCheckpoint, selectCheckpointProfile,
} from "./player-plus-store.mjs";

const rewindMemory = 32 * 1024 ** 2;
const rewindSeconds = 20;
const crtModes = ["Off", "Scanlines", "Warm CRT", "Monochrome"];

function make(tag, text, parent) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  parent?.append(el);
  return el;
}

function button(parent, label, action) {
  const control = make("button", label, parent);
  control.type = "button";
  control.onclick = action;
  return control;
}

function message(parent) {
  const status = make("p", "", parent);
  status.setAttribute("role", "status");
  return status;
}

async function thumbnail(png) {
  if (!png) throw Error("The emulator could not capture the current frame.");
  const bitmap = await createImageBitmap(png);
  try {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 320 / bitmap.width, 240 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext("2d", { alpha: false }).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL("image/webp", 0.85);
    if (!result.startsWith("data:image/webp;base64,"))
      throw Error("This browser could not encode a checkpoint preview.");
    return result;
  } finally {
    bitmap.close();
  }
}

async function request(operation, body) {
  const serialized = JSON.stringify(body);
  if (new Blob([serialized]).size > 18 * 1024 ** 2) throw Error("Online vaults hold 18 MiB. Export a local backup for larger collections.");
  const response = await fetch("/api/vault/" + operation, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: serialized,
  });
  if (response.headers.get("content-type")?.startsWith("application/json")) {
    const value = await response.json();
    if (response.ok) return value;
    throw Error(value.error || "The save vault is unavailable.");
  }
  throw Error("Cross-device vaults are unavailable on this server.");
}

function mountVault(playerId) {
  const dialog = make("dialog", "", document.body);
  dialog.className = "player-vault";
  dialog.setAttribute("aria-labelledby", "vault-title");
  const heading = make("header", "", dialog);
  make("h2", "Save vault", heading).id = "vault-title";
  button(heading, "Close", () => dialog.close());
  const status = message(dialog);
  const list = make("ul", "", dialog);
  const file = make("input", "", dialog);
  file.type = "file";
  file.accept = ".json,application/json";
  file.hidden = true;
  const local = make("div", "", dialog);
  local.className = "player-vault-actions";
  const working = new Set();
  const run = action => async () => {
    if (working.size) return;
    const buttons = [...dialog.querySelectorAll("button")].slice(1);
    buttons.forEach(el => el.disabled = true);
    working.add(action);
    status.textContent = "";
    try {
      await action();
    } catch (error) {
      status.textContent = error?.message ?? "Save vault unavailable.";
    } finally {
      working.delete(action);
      [...dialog.querySelectorAll("button")].slice(1).forEach(el => el.disabled = false);
    }
  };
  async function render() {
    const records = await listCheckpoints();
    list.replaceChildren();
    if (records.length === 0) make("li", "No checkpoints yet.", list);
    for (const record of records) {
      const row = make("li", "", list);
      const image = make("img", "", row);
      image.alt = "";
      image.src = record.screenshot;
      const copy = make("div", "", row);
      make("strong", record.title, copy);
      const time = make("time", new Date(record.updated).toLocaleString(), copy);
      time.dateTime = new Date(record.updated).toISOString();
      button(row, "Remove", run(async () => {
        if (!confirm("Remove this checkpoint from this browser?")) return;
        await deleteCheckpoint(checkpointKey(record));
        await render();
        status.textContent = "Checkpoint removed.";
      })).disabled = working.size > 0;
    }
    count.textContent = records.length + " of " + maxRecords + " checkpoints";
  }
  const count = make("p", "", local);
  button(local, "Export backup", run(async () => {
    const data = JSON.stringify(await exportBackup());
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = make("a", "", document.body);
    link.href = url;
    link.download = "rasterplay-saves.json";
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = "Backup downloaded.";
  }));
  button(local, "Restore backup", () => file.click());
  file.onchange = run(async () => {
    const selected = file.files[0];
    file.value = "";
    if (!selected) return;
    if (selected.size > maxVault) throw Error("Backup exceeds 48 MiB.");
    await restoreBackup(JSON.parse(await selected.text()));
    await render();
    status.textContent = "Backup merged. Kept the newest checkpoint for each game and emulator profile.";
  });

  const remote = make("details", "", dialog);
  make("summary", "Transfer to another device", remote);
  make("p", "Upload only when you choose. Anyone with the private code can access this vault. The server keeps up to 18 MiB for 30 days after the last upload.", remote);
  const label = make("label", "Private vault code", remote);
  const code = make("input", "", label);
  code.maxLength = 43;
  code.autocomplete = "off";
  code.spellcheck = false;
  const remoteActions = make("div", "", remote);
  remoteActions.className = "player-vault-actions";
  const codeKey = "rasterplay.vault." + playerId;
  let revision, previousCode;
  try {
    const saved = JSON.parse(localStorage.getItem(codeKey));
    if (saved) {
      code.value = saved.code;
      previousCode = saved.code;
      revision = saved.revision;
    }
  } catch {}
  function associate(value, nextRevision) {
    code.value = value;
    previousCode = value;
    revision = nextRevision;
    try {
      if (value) localStorage.setItem(codeKey, JSON.stringify({ code: value, revision }));
      else localStorage.removeItem(codeKey);
    } catch {}
  }
  button(remoteActions, "Create private vault", run(async () => {
    if (previousCode && !confirm("Create a new private code? The previous vault will remain until it expires or you delete it.")) return;
    const result = await request("create", { backup: await exportBackup() });
    associate(result.code, result.revision);
    status.textContent = "Uploaded. Copy the private vault code to your other device.";
  }));
  button(remoteActions, "Download and merge", run(async () => {
    const value = code.value.trim();
    const result = await request("download", { code: value });
    await restoreBackup(result.backup);
    associate(value, result.revision);
    await render();
    status.textContent = "Downloaded and merged the newest checkpoints.";
  }));
  button(remoteActions, "Upload this device", run(async () => {
    const value = code.value.trim();
    if (value !== previousCode || !revision) throw Error("Download and merge this vault before uploading.");
    const result = await request("upload", { code: value, revision, backup: await exportBackup() });
    associate(value, result.revision);
    status.textContent = "Uploaded this device’s checkpoints.";
  }));
  button(remoteActions, "Delete online vault", run(async () => {
    if (!confirm("Delete this online vault and revoke its private code?")) return;
    await request("delete", { code: code.value.trim() });
    associate("", undefined);
    status.textContent = "Online vault deleted.";
  }));

  return () => {
    status.textContent = "";
    dialog.showModal();
    render().catch(error => status.textContent = error.message);
  };
}

export function playerTools(playerId) {
  selectCheckpointProfile(playerId);
  const screen = document.getElementById("screen");
  const bar = make("div");
  bar.className = "player-tools";
  screen.after(bar);
  const controls = make("div", "", bar);
  controls.className = "player-tool-actions";
  const note = message(bar);
  const settingsKey = "rasterplay.display." + playerId;
  const openVault = mountVault(playerId);
  const vaultTrigger = document.getElementById("save-vault");
  if (vaultTrigger) vaultTrigger.onclick = openVault;
  else button(document.getElementById("personal"), "Save vault", openVault);
  let session, timer;
  function stop() {
    clearInterval(timer);
    timer = undefined;
    session = null;
    controls.replaceChildren();
    note.textContent = "";
    delete screen.dataset.crt;
  }
  function begin(frame, game) {
    stop();
    session = { frame, game, history: [], ready: Date.now() };
    const label = make("label", "Display ", controls);
    const mode = make("select", "", label);
    for (const name of crtModes) mode.add(new Option(name));
    try { mode.value = localStorage.getItem(settingsKey) ?? crtModes[0]; } catch {}
    if (!mode.value) mode.value = crtModes[0];
    const display = () => {
      screen.dataset.crt = String(crtModes.indexOf(mode.value));
      try { localStorage.setItem(settingsKey, mode.value); } catch {}
    };
    display();
    mode.onchange = display;
  }
  async function capture(active, manual) {
    const api = active?.api;
    if (!api?.state || !active.key || active.blockAuto && !manual) return;
    if (active.capture) return active.capture;
    active.capture = (async () => {
      const state = api.state();
      if (!state.length || state.length > maxState) throw Error("This game’s checkpoint exceeds the 12 MiB limit or is unavailable.");
      const disk = api.disk?.();
      const screenshot = await thumbnail(await api.screenshot());
      if (session !== active) return;
      await saveCheckpoint({ ...active.details, state: new Uint8Array(state), disk, screenshot, updated: Date.now() });
      active.blockAuto = false;
      if (session === active) note.textContent = "Checkpoint saved.";
    })();
    try {
      await active.capture;
    } finally {
      active.capture = null;
    }
  }
  function rewind(active, control) {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
      active.history = [];
      active.skip.disabled = true;
      control.textContent = "Enable rewind";
      return;
    }
    control.textContent = "Disable rewind";
    timer = setInterval(() => {
      if (active.loading || active.capture || !active.api.active()) return;
      try {
        const state = active.api.state();
        if (!state.length || state.length > maxState) throw Error("Rewind is unavailable for this game.");
        const now = Date.now();
        active.history = active.history.filter(row => now - row.at <= rewindSeconds * 1000);
        active.history.push({ state, disk: active.api.disk?.(), at: now });
        let bytes = active.history.reduce((sum, row) => sum + row.state.length, 0);
        while (bytes > rewindMemory) bytes -= active.history.shift().state.length;
        active.skip.disabled = active.history.length === 0;
      } catch (error) {
        rewind(active, control);
        note.textContent = error.message;
      }
    }, 750);
  }
  function load(active, row) {
    active.api.load(row.state, row.disk);
    active.history = [];
    active.skip.disabled = true;
    note.textContent = "Checkpoint restored.";
  }
  async function ready(source, api) {
    const active = session;
    if (source !== active?.frame.contentWindow || active.api) return;
    active.api = api;
    if (api.controls) button(controls, "Controller setup", api.controls);
    if (api.cheats) button(controls, "Cheats", api.cheats);
    if (!api.state) return;
    active.skip = button(controls, "Rewind 5 seconds", () => {
      const cutoff = Date.now() - 5000;
      const index = active.history.findLastIndex(row => row.at <= cutoff);
      const row = active.history.splice(Math.max(0, index))[0];
      if (!row) return;
      try {
        api.load(row.state, row.disk);
        note.textContent = "Rewound " + Math.max(1, Math.round((Date.now() - row.at) / 1000)) + " seconds.";
        active.frame.focus();
      } catch (error) {
        note.textContent = error.message;
      }
      active.skip.disabled = active.history.length === 0;
    });
    active.skip.disabled = true;
    button(controls, "Enable rewind", event => rewind(active, event.currentTarget));
    const { item, system, title } = active.game;
    if (!api.variant || !/^[a-f0-9]{32}$/.test(item?.id ?? "")) {
      if (active.game.resume) note.textContent = "This player could not identify the checkpoint’s firmware or game.";
      return;
    }
    active.details = { system, id: item.id, title: title.slice(0, 256), local: !!item.local, variant: api.variant };
    active.key = checkpointKey(active.details);
    active.loading = true;
    const save = button(controls, "Save checkpoint", async () => {
      save.disabled = true;
      try { await capture(active, true); }
      catch (error) { note.textContent = error.message; }
      finally { save.disabled = false; }
    });
    save.disabled = true;
    try {
      if (typeof active.game.resume === "string" && active.game.resume !== api.variant)
        throw Error("Select the core and firmware used to make this checkpoint.");
      const record = await findCheckpoint(active.key);
      if (active !== session) return;
      if (record) {
        button(controls, "Load checkpoint", async () => {
          try {
            const latest = await findCheckpoint(active.key);
            if (session !== active) return;
            if (!latest) throw Error("This checkpoint was removed.");
            load(active, latest);
            active.frame.focus();
          } catch (error) { note.textContent = error.message; }
        });
        if (active.game.resume) load(active, record);
      } else if (active.game.resume) {
        throw Error("No checkpoint matches this emulator configuration.");
      }
    } catch (error) {
      if (active === session) note.textContent = error.message;
      active.blockAuto = true;
    } finally {
      save.disabled = false;
      active.loading = false;
      active.ready = Date.now();
    }
  }
  async function leave() {
    const active = session;
    if (!active || active.leaving || active.loading) return;
    active.leaving = true;
    if (!active.capture && Date.now() - active.ready < 3000) return;
    if (timer !== undefined) clearInterval(timer);
    await capture(active, false);
  }
  return { begin, stop, ready, leave };
}
