import EmulatorJS from "/amiga/src/emulator.js";
// Shared EmulatorJS adapter for the Amiga and the generic player. It serves
// pinned, pre-unpacked cores, never contacts an update service, tolerates
// disabled storage and keeps RasterPlay's managed options authoritative.

// EmulatorJS reads window.localStorage even when disableLocalStorage is set.
let storage = false;
try {
  localStorage.getItem("ejs-settings");
  storage = true;
} catch {}

export class RasterPlayer extends EmulatorJS {
  preGetSetting(key) {
    return storage ? super.preGetSetting(key) : this.config.defaultOptions[key];
  }
  loadSettings() {
    if (!storage) return;
    const key = this.getLocalStorageKey();
    const managed = Object.keys(this.config.defaultOptions || {});
    let raw = null;
    let filtered = false;
    try {
      raw = localStorage.getItem(key);
      if (raw) {
        const data = JSON.parse(raw);
        if (data?.settings && typeof data.settings === "object") {
          for (const name of managed) {
            if (Object.hasOwn(data.settings, name)) {
              delete data.settings[name];
              filtered = true;
            }
          }
          if (filtered) localStorage.setItem(key, JSON.stringify(data));
        }
      }
    } catch (error) {
      if (error instanceof DOMException) {
        storage = false;
        return;
      }
      // Let EmulatorJS report malformed saved settings itself.
    }
    try {
      super.loadSettings();
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      storage = false;
    } finally {
      if (filtered) {
        try {
          localStorage.setItem(key, raw);
        } catch {
          storage = false;
        }
      }
    }
  }
  saveSettings() {
    if (!storage) return;
    try {
      super.saveSettings();
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      storage = false;
    }
  }
  // Serve the unpacked, pinned core. The bundled 7z loader needs eval.
  async downloadGameCore() {
    const { coreBase, coreFiles } = this.config;
    const read = async (name, format) => {
      const response = await fetch(coreBase + name);
      if (!response.ok) throw Error("Missing emulator core");
      return response[format]();
    };
    const [core, build, license, wasm] = await Promise.all([
      read("core.json", "json"),
      read("build.json", "json"),
      read("license.txt", "text"),
      read(coreFiles.wasm, "arrayBuffer"),
    ]);
    this.checkCoreCompatibility(build);
    this.buildVersion = build.version;
    this.extensions = core.extensions;
    this.coreName = core.name;
    this.repository = core.repo;
    this.defaultCoreOpts = core.options;
    this.enableMouseLock = core.options.supportsMouse;
    this.retroarchOpts = core.retroarchOpts;
    this.saveFileExt = core.save;
    this.license = license;
    this.initModule(wasm);
  }

  // RasterPlay's managed options win over the EmulatorJS options saved for
  // this gameName, and apply before boot even without saved preferences.
  getCoreSettings() {
    const defaults = this.config.defaultOptions || {};
    let saved = "";
    if (storage) {
      try {
        saved = super.getCoreSettings() || "";
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        storage = false;
      }
    }
    const managed = new Set(Object.keys(defaults));
    const lines = saved.split(/\r?\n/).filter((line) => {
      const equals = line.indexOf("=");
      return equals > 0 && !managed.has(line.slice(0, equals).trim());
    });
    for (const [key, value] of Object.entries(defaults))
      lines.push(key + " = " + (isNaN(value) ? JSON.stringify(value) : value));
    return lines.join("\n") + "\n";
  }
  // Local preview runs on loopback too. Never contact an update service.
  checkForUpdates() {}
  startGameError() {
    this.config.onFail?.();
  }
}

// Save states can depend on BIOS contents. Hash the bytes rather than the
// browser-local firmware records so identical files work on other devices.
export async function firmwareSignature(files) {
  if (files.length === 0) return null;
  if (!crypto.subtle) return false;
  try {
    const hash = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const signatures = await Promise.all(files.map(async ([name, bytes]) => [name, await hash(bytes)]));
    signatures.sort((a, b) => (a[0] > b[0]) - (a[0] < b[0]));
    return await hash(new TextEncoder().encode(JSON.stringify(signatures)));
  } catch {
    return false;
  }
}

// These are cores with implemented user cheat-code handlers. The shared
// libretro set_cheat wrapper is present even on cores with a stub handler.
const cheatCores = new Set([
  "fceumm", "nestopia", "snes9x", "gambatte", "mgba", "genesis_plus_gx",
]);

export function exposePlayerTools(player, options = {}) {
  const manager = player.gameManager;
  const supportsState = Boolean(manager.supportsStates?.());
  const { frontend } = player;
  const video = frontend.canvas;
  // Returning from the page's own controls focuses the frame, not the player.
  // It would miss every key until the player clicks the picture.
  const focusPlayer = () => {
    if (document.activeElement === document.body)
      frontend.elements?.parent.focus({ preventScroll: true });
  };
  window.addEventListener("focus", focusPlayer);
  // Pads may already have been discovered before the control menu existed.
  // Assign those once now. EmulatorJS handles later connects and remaps.
  if (frontend.gamepadSelection) {
    for (const pad of player.gamepad.gamepads.filter(Boolean)) {
      const slot = frontend.gamepadSelection.indexOf("");
      const value = player.getGamepadSelectionValue(pad.index);
      if (slot >= 0 && value && !frontend.gamepadSelection.includes(value))
        frontend.gamepadSelection[slot] = value;
    }
    frontend.updateGamepadLabels();
  }
  parent.playerReady?.(window, {
    variant: player.config.resumeFirmware === false ? null : JSON.stringify([
      player.config.system, player.buildVersion, player.config.format,
      player.config.resumeFirmware ?? null, player.config.images?.length ?? 1,
      player.config.defaultOptions,
    ]),
    controls: player.frontend.controlMenu ? () => {
      player.frontend.controlMenu.style.display = "";
      window.focus();
    } : null,
    cheats: cheatCores.has(player.config.system) ? () => {
      player.frontend.cheatMenu.style.display = "";
      window.focus();
    } : null,
    active: () => !player.paused && !player.isNetplay,
    state: supportsState ? () => manager.getState().slice() : null,
    load: supportsState ? (state, disk) => {
      if (disk !== undefined && options.setDisk) options.setDisk(disk);
      manager.loadState(new Uint8Array(state));
    } : null,
    disk: options.getDisk,
    screenshot: supportsState ? async () => {
      // The bundled helper polls forever if the core can't take a screenshot.
      // Bound the wait and take the core's actual frame, free of menus/effects.
      const path = "/screenshot.png";
      try { manager.FS.unlink(path); } catch {}
      manager.functions.screenshot();
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          return new Blob([manager.FS.readFile(path)], { type: "image/png" });
        } catch {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      // Some hardware renderers can only capture the frontend canvas.
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), 500);
        requestAnimationFrame(() => video.toBlob(blob => {
          clearTimeout(timer);
          resolve(blob);
        }));
      });
    } : null,
  });
}
