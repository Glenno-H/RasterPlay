import { RasterPlayer, exposePlayerTools, firmwareSignature } from "./ejs.mjs";
import { amigaGameName } from "./preferences.mjs";
// Each game has its own frame. Use the open AROS firmware in PUAE.
function fail() {
  parent.playerFailed(
    window,
    "The Amiga could not start this game. Try another version.",
  );
}
window.addEventListener("error", fail);
window.addEventListener("unhandledrejection", fail);

// The arrows, X and Z work the joystick. EmulatorJS also puts pad buttons on
// letters, Enter and Tab, and quick saves on 1, 2 and 3. Amiga games need those
// keys, so take them off the pad. Gamepads keep every button.
const freed = {
  1: 83, 2: 86, 3: 13, 9: 65, 10: 81, 11: 69, 12: 9, 13: 82, 16: 72, 17: 70,
  18: 71, 19: 84, 20: 76, 21: 74, 22: 75, 23: 73, 24: 49, 25: 50, 26: 51,
};
const defaultControllers = {
  0: Object.fromEntries(Object.keys(freed).map((button) => [button, { value: "" }])),
};

class Amiga extends RasterPlayer {
  // With typing on, the joystick keys go to the Amiga's keyboard as well.
  typing = false;
  held = new Map();
  loadSettings() {
    super.loadSettings();
    // Controls saved before typing worked still have the old layout. Only that
    // layout has all three quick-save keys, so a player's own choices stay.
    const pad = this.controls?.[0];
    if (![24, 25, 26].every((button) => pad?.[button]?.value === freed[button]))
      return;
    for (const [button, key] of Object.entries(freed))
      if (pad[button]?.value === key) pad[button].value = 0;
  }
  menuOpen() {
    const { frontend } = this;
    return (
      frontend.isRemapping() ||
      frontend.isSettingsMenuOpen() ||
      frontend.isPopupOpen()
    );
  }
  onJoystick(key) {
    return Object.values(this.controls).some((pad) =>
      Object.values(pad ?? {}).some((button) => button?.value === key));
  }
  keyChange(event) {
    // EmulatorJS works the joystick from here.
    if (this.typing && this.started && !this.menuOpen()) event.preventDefault();
    else super.keyChange(event);
  }
  // Runs before the core sees a key, and decides whether it may.
  gateKey(event) {
    const { code, type, keyCode } = event;
    const typed = type === "keyup"
      ? this.held.delete(code)
      : this.started && !this.menuOpen() &&
        !event.metaKey && (this.typing || !this.onJoystick(keyCode));
    if (typed && type === "keydown") this.held.set(code, event);
    this.gameManager.setKeyboardEnabled(typed);
  }
  // A key let go in another window would stay down on the Amiga.
  releaseKeys() {
    for (const { code, key, keyCode, target } of [...this.held.values()])
      target.dispatchEvent(
        new KeyboardEvent("keyup", { code, key, keyCode, which: keyCode, bubbles: true }),
      );
  }
  // These are already validated disk images. Do not unpack NAS filenames
  // or contents as paths. Construct a local playlist with generated names.
  async downloadFiles() {
    await this.initializeGameManager();
    const { images, format, stem, kickstart, kickstartFilename } = this.config;
    if (kickstart)
      this.gameManager.FS.writeFile(
        "/" + (kickstartFilename || "kick34005.A500"),
        kickstart.slice(),
      );
    const names = [];
    for (const [i, image] of images.entries()) {
      const name = stem + "-Disk" + (i + 1) + "." + format;
      this.gameManager.FS.writeFile(
        "/" + name,
        new Uint8Array(await image.arrayBuffer()),
      );
      names.push(name);
    }
    this.fileName = names[0];
    if (names.length > 1) {
      this.fileName = stem + ".m3u";
      this.gameManager.FS.writeFile(
        "/" + this.fileName,
        names.join("\n") + "\n",
      );
    }
    this.config.gameUrl = this.fileName;
    this.startGame();
  }
}

window.startDisk = async (blob, item, profile = {}) => {
  const images = Array.isArray(blob) ? blob : [blob];
  const stem = item.id + (/\b(AGA|A1200)\b/i.test(item.name) ? "(AGA)" : "");
  const model = profile.puaeModel ?? profile.model ?? "auto";
  const chip = profile.chip ?? (profile.expanded ? "4" : "auto");
  const speed = profile.speed ?? "400";
  const kickstartFilename = profile.kickstart?.filename;
  const gameName = amigaGameName(item, profile);
  const player = new Amiga("#machine", {
    gameUrl: stem + "." + item.format,
    stem,
    images,
    format: item.format,
    kickstart: profile.rom,
    kickstartFilename,
    resumeFirmware: await firmwareSignature(profile.rom ? [[kickstartFilename || "kick34005.A500", profile.rom]] : []),
    gameName,
    system: "puae",
    dataPath: "/amiga/",
    coreBase: "/amiga/cores/",
    coreFiles: { wasm: "puae_libretro.wasm" },
    onFail: fail,
    color: "#ff607e",
    defaultControllers,
    startOnLoad: true,
    threads: false,
    forceLegacyCores: true,
    disableDatabases: true,
    disableCue: true,
    shaders: {},
    buttonOpts: { cheat: { visible: false } },
    defaultOptions: {
      puae_kickstart: kickstartFilename
        ? kickstartFilename
        : profile.rom
          ? "auto"
          : "aros",
      puae_model: model,
      puae_chipmem_size: chip,
      puae_floppy_speed: speed,
      puae_floppy_multidrive: "disabled",
      puae_floppy_sound: "0",
      puae_video_standard: profile.video ?? "PAL auto",
      puae_cpu_model: profile.cpuModel ?? "auto",
      puae_cpu_compatibility: profile.cpuCompatibility ?? "memory",
      puae_immediate_blits: profile.immediateBlits ?? "waiting",
      puae_collision_level: profile.collision ?? "playfields",
    },
  });
  player.on("start", () => {
    player.frontend.hideDisksButton();
    if (
      images.length > 1 &&
      player.gameManager.getDiskCount() === images.length
    ) {
      window.insertDisk = (i) => {
        player.gameManager.setCurrentDisk(i);
        return player.gameManager.getCurrentDisk();
      };
      parent.diskControls(window, images.length);
    }
    for (const type of ["keydown", "keypress", "keyup"])
      window.addEventListener(type, (event) => player.gateKey(event), true);
    window.addEventListener("blur", () => player.releaseKeys());
    parent.typingControls?.(window, (on) => {
      player.releaseKeys();
      player.stopAllAutofire();
      player.typing = on;
    });
    exposePlayerTools(player, window.insertDisk ? {
      getDisk: () => player.gameManager.getCurrentDisk(),
      setDisk: (disk) => {
        if (!Number.isInteger(disk) || disk < 0 || disk >= images.length)
          throw Error("The checkpoint refers to a disk outside this set.");
        parent.diskChanged?.(window, window.insertDisk(disk));
      },
    } : {});
    parent.playerStatus(window, "");
    window.focus();
  });
};
