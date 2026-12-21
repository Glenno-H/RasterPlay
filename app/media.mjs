import { playerId, selectedCore } from "./preferences.mjs";
import { emulatorSystems } from "./systems.mjs";
import { button, field, node } from "./extras.mjs";

// Personal extras never leave this browser. Only raster images and videos
// are rendered. Manuals are saved to a PDF file for the device's reader.
const types = {
  front: ["Front cover","image/png,image/jpeg,image/webp",8],
  back: ["Back cover","image/png,image/jpeg,image/webp",8],
  overlay: ["Keyboard overlay","image/png,image/jpeg,image/webp",8],
  manual: ["Manual","application/pdf",25],
  video: ["Gameplay clip","video/mp4,video/webm",64],
};
const reference = item => [playerId, item.system, item.id];
let connection;
async function access(key, change, value) {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("rasterplay.extras", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("media");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = await connection;
  return new Promise((resolve,reject) => {
    const tx = db.transaction("media", change ? "readwrite" : "readonly");
    const store = tx.objectStore("media");
    const req = change === "save" ? store.put(value,key) : change === "delete" ? store.delete(key) : store.get(key);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}
function compatible(item, parent) {
  const info = emulatorSystems.get(item.system);
  const core = info ? selectedCore(info) : item.system === "amiga" ? "puae" : "RVMPlayer";
  const box = node("details","","media-tools");
  box.append(node("summary","Controls and player support"),node("p","Player · " + core),
    node("p",info?.help || (item.system === "amiga" ? "Arrow keys and X to fire. Click for mouse control." : "CPC keyboard. Choose a program to start a disk.")));
  if (core === "RVMPlayer") box.append(node("p","Display presets and keyboard input. Checkpoints and rewind are unavailable for this player."));
  else box.append(node("p","Controller mapping is in the player. Checkpoints and rewind appear when the core supports save states. Check individual games for multiplayer support."));
  if (info?.bios?.length) box.append(node("p", "Firmware · " + info.bios.map(b => b.name + (b.optional ? " (optional)" : "")).join(", ")));
  const link = node("a","Open player settings");
  link.href = item.system === "amiga" ? "/settings#amiga/" + item.id : "/settings";
  box.append(link);
  parent.append(box);
}
let dispose;
document.addEventListener("gameextras",({detail:{item,body}}) => {
  dispose?.();
  compatible(item,body);
  const box = node("details","","media-tools");
  const files = node("div","","media-grid");
  const choice = node("select"), input = node("input"), status = node("p");
  status.setAttribute("role","status");
  for (const [id,[name]] of Object.entries(types)) choice.add(new Option(name,id));
  input.type = "file";
  choice.onchange = () => { input.accept = types[choice.value][1]; input.value = ""; };
  choice.onchange();
  box.append(node("summary","Personal covers, manual, keyboard and video"), files,
    node("p","Add files from your own collection. They stay in this browser for this player."),
    field("Media type",choice),field("Choose media",input),status);
  body.append(box);
  const urls = new Map();
  let closed = false;
  const dialog = body.closest("dialog");
  const observer = new MutationObserver(() => { if (!box.isConnected) cleanup(); });
  observer.observe(body,{childList:true});
  function cleanup() {
    closed = true;
    observer.disconnect();
    dialog.removeEventListener("close",cleanup);
    for (const url of urls.values()) URL.revokeObjectURL(url);
    files.replaceChildren();
  }
  dispose = cleanup;
  dialog.addEventListener("close",cleanup);
  async function display(id) {
    const key = [...reference(item),id];
    const entry = await access(key);
    if (closed) return;
    if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
    files.querySelector("." + id)?.remove();
    if (!entry) return;
    const url = URL.createObjectURL(entry);
    urls.set(id,url);
    const card = node("div","",id);
    const label = types[id][0];
    if (id === "manual") {
      const link = node("a","Download manual");
      link.href = url;
      link.download = "manual.pdf";
      card.append(link);
    } else {
      const media = node(id === "video" ? "video" : "img");
      if (id === "video") { media.controls = true; media.preload = "metadata"; }
      else media.alt = label;
      media.src = url;
      card.append(media);
    }
    card.append(button("Remove " + label.toLowerCase(),async () => {
      await access(key,"delete");
      await display(id);
    }));
    files.append(card);
  }
  box.ontoggle = () => {
    if (!box.open || box.dataset.loaded) return;
    box.dataset.loaded = "yes";
    Promise.all(Object.keys(types).map(display)).catch(() => status.textContent = "Browser media storage unavailable.");
  };
  input.onchange = async () => {
    const id = choice.value, file = input.files[0];
    if (!file) return;
    const [name,allow,mb] = types[id];
    if (!allow.split(",").includes(file.type) || !file.size || file.size > mb * 1024 ** 2) {
      status.textContent = "Use " + allow + " up to " + mb + " MiB.";
      return;
    }
    try {
      await access([...reference(item),id],"save",file);
      await display(id);
      input.value = "";
      status.textContent = name + " saved.";
    } catch { status.textContent = "Could not save media. Check free browser storage."; }
  };
});

let overlay, launched;
function clearOverlay() {
  launched = undefined;
  document.querySelector("#keyboard-extra")?.remove();
  if (overlay) URL.revokeObjectURL(overlay);
  overlay = undefined;
}
document.addEventListener("replayback",clearOverlay);
document.addEventListener("replaylaunch",async ({detail:{item,system}}) => {
  clearOverlay();
  if (item?.local || !item?.id) return;
  launched = item;
  const entry = await access([...reference({...item,system}),"overlay"]).catch(() => null);
  if (!entry || item !== launched) return;
  const box = node("details"), img = new Image();
  box.id = "keyboard-extra";
  img.alt = "Keyboard overlay";
  img.src = overlay = URL.createObjectURL(entry);
  box.append(node("summary","Keyboard overlay"), img);
  document.querySelector("#instructions").after(box);
});
