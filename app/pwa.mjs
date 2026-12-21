let prompt;
window.addEventListener("beforeinstallprompt", event => {
  if (location.pathname !== "/setup") return;
  event.preventDefault();
  prompt = event;
  window.dispatchEvent(new Event("rasterplay-install-ready"));
});
window.addEventListener("appinstalled", () => { prompt = null; });

export function canInstall() {
  return !!prompt;
}

export async function installApp() {
  if (!prompt) return;
  const install = prompt;
  prompt = null;
  await install.prompt();
}

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("/sw.js").catch(error => {
    console.warn("RasterPlay could not register its service worker.", error.message);
  });
}
