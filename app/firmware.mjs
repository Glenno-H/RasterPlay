// User-supplied BIOS files live in this browser, independently of game saves.
function openFirmware() {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open("rasterplay-firmware", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function accessFirmware(mode, requests) {
  let db;
  try {
    db = await openFirmware();
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("files", mode);
      const pending = requests(transaction.objectStore("files"));
      transaction.oncomplete = () =>
        resolve(pending.map((item) => item.result));
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    throw Error(
      "Could not access BIOS storage in this browser. Check that site data is enabled.",
    );
  } finally {
    db?.close();
  }
}

export const firmwareSizes = (sizes) =>
  sizes.map((size) => `${size.toLocaleString("en-AU")} bytes`).join(" or ");

const key = (name) => name.toLowerCase();
const validBytes = (spec, bytes) =>
  bytes instanceof Uint8Array && spec.sizes.includes(bytes.byteLength);

export async function importFirmware(spec, file) {
  if (key(file.name) !== key(spec.name))
    throw Error(`Choose the file named ${spec.name}.`);
  if (!spec.sizes.includes(file.size))
    throw Error(`${spec.name} must be ${firmwareSizes(spec.sizes)}.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!validBytes(spec, bytes))
    throw Error(`${spec.name} must be ${firmwareSizes(spec.sizes)}.`);
  await accessFirmware("readwrite", (store) => [
    store.put(bytes, key(spec.name)),
  ]);
}

export async function removeFirmware(name) {
  await accessFirmware("readwrite", (store) => [store.delete(key(name))]);
}

async function readFirmware(specs) {
  if (!specs.length) return [];
  const records = await accessFirmware("readonly", (store) =>
    specs.map(({ name }) => store.get(key(name))),
  );
  return specs.map((spec, index) =>
    validBytes(spec, records[index]) ? records[index] : undefined,
  );
}

export async function installedFirmware(specs) {
  const files = await readFirmware(specs);
  return new Set(
    specs.filter((_, index) => files[index]).map(({ name }) => name),
  );
}

export async function firmwareFor(info) {
  const specs = info.bios ?? [];
  let files;
  try {
    files = await readFirmware(specs);
  } catch (error) {
    if (!info.regionBios && specs.every(({ optional }) => optional)) return [];
    throw Error(
      `${error.message} Open Settings → BIOS files to manage firmware.`,
    );
  }
  const missing = specs.filter(
    (spec, index) => !spec.optional && !files[index],
  );
  if (missing.length)
    throw Error(
      `${info.name} needs ${missing.map(({ name }) => name).join(", ")}. Add the required BIOS files in Settings → BIOS files.`,
    );
  if (info.regionBios && !files.some(Boolean))
    throw Error(
      `${info.name} needs a regional BIOS. Add one of ${specs.map(({ name }) => name).join(", ")} in Settings → BIOS files.`,
    );
  return specs.flatMap(({ name }, index) =>
    files[index] ? [[name, files[index]]] : [],
  );
}
