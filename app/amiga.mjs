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

class Amiga extends RasterPlayer {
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
