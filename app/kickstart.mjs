// User-supplied Amiga firmware. Nothing here ships or uploads a Kickstart ROM.
// Identity is the size plus SHA-1 of a known, uncompressed Commodore dump.
// The ROM library is browser-wide; each player's selection lives in preferences.
import { isZip, zipEntries, zipRead } from "./zip.mjs";

const digest = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );

// Tests install a clearly named synthetic digest function instead of using
// real Commodore firmware. Normal pages always use Web Crypto's SHA-1.
async function sha1(bytes) {
  if (typeof globalThis.__rasterplayTestKickstartDigest === "function")
    return globalThis.__rasterplayTestKickstartDigest(bytes);
  if (!globalThis.crypto?.subtle)
    throw Error("This browser cannot verify Kickstart ROMs.");
  return crypto.subtle.digest("SHA-1", bytes);
}

// Preferences and the shared library are updated by more than one tab. Keep
// each read-modify-write sequence together where the browser provides Web
// Locks; the unlocked fallback remains usable in older browsers and tests.
const storageLock = "rasterplay-browser-storage-v1";
export async function withStorageLock(action) {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return action();
  return locks.request(storageLock, { mode: "exclusive" }, action);
}

export const KICKSTARTS = [
  {
    id: "11f9e62cf299f72184835b7b2a70a16333fc0d88",
    size: 262144,
    filename: "kick33180.A500",
    name: "Kickstart 1.2",
    revision: "33.180",
    model: "A500",
    puaeModel: "A500",
    modelName: "Amiga 500 / 2000",
    aga: false,
  },
  {
    id: "891e9a547772fe0c6c19b610baf8bc4ea7fcb785",
    size: 262144,
    filename: "kick34005.A500",
    name: "Kickstart 1.3",
    revision: "34.005",
    model: "A500",
    puaeModel: "A500",
    modelName: "Amiga 500 / 2000",
    aga: false,
  },
  {
    id: "c5839f5cb98a7a8947065c3ed2f14f5f42e334a1",
    size: 524288,
    filename: "kick37175.A500",
    name: "Kickstart 2.04",
    revision: "37.175",
    model: "A500PLUS",
    puaeModel: "A500PLUS",
    modelName: "Amiga 500+",
    aga: false,
  },
  {
    id: "02843c4253bbd29aba535b0aa3bd9a85034ecde4",
    size: 524288,
    filename: "kick37350.A600",
    name: "Kickstart 2.05",
    revision: "37.350",
    model: "A600",
    puaeModel: "A600",
    modelName: "Amiga 600",
    aga: false,
  },
  {
    id: "3b7f1493b27e212830f989f26ca76c02049f09ca",
    size: 524288,
    filename: "kick40063.A600",
    name: "Kickstart 3.1",
    revision: "40.063",
    model: "A600",
    puaeModel: "A600",
    modelName: "Amiga 600 / 2000",
    aga: false,
  },
  {
    id: "70033828182fffc7ed106e5373a8b89dda76faa5",
    size: 524288,
    filename: "kick39106.A1200",
    name: "Kickstart 3.0",
    revision: "39.106",
    model: "A1200",
    puaeModel: "A1200",
    modelName: "Amiga 1200",
    aga: true,
  },
  {
    id: "e21545723fe8374e91342617604f1b3d703094f1",
    size: 524288,
    filename: "kick40068.A1200",
    name: "Kickstart 3.1",
    revision: "40.068",
    model: "A1200",
    puaeModel: "A1200",
    modelName: "Amiga 1200",
    aga: true,
  },
  {
    id: "f0b4e9e29e12218c2d5bd7020e4e785297d91fd7",
    size: 524288,
    filename: "kick39106.A4000",
    name: "Kickstart 3.0",
    revision: "39.106",
    model: "A4000",
    puaeModel: "A4030",
    modelName: "Amiga 4000",
    aga: true,
  },
  {
    id: "5fe04842d04a489720f0f4bb0e46948199406f49",
    size: 524288,
    filename: "kick40068.A4000",
    name: "Kickstart 3.1",
    revision: "40.068",
    model: "A4000",
    puaeModel: "A4030",
    modelName: "Amiga 4000",
    aga: true,
  },
];

export const legacyA500 = KICKSTARTS.find(
  (rom) => rom.filename === "kick34005.A500",
);

export const kickstartById = (id) =>
  KICKSTARTS.find((rom) => rom.id === id);

export const kickstartLabel = (rom) =>
  rom ? `${rom.name} ${rom.revision} · ${rom.modelName}` : "AROS (built in)";

export const modelName = (model) =>
  ({
    auto: "Automatic",
    A500: "Amiga 500",
    A500PLUS: "Amiga 500+",
    A600: "Amiga 600",
    A1200: "Amiga 1200",
    A4000: "Amiga 4000",
  })[model] || model;

const bytesOf = (input) => {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input))
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array();
};

export async function fingerprint(input) {
  const bytes = bytesOf(input);
  const hash = await sha1(bytes);
  return { id: digest(hash), size: bytes.byteLength };
}

export async function identifyKickstart(input) {
  const bytes = bytesOf(input);
  const { id, size } = await fingerprint(bytes);
  const match = kickstartById(id);
  return match && match.size === size ? { ...match } : null;
}

export async function validateKickstart(input) {
  const bytes = bytesOf(input);
  const { id, size } = await fingerprint(bytes);
  const match = kickstartById(id);
  if (match && match.size === size) return { ...match };
  const supported = size === 262144 || size === 524288;
  throw Error(
    supported
      ? "This is not a recognised Kickstart ROM. Use an unmodified, unencrypted Commodore dump supported by RasterPlay."
      : "Choose a 256 KiB or 512 KiB Kickstart ROM, or a ZIP that contains one.",
  );
}

// Amiga Forever puts this header on a ROM and combines the rest with rom.key.
const encryptedHeader = new TextEncoder().encode("AMIROMTYPE1");
const romSizes = new Set(KICKSTARTS.map((rom) => rom.size));
const possibleRom = (size) =>
  romSizes.has(size) || romSizes.has(size - encryptedHeader.length);
const maxKey = 64 * 1024;
const possibleKey = (name, size) =>
  /(?:^|[\\/])[^\\/]*\.key$/i.test(name) && size > 0 && size <= maxKey;
const maxZip = 32 * 1024 * 1024;

function decrypt(bytes, key) {
  const rom = bytes.slice(encryptedHeader.length);
  for (let i = 0; i < rom.length; i++) rom[i] ^= key[i % key.length];
  return rom;
}

// Find every known ROM in the chosen files, folders and ZIPs. Files are read
// one at a time, and only when their size could match. Nothing is stored here.
export async function findKickstarts(files, progress = () => {}) {
  const found = new Map(), keys = [], locked = [], unknown = [], unreadable = [];
  async function check(name, bytes) {
    if (encryptedHeader.every((byte, i) => bytes[i] === byte)) {
      locked.push({ name, bytes });
      return;
    }
    const rom = await identifyKickstart(bytes);
    if (!rom) unknown.push(name);
    else if (!found.has(rom.id)) found.set(rom.id, { rom, bytes });
  }
  const list = [...files];
  for (const [index, file] of list.entries()) {
    progress(index, list.length);
    const name = file.webkitRelativePath || file.name;
    const zipped = /\.zip$/i.test(name) && file.size <= maxZip;
    if (!zipped && !possibleRom(file.size) && !possibleKey(name, file.size)) continue;
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      unreadable.push(name);
      continue;
    }
    if (!zipped) {
      if (possibleRom(bytes.length)) await check(name, bytes);
      else keys.push(bytes);
      continue;
    }
    try {
      if (!isZip(bytes)) throw Error("Not a ZIP archive");
      for (const entry of zipEntries(bytes)) {
        const key = possibleKey(entry.name, entry.size);
        if (!key && !possibleRom(entry.size)) continue;
        const data = await zipRead(bytes, entry, entry.size);
        if (key) keys.push(data);
        else await check(name + " › " + entry.name, data);
      }
    } catch (error) {
      // A missing digest would fail for every file, so don't blame this one.
      if (error?.message === "This browser cannot verify Kickstart ROMs.") throw error;
      unreadable.push(name);
    }
  }
  const needKey = [];
  for (const { name, bytes } of locked) {
    let match;
    for (const key of keys) {
      const plain = decrypt(bytes, key);
      const rom = await identifyKickstart(plain);
      if (rom) {
        match = { rom, bytes: plain };
        break;
      }
    }
    if (!match) (keys.length ? unknown : needKey).push(name);
    else if (!found.has(match.rom.id)) found.set(match.rom.id, match);
  }
  return { found: [...found.values()], needKey, unknown, unreadable };
}

// Say why a search found nothing.
export function kickstartSearchError({ needKey, unknown, unreadable }) {
  if (needKey.length)
    return "This is an encrypted Amiga Forever ROM. Choose its rom.key file at the same time, or add the whole folder.";
  if (unknown.length)
    return "This is not a recognised Kickstart ROM. Use an unmodified Commodore dump supported by RasterPlay.";
  if (unreadable.length)
    return "This file could not be read. If it is a ZIP, unpack it and choose the ROM inside.";
  return "No Kickstart ROM found. Choose a 256 KiB or 512 KiB ROM, a ZIP that contains one, or an Amiga Forever ROM with its rom.key.";
}

export async function validateLegacyA500(input) {
  const match = await identifyKickstart(input);
  if (match?.id !== legacyA500.id)
    throw Error("Choose the A500 Kickstart 1.3 revision 34.005 ROM.");
  return match;
}

const databaseName = "rasterplay.kickstarts.v1";
const storeName = "roms";
const storageError = () =>
  Error(
    "Kickstart storage is unavailable. AROS and the one-game ROM picker still work.",
  );
const updateError = () =>
  Error(
    "The Kickstart library could not be updated. Check browser storage and try again.",
  );

function openStore() {
  return new Promise((resolve, reject) => {
    let request;
    let settled = false;
    try {
      if (!globalThis.indexedDB) throw Error();
      request = indexedDB.open(databaseName, 1);
    } catch {
      reject(storageError());
      return;
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(storageError());
    }, 8000);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName))
        db.createObjectStore(storeName, { keyPath: "id" });
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (settled) {
        db.close();
        return;
      }
      settled = true;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(storageError());
    };
    request.onblocked = () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(storageError());
    };
  });
}

// A server can keep the ROMs too, so every device shares them. These calls
// only run when a page needs a Kickstart, never when this module loads.
async function serverKickstarts() {
  try {
    const response = await fetch("/api/kickstarts", {
      signal: AbortSignal.timeout(6000),
    });
    const data = response.ok ? await response.json() : null;
    return {
      enabled: data?.enabled === true,
      roms: (data?.roms ?? []).filter(({ id }) => kickstartById(id)),
    };
  } catch {
    return { enabled: false, roms: [] };
  }
}

async function serverRequest(path, options) {
  let response, data;
  try {
    response = await fetch("/api/kickstarts/" + path, {
      method: "POST",
      signal: AbortSignal.timeout(30000),
      ...options,
    });
    data = await response.json();
  } catch {}
  if (!response?.ok)
    throw Error(
      data?.error || "The RasterPlay server could not be reached. Try again.",
    );
}

const requestDone = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const transactionDone = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error || updateError());
    transaction.onerror = () => {
      // The abort event carries the final result.
    };
  });

async function updateStore(update) {
  const db = await openStore();
  try {
    const transaction = db.transaction(storeName, "readwrite");
    update(transaction.objectStore(storeName));
    await transactionDone(transaction);
  } catch (error) {
    if (error?.message?.startsWith("Kickstart")) throw error;
    throw updateError();
  } finally {
    db.close();
  }
}

async function readRecord(id) {
  const db = await openStore();
  try {
    return await requestDone(
      db.transaction(storeName).objectStore(storeName).get(id),
    );
  } finally {
    db.close();
  }
}

async function restoreRecord(record) {
  if (!record) return;
  await updateStore((store) => store.put(record));
}

async function addValidatedKickstart(bytes, rom) {
  // Adding the same dump again is a no-op. A damaged record is repaired.
  const previous = await readRecord(rom.id);
  if (previous) {
    try {
      const stored = await validateKickstart(previous.bytes);
      if (stored.id === rom.id) return rom;
    } catch {}
  }
  await updateStore((store) => {
    store.put({
      id: rom.id,
      filename: rom.filename,
      bytes: bytes.slice(),
      addedAt: Number.isFinite(previous?.addedAt)
        ? previous.addedAt
        : Date.now(),
    });
  });
  return rom;
}

const upload = (bytes) =>
  serverRequest("add", {
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });

const forgetLocal = (id) =>
  updateStore((store) => store.delete(id)).catch(() => {});

export async function addKickstart(input) {
  const bytes = bytesOf(input);
  const rom = await validateKickstart(bytes);
  if ((await serverKickstarts()).enabled) {
    await upload(bytes);
    return rom;
  }
  return withStorageLock(() => addValidatedKickstart(bytes, rom));
}

export async function replaceKickstart(input, oldId) {
  const bytes = bytesOf(input);
  const rom = await validateKickstart(bytes);
  if ((await serverKickstarts()).enabled) {
    await upload(bytes);
    if (oldId && oldId !== rom.id) {
      if (!(await updateKickstartReferences(oldId, rom.id)))
        throw Error(
          "The new ROM was added, but the players’ Kickstart selections could not be updated. The old ROM was kept.",
        );
      await serverRequest("remove/" + oldId);
    }
    // The server has a good copy, so drop an old or damaged one kept here.
    if (oldId) await forgetLocal(oldId);
    return rom;
  }
  return withStorageLock(async () => {
    if (!oldId || oldId === rom.id) {
      await addValidatedKickstart(bytes, rom);
      return rom;
    }
    const previous = await readRecord(oldId);
    if (!previous)
      throw Error(
        "The Kickstart you tried to replace is no longer in this browser’s library.",
      );
    // The replacement may already be in the shared library. Never delete that
    // existing copy while replacing a different ROM, including on rollback.
    const target = await readRecord(rom.id);
    let targetUsable = false;
    if (target) {
      try {
        const stored = await validateKickstart(target.bytes);
        targetUsable = stored.id === rom.id;
      } catch {}
    }
    await updateStore((store) => {
      if (!targetUsable)
        store.put({
          id: rom.id,
          filename: rom.filename,
          bytes: bytes.slice(),
          addedAt: Number.isFinite(target?.addedAt)
            ? target.addedAt
            : Date.now(),
        });
      store.delete(oldId);
    });
    if (!updateKickstartReferencesUnlocked(oldId, rom.id)) {
      let restored = true;
      try {
        await updateStore((store) => {
          store.put(previous);
          if (target) store.put(target);
          else store.delete(rom.id);
        });
      } catch {
        restored = false;
      }
      throw Error(
        restored
          ? "The players’ Kickstart selections could not be updated, so the library was left unchanged."
          : "The Kickstart library or players’ selections could not be updated. Check browser storage and reload before continuing.",
      );
    }
    return rom;
  });
}

export async function removeKickstart(id) {
  if ((await serverKickstarts()).roms.some((rom) => rom.id === id)) {
    await serverRequest("remove/" + id);
    await forgetLocal(id);
    if (!(await updateKickstartReferences(id, "auto")))
      throw Error(
        "The ROM was removed, but the players’ Kickstart selections could not be updated. Choose Automatic in Settings.",
      );
    return;
  }
  return withStorageLock(async () => {
    const previous = await readRecord(id);
    await updateStore((store) => store.delete(id));
    if (!updateKickstartReferencesUnlocked(id, "auto")) {
      let restored = true;
      try {
        await restoreRecord(previous);
      } catch {
        restored = false;
      }
      throw Error(
        restored
          ? "The players’ Kickstart selections could not be updated, so the library was left unchanged."
          : "The Kickstart library or players’ selections could not be updated. Check browser storage and reload before continuing.",
      );
    }
  });
}

// The ids that could start a game: this browser's own and the server's.
export async function availableKickstarts() {
  const local = async () => {
    const db = await openStore();
    try {
      return await requestDone(
        db.transaction(storeName).objectStore(storeName).getAllKeys(),
      );
    } finally {
      db.close();
    }
  };
  const [stored, server] = await Promise.all([
    local().catch(() => []),
    serverKickstarts(),
  ]);
  return new Set([...stored, ...server.roms.map(({ id }) => id)]);
}

export async function getKickstart(id) {
  try {
    return await getLocalKickstart(id);
  } catch (error) {
    let bytes;
    try {
      const response = await fetch("/api/kickstarts/" + id, {
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) bytes = new Uint8Array(await response.arrayBuffer());
    } catch {}
    const rom = bytes && (await identifyKickstart(bytes));
    if (rom?.id !== id) throw error;
    return { ...rom, bytes };
  }
}

async function getLocalKickstart(id) {
  const record = await readRecord(id);
  if (!record)
    throw Error(
      "The selected Kickstart is no longer in the library. Add it again or choose Automatic in Settings.",
    );
  const bytes = bytesOf(record.bytes);
  let rom;
  try {
    rom = await validateKickstart(bytes);
  } catch (error) {
    // Keep environmental/digest failures distinct from a stored dump that no
    // longer matches the catalog entry it was saved under.
    if (error?.message === "This browser cannot verify Kickstart ROMs.")
      throw error;
    throw Error(
      "The selected Kickstart failed its integrity check. Remove it and add the original ROM again.",
    );
  }
  if (rom.id !== id)
    throw Error(
      "The selected Kickstart failed its integrity check. Remove it and add the original ROM again.",
    );
  return { ...rom, bytes };
}

export async function listKickstarts() {
  const server = await serverKickstarts();
  const shared = new Map(server.roms.map((rom) => [rom.id, rom]));
  let records = [];
  try {
    const db = await openStore();
    try {
      records = await requestDone(
        db.transaction(storeName).objectStore(storeName).getAll(),
      );
    } finally {
      db.close();
    }
  } catch (error) {
    // The server's ROMs work without this browser's storage.
    if (!server.enabled) throw error;
  }
  const roms = [];
  const damaged = [];
  for (const record of records) {
    try {
      const bytes = bytesOf(record?.bytes);
      const rom = await validateKickstart(bytes);
      if (rom.id !== record?.id) throw Error();
      roms.push({
        ...rom,
        bytes,
        shared: shared.delete(rom.id),
        addedAt: Number.isFinite(record.addedAt) ? record.addedAt : 0,
      });
    } catch {
      if (typeof record?.id === "string" && record.id && !shared.has(record.id))
        damaged.push({
          id: record.id,
          filename:
            typeof record.filename === "string" ? record.filename : "",
        });
    }
  }
  for (const { id, addedAt } of shared.values())
    roms.push({ ...kickstartById(id), shared: true, addedAt });
  roms.sort((a, b) => a.addedAt - b.addedAt || a.name.localeCompare(b.name));
  return { roms, damaged, enabled: server.enabled };
}

// Replacement and removal affect every player sharing the browser library.
// Preserve each profile's other preferences and unknown future fields.
function updateKickstartReferencesUnlocked(oldId, newId) {
  if (oldId === newId) return true;
  const keys = new Set();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key === "replay.preferences.v1" ||
        /^rasterplay\.[0-9a-f]{32}\.preferences\.v1$/.test(key)
      )
        keys.add(key);
    }
    // Also cover storage implementations that don't expose key().
    keys.add("replay.preferences.v1");
    const saved = JSON.parse(localStorage.getItem("rasterplay.players.v1"));
    if (Array.isArray(saved?.list))
      for (const player of saved.list)
        if (
          typeof player?.id === "string" &&
          /^[0-9a-f]{32}$/.test(player.id)
        )
          keys.add("rasterplay." + player.id + ".preferences.v1");
  } catch {
    return false;
  }
  const changed = [];
  try {
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const prefs = JSON.parse(raw);
      let edited = false;
      if (prefs?.amigaKickstart === oldId) {
        prefs.amigaKickstart = newId;
        edited = true;
      }
      if (prefs?.overrides && typeof prefs.overrides === "object")
        for (const override of Object.values(prefs.overrides))
          if (override?.kickstart === oldId) {
            override.kickstart = newId;
            edited = true;
          }
      if (!edited) continue;
      const written = JSON.stringify(prefs);
      localStorage.setItem(key, written);
      changed.push({ key, raw, written });
    }
    return true;
  } catch {
    // Do not overwrite a newer value written after our snapshot. Cooperating
    // tabs hold the same Web Lock, but this also limits fallback-mode damage.
    for (const { key, raw, written } of changed.reverse()) {
      try {
        if (localStorage.getItem(key) === written)
          localStorage.setItem(key, raw);
      } catch {}
    }
    return false;
  }
}

export async function updateKickstartReferences(oldId, newId) {
  return withStorageLock(() =>
    updateKickstartReferencesUnlocked(oldId, newId),
  );
}