export const maxState = 12 * 1024 ** 2;
export const maxVault = 48 * 1024 ** 2;
export const maxRecords = 24;
const maxLocal = 32 * 1024 ** 2;
function base64(value) {
  return value.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(value.replace(/={1,2}$/, ""));
}
const imagePrefix = "data:image/webp;base64,";
const version = 1;
const systemId = /^[a-z0-9_-]{1,40}$/;
const gameId = /^[a-f0-9]{32}$/;
const text = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max;
export const checkpointKey = ({ system, id, variant }) => JSON.stringify([system, id, variant]);

function validRecord(row) {
  return row && typeof row.system === "string" && systemId.test(row.system) &&
    typeof row.id === "string" && gameId.test(row.id) &&
    text(row.title, 256) && text(row.variant, 2048) &&
    (row.disk === undefined || Number.isInteger(row.disk) && row.disk >= 0 && row.disk < 32) &&
    typeof row.local === "boolean" && Number.isSafeInteger(row.updated) && row.updated > 0 &&
    row.updated <= Date.now() + 60 * 60 * 1000 &&
    typeof row.screenshot === "string" && row.screenshot.length <= 160 * 1024 &&
    row.screenshot.startsWith(imagePrefix + "UklGR") && base64(row.screenshot.slice(imagePrefix.length)) &&
    typeof row.state === "string" && row.state.length > 0 && row.state.length <= Math.ceil(maxState / 3) * 4 &&
    base64(row.state);
}

export function parseBackup(value) {
  if (!value || value.version !== version || !Array.isArray(value.checkpoints) ||
      value.checkpoints.length > maxRecords) throw Error("Invalid RasterPlay backup.");
  const rows = value.checkpoints;
  if (rows.some(row => !validRecord(row)) || new Set(rows.map(checkpointKey)).size !== rows.length)
    throw Error("Invalid checkpoint in RasterPlay backup.");
  return rows.map(({ system, id, title, variant, local, updated, screenshot, state, disk }) => ({
    system, id, title, variant, local, updated, screenshot, state, disk,
  }));
}

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = "";
  for (let start = 0; start < bytes.length; start += 8192)
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return btoa(binary);
}

let player = "default";
export function selectCheckpointProfile(id) {
  player = id;
}

let db;
function database() {
  db ??= new Promise((resolve, reject) => {
    const open = indexedDB.open("rasterplay.checkpoints", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("profiles");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return db;
}

async function access(update) {
  const connection = await database();
  const profile = player;
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction("profiles", update ? "readwrite" : "readonly");
    const store = transaction.objectStore("profiles");
    const request = store.get(profile);
    let rows, failure;
    request.onsuccess = () => {
      rows = request.result ?? [];
      if (!update) return;
      try {
        rows = update(rows);
        if (rows.length > maxRecords ||
            rows.reduce((sum, row) => sum + row.state.byteLength + row.screenshot.length, 0) > maxLocal)
          throw Error("Save vault is full. Export a backup and remove an older checkpoint.");
        store.put(rows, profile);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(rows);
    transaction.onabort = () => reject(failure ?? transaction.error ?? Error("Could not open the save vault."));
  });
}

async function updateRows(update) {
  const rows = await access(update);
  document.dispatchEvent(new Event("replaycheckpoint"));
  return rows;
}
export const listCheckpoints = async () => (await access())
  .map(({ state, ...details }) => details)
  .sort((a, b) => b.updated - a.updated);
export const findCheckpoint = async (key) => (await access()).find(row => checkpointKey(row) === key);
export const deleteCheckpoint = (key) => updateRows(rows => rows.filter(row => checkpointKey(row) !== key));

export async function saveCheckpoint(row) {
  if (!(row.state instanceof Uint8Array) || !row.state.length || row.state.length > maxState)
    throw Error("This emulator's checkpoint exceeds the 12 MiB limit.");
  const key = checkpointKey(row);
  return updateRows(rows => [...rows.filter(old => checkpointKey(old) !== key), row]);
}

export function exportBackup() {
  return access().then(rows => ({
    version,
    checkpoints: rows.map(row => ({ ...row, state: encode(row.state) })),
  }));
}

export function restoreBackup(value) {
  const rows = parseBackup(value).map(row => ({
    ...row, state: Uint8Array.from(atob(row.state), char => char.charCodeAt(0)),
  }));
  return updateRows(existing => {
    const records = new Map(existing.map(row => [checkpointKey(row), row]));
    for (const row of rows) {
      const key = checkpointKey(row);
      if (!records.has(key) || records.get(key).updated < row.updated) records.set(key, row);
    }
    return [...records.values()];
  });
}
