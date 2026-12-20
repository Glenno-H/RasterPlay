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
