// Keep RVMPlayer's keyboard, worker and audio lifetime bound to one frame.
let machine;
const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.min(max, Math.max(min, Math.round(number)))
    : fallback;
};
function fail(message) {
  parent.playerFailed(window, message);
}
window.addEventListener("error", () =>
  fail("Could not initialise the player. Check WebGL 2 and audio support."),
);
window.addEventListener("unhandledrejection", () =>
  fail(
    "Could not start the disk or browser audio. Try a desktop browser on localhost or HTTPS.",
  ),
);
window.startDisk = (blob, command, settings = {}) => {
  if (!window.isSecureContext || !window.AudioWorkletNode)
    return fail(
      "Audio needs localhost or HTTPS. Open RasterPlay in a desktop browser.",
    );
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe)
    return fail(
      "This browser needs WebGL 2. Check that hardware acceleration is enabled.",
    );
  probe.getExtension("WEBGL_lose_context")?.loseContext();
  const url = URL.createObjectURL(blob);
  machine = window.rvmPlayer_cpc6128(document.querySelector("#machine"), {
    disk: { type: "dsk", url },
    command,
    delayInitial: clamp(settings.delayInitial, 1, 1000, 160),
    warpFrames: clamp(settings.warpFrames, 0, 2500, 490),
    videoMode: settings.videoMode === "tv" ? "tv" : "hd",
    pause: settings.showPause !== false,
    // In this pinned build video:false and volumeSlider:false leave missing
    // elements that startup code still uses. Keep both enabled and hide their
    // controls instead.
    video: true,
    volumeSlider: true,
  });
  if (settings.showVideo === false) machine.bVideo.style.display = "none";
  if (settings.showVolume === false)
    for (const control of [machine.bMute, machine.sVolume])
      control.style.display = "none";
  machine.sVolume.setValue(clamp(settings.volume, 0, 100, 80) / 100);
  // RVMPlayer 0.1.1 fetches asynchronously. Trigger its one-shot start only
  // after the disk worker has acknowledged insertion, never on the ROM event.
  machine.addEventListener(
    "diskLoaded",
    () => {
      URL.revokeObjectURL(url);
      parent.playerStatus(window, "Disk inserted · Starting CPC…");
      machine.container.click();
    },
    { once: true },
  );
  machine.worker.addEventListener("error", () =>
    fail("The CPC worker stopped. Try another disk."),
  );
  const timer = setInterval(() => {
    if (!machine.port || machine.warping || !machine.ready) return;
    if (machine.audioContext.state === "suspended") {
      parent.playerStatus(
        window,
        "Click the screen to enable audio and controls",
      );
      return;
    }
    clearInterval(timer);
    parent.playerStatus(window, "");
    window.focus();
  }, 100);
};
window.addEventListener("pointerdown", () => machine?.audioContext?.resume());
window.addEventListener("pagehide", () => {
  machine?.worker.terminate();
  machine?.audioContext?.close();
});
