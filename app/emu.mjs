import { RasterPlayer, exposePlayerTools, firmwareSignature } from "./ejs.mjs";
import { emulatorSystems } from "./systems.mjs";
import { firmwareFor } from "./firmware.mjs";
import { arcadeStem } from "./arcade.mjs";
import { zipEntries, zipRead } from "./zip.mjs";

let failed = false;
function fail(message = "This game could not start. Try another version.") {
  if (failed) return;
  failed = true;
  parent.playerFailed(window, message);
}
window.addEventListener("error", () => fail());
window.addEventListener("unhandledrejection", () => fail());

class Generic extends RasterPlayer {
  // EmulatorJS normally fetches PSP assets from its CDN and unpacks via eval.
  // Use only the local pinned archive and our bounded ZIP reader.
  async downloadFile(name, ...args) {
    if (name !== "cores/ppsspp-assets.zip") return super.downloadFile(name, ...args);
    const response = await fetch("/cores/ppsspp/assets.zip");
    if (!response.ok) throw Error("Missing PPSSPP support files");
    const archive = new Uint8Array(await response.arrayBuffer());
    const assets = [];
    for (const entry of zipEntries(archive)) {
      if (entry.name.endsWith("/") || entry.name.startsWith("debugger/")) continue;
      if (entry.name.split("/").some(part => !part || part === "." || part === ".." || part.includes("\\")))
        throw Error("Invalid PPSSPP asset path");
      assets.push({filename: entry.name, bytes: await zipRead(archive, entry, 16 * 1024 * 1024)});
    }
    return {data: {files: assets}};
  }

  // Only allowlisted BIOS names and pinned support files use extra paths.
  async downloadFiles() {
    await this.initializeGameManager();
    const { rom, format, stem, extras } = this.config;
    for (const [name, bytes] of extras)
      this.gameManager.writeFile("/" + name, bytes);
    this.fileName = stem + "." + format;
    this.gameManager.FS.writeFile("/" + this.fileName, rom);
    this.config.gameUrl = this.fileName;
    this.startGame();
  }
}

function loadCore(core) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/cores/" + core + "/core.js";
    script.onload = resolve;
    script.onerror = () => reject(Error("Missing emulator core"));
    document.head.append(script);
  });
}

async function extrasFor(info) {
  if (info.core !== "prboom") return firmwareFor(info);
  const response = await fetch("/cores/prboom/prboom.wad");
  if (!response.ok) throw Error("Missing Doom resources");
  return [["prboom.wad", new Uint8Array(await response.arrayBuffer())]];
}

// rom: Uint8Array of the game. item: { id, name, format }. profile: player id.
window.startGame = async (systemId, rom, item, profile = {}) => {
  const info = { ...emulatorSystems.get(systemId) };
  if (!info.core) return fail("This system is not available.");
  if (info.alternatives.includes(profile.core)) info.core = profile.core;
  try {
    const [extras] = await Promise.all([extrasFor(info), loadCore(info.core)]);
    // Battery saves are named after the content file and persist in
    // IndexedDB, so the file name must be unique per game and player.
    const profileTag =
      profile.playerId && profile.playerId !== "default"
        ? "-" + String(profile.playerId).replace(/[^a-z0-9_-]/gi, "")
        : "";
    const id = /^[0-9a-f]{32}$/.test(item.id) ? item.id : "game";
    const gameName = systemId + "-" + id + profileTag;
    // Arcade cores identify the machine by the original set name.
    // DOS commands need 8.3 filenames. Preserve a separate per-player gameName.
    const stem = info.arcade ? arcadeStem(item.name)
      : systemId === "dos" && item.format !== "dosz" ? id.slice(0, 8)
      : gameName;
    const player = new Generic("#machine", {
      rom,
      format: item.format,
      stem,
      extras,
      resumeFirmware: await firmwareSignature(extras),
      gameUrl: stem + "." + item.format,
      gameName,
      system: info.core,
      dataPath: "/amiga/",
      coreBase: "/cores/" + info.core + "/",
      coreFiles: { wasm: "core.wasm" },
      onFail: () => fail(),
      color: "#ff607e",
      startOnLoad: true,
      threads: !!info.threads,
      forceLegacyCores: !["ppsspp", "azahar"].includes(info.core),
      disableDatabases: true,
      disableCue: true,
      shaders: {},
      buttonOpts: { cheat: { visible: false } },
      defaultOptions: info.options || {},
    });
    window.emulator = player;
    player.on("start", () => {
      exposePlayerTools(player);
      parent.playerStatus(window, "");
      window.focus();
    });
  } catch (error) {
    fail(error?.message);
  }
};
