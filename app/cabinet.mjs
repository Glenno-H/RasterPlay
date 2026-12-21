import { gameTitle } from "./artwork.mjs";
import { button, node, panel } from "./extras.mjs";

// A short section of the arcade floor is built around the player. Page in
// adjacent games as the camera moves, even for very large collections.
export async function openArcade({play, systemName, photo, query}) {
  const {dialog, body, status} = panel("Arcade", "arcade-floor");
  const scene = node("div", "", "cabinet-scene"), wall = node("div", "", "cabinet-wall");
  const label = node("h3"), counter = node("p");
  const controls = node("div","","cabinet-controls");
  const pages = new Map();
  let total = 0, at = 0, selected, previous, camera = 0, epoch = 0, raf, last = 0;
  const wrap = n => (n % total + total) % total;
  async function get(n) {
    const start = Math.floor(n / 30) * 30;
    if (!pages.has(start)) pages.set(start, query(start, stop.signal));
    const data = await pages.get(start);
    total = data.total;
    return data.items[n - start];
  }
  function cabinet(item, slot) {
    const machine = node("div","","cabinet");
    machine.style.setProperty("--tint", ["#fd6088","#67e9e2","#fac875","#ae92ff","#92e6a2"][slot%5]);
    machine.style.setProperty("--slot", slot);
    const name = node("strong",systemName(item.system,true));
    const display = photo(item, "screen");
    if (display.firstElementChild?.tagName === "IMG") display.firstElementChild.loading = "eager";
    const deck = node("div","","cabinet-deck");
    for (let i=0;i<4;i++) deck.append(node("i"));
    machine.append(name, display, deck, node("span",gameTitle(item)), node("div","","coin-slot"));
    machine.onclick = () => slot === at ? startGame() : move(slot);
    return machine;
  }
  function startGame() {
    if (!selected?.playable) return;
    dialog.close();
    play(selected);
  }
  async function move(n, snap=false) {
    if (!total) return;
    const current = ++epoch;
    at = wrap(n);
    selected = null;
    playButton.disabled = true;
    const first = Math.max(0,at-3), end = Math.min(total,at+4);
    const items = await Promise.all(Array.from({length:end-first},(_,i)=>get(first+i)));
    if (current !== epoch || !dialog.open) return;
    for (const start of pages.keys()) if (start < first-30 || start > end) pages.delete(start);
    for (const child of [...wall.children]) {
      const slot = Number(child.dataset.slot);
      if (slot < first || slot >= end) child.remove();
    }
    items.forEach((item,i) => {
      const slot = first + i;
      let machine = wall.querySelector('[data-slot="' + slot + '"]');
      if (!machine) {
        machine = cabinet(item, slot);
        machine.dataset.slot = slot;
        wall.append(machine);
      }
      machine.classList.toggle("lit",slot===at);
    });
    selected = items[at-first];
    label.textContent = gameTitle(selected);
    counter.textContent = systemName(selected.system) + " · " + (at+1).toLocaleString() + " / " + total.toLocaleString();
    playButton.disabled = !selected.playable;
    playButton.textContent = selected.playable ? "Play" : "Indexed only";
    scene.classList.toggle("jump",snap || Math.abs(at-camera)>3);
    camera = at;
    wall.style.setProperty("--camera",at);
  }
  function action(key) {
    if (!dialog.open) return;
    switch (key) {
      case "ArrowLeft": return move(at-1);
      case "ArrowRight": return move(at+1);
      case "ArrowUp": return move(at-10);
      case "ArrowDown": return move(at+10);
      case "Enter": return startGame();
      case "Escape": return dialog.close();
    }
  }
  function gamepad(now) {
    if (!dialog.open) return;
    const controller = [...navigator.getGamepads()].find(p => p?.mapping==="standard");
    if (controller) {
      const keys = {0:"Enter",1:"Escape",12:"ArrowUp",13:"ArrowDown",14:"ArrowLeft",15:"ArrowRight"};
      const index = Object.keys(keys).find(i => controller.buttons[i]?.pressed);
      const key = keys[index] || (controller.axes[0] < -.6 ? "ArrowLeft" : controller.axes[0] > .6 ? "ArrowRight" : "");
      if (key && (key !== previous || (key.startsWith("Arrow") && now-last>260))) {
        action(key);
        last=now;
      }
      previous=key;
    }
    raf = requestAnimationFrame(gamepad);
  }
  const stop = new AbortController();
  const playButton = button("Play",startGame,"primary");
  const tv = button("TV mode",async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  });
  tv.hidden = !document.fullscreenEnabled;
  const tvLabel = () => tv.textContent = document.fullscreenElement ? "Exit TV mode" : "TV mode";
  document.addEventListener("fullscreenchange",tvLabel,{signal:stop.signal});
  tvLabel();
  dialog.addEventListener("keydown",event => {
    if (event.key.startsWith("Arrow") || event.key === "Enter" && event.target === playButton) {
      event.preventDefault();
      action(event.key);
    }
  });
  dialog.onclose = () => {
    stop.abort();
    cancelAnimationFrame(raf);
  };
  controls.append(button("←",()=>move(at-1)), playButton, button("→",()=>move(at+1)),
    button("Shuffle",()=>move(Math.floor(Math.random()*total),true)),tv);
  scene.append(wall);
  body.append(scene,label,counter,controls,node("p","← → Walk · ↑ ↓ Skip ten · A Play · B Back"));
  status.textContent = "Opening the arcade…";
  try {
    await get(0);
    if (!total) {status.textContent = "No games here. Change the shelf filters and try again."; controls.hidden = true; return;}
    await move(0,true);
    status.textContent = "";
    playButton.focus({preventScroll:true});
    if (navigator.getGamepads) raf = requestAnimationFrame(gamepad);
  } catch { status.textContent = "Unable to load this shelf. Close the arcade and try again."; }
}
