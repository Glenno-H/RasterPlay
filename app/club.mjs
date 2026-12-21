import { profileKey, players, playerId } from "./preferences.mjs";
import { gameTitle } from "./artwork.mjs";
import { emulatorSystems } from "./systems.mjs";
import { panel, node, button, field, request, patchIPS } from "./extras.mjs";

const api = (action, data) => request("/api/club/" + action, data);
const key = item => item.system + ":" + item.id;
function section(name) {
  const details = node("details");
  details.append(node("summary", name));
  return details;
}

function achievements(body, item, status) {
  const box = section("RetroAchievements");
  const saved = profileKey("achievements." + key(item));
  const progress = node("div");
  function render(record) {
    progress.replaceChildren();
    if (!record) return;
    const link = node("a",record.title + " · " + record.list.filter(row => row.earned).length +
      " of " + record.list.length + " unlocked ↗");
    link.href = "https://retroachievements.org/game/" + Number(record.id);
    link.target = "_blank";
    link.rel = "noreferrer";
    progress.append(link);
    for (const entry of record.list) progress.append(node("p",
      (entry.earned ? "✓ " : "○ ") + entry.name + " · " + entry.points + " points"));
    progress.append(button("Remove progress", () => { localStorage.removeItem(saved); render(); }));
  }
  try { render(JSON.parse(localStorage.getItem(saved))); } catch {}
  const input = node("input");
  input.type = "file";
  input.accept = ".json";
  input.onchange = async () => {
    try {
      if (!input.files.length) return;
      if (input.files[0].size > 5 * 1024 ** 2) throw Error();
      const data = JSON.parse(await input.files[0].text());
      const record = { title:String(data.Title ?? data.title ?? "").slice(0,160), id:Number(data.ID ?? data.id),
        list:Object.values(data.Achievements || data.achievements || {}).map(row => ({
          name:String(row.Title ?? row.title ?? "").slice(0,160),
          points:Number(row.Points ?? row.points) || 0,
          earned:!!(row.DateEarned || row.dateEarned || row.DateEarnedHardcore || row.dateEarnedHardcore)
        })) };
      if (!Number.isSafeInteger(record.id) || record.id < 1 || !record.title || !record.list.length || record.list.length > 2000) throw Error();
      progress.replaceChildren(button("Use progress for " + record.title, () => {
        localStorage.setItem(saved, JSON.stringify(record));
        render(record);
      }));
    } catch { status.textContent = "Choose a RetroAchievements game progress JSON export."; }
  };
  box.append(node("p","View unlocks earned elsewhere. This player cannot submit achievements. Import a game progress response from the optional helper in tools."), field("Progress JSON",input),progress);
  body.append(box);
}

function translations(body, item, {openDisk, fetchDisk}, status, dialog) {
  const info = emulatorSystems.get(item.system);
  if (!info || info.arcade || info.maxBytes > 64 * 1024 ** 2 || !item.playable) return;
  const box = section("Translations and patches");
  const input = node("input");
  input.type = "file";
  input.accept = ".ips";
  const area = node("div");
  const saved = profileKey("ips." + key(item));
  function render(name, bytes) {
    area.replaceChildren();
    if (!bytes) return;
    area.append(node("p", name), button("Play patched copy", async () => {
      const source = await fetchDisk(item.system, item.id);
      if (source.size > 32 * 1024 ** 2) throw Error("Choose a game up to 32 MiB.");
      const result = patchIPS(new Uint8Array(await source.arrayBuffer()), bytes);
      if (!dialog.open) return;
      const blob = new Blob([result]);
      blob.romFormat = source.romFormat;
      dialog.close();
      // Local ID is recomputed from patched bytes for separate battery saves.
      await openDisk(item.name, document.querySelector("#heading"), () => blob, item.system, {...item, local:true});
    }), button("Forget patch", () => {
      localStorage.removeItem(saved);
      input.value = "";
      render();
    }));
  }
  try {
    const stored = JSON.parse(localStorage.getItem(saved));
    if (stored) render(stored.name, Uint8Array.from(atob(stored.data), c => c.charCodeAt(0)));
  } catch {}
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 ** 2 || (await file.slice(0,5).text()) !== "PATCH") {
      status.textContent = "Choose an IPS file up to 8 MiB.";
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    render(file.name, bytes);
    try {
      localStorage.removeItem(saved);
      if (bytes.length > 512 * 1024) throw Error();
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      localStorage.setItem(saved, JSON.stringify({name:file.name,data:btoa(binary)}));
      status.textContent = "Patch saved for this player.";
    } catch { status.textContent = "Patch available for this session only."; }
  };
  box.append(node("p","Use an IPS file made for this exact release. The original stays untouched. Games up to 32 MiB. Patches up to 512 KiB can be remembered here."), field("Choose IPS", input), area);
  body.append(box);
}

export async function openClub(options) {
  const {item, systemName, play, collections, details} = options;
  const {body, status, dialog} = panel(item ? gameTitle(item) : "Household");
  const nickname = node("input");
  nickname.maxLength = 32;
  nickname.value = players().list.find(p => p.id === playerId)?.name || "Player 1";
  const name = () => nickname.value.trim();
  const intro = node("p","Posts are visible to everyone using this server. Nicknames and scores are self-reported.");
  const board = node("div");
  let game = item;
  if (game) {
    body.append(node("strong",systemName(item.system) + " · " + item.name));
    translations(body, item, options, status, dialog);
    achievements(body, item, status);
  }
  try {
    if (!game) {
      const result = await api("weekly");
      game = result.item;
      if (!game) throw Error("Add a playable game to start the weekly challenge.");
      body.append(node("h3","This week’s challenge"), node("strong",gameTitle(game) + " · " + systemName(game.system)),
        node("p","Highest score wins. A new challenge starts on Monday at midnight UTC."));
    }
    const start = button("Play now", () => { dialog.close(); play(game); }, "primary");
    if (game.playable) body.append(start);
    body.append(button("Game details", () => {dialog.close(); details(game);}), intro, field("Nickname",nickname), board);
    const ref = key(game);
    const score = node("input");
    score.type = "number";
    score.min = "0";
    score.max = "999999999999";
    const report = node("textarea");
    report.maxLength = 800;
    report.placeholder = "Tell others what works or which buttons to press.";
    const kind = node("select");
    for (const label of ["Works well","Has issues","Won’t start","Instructions","Control mapping"]) kind.add(new Option(label));
    async function refresh() {
      const result = await api("game?game=" + encodeURIComponent(ref));
      const leaders = item ? result.scores : result.weekly;
      board.replaceChildren(node("h3", item ? "High scores" : "Weekly scores"));
      if (!leaders.length) board.append(node("p","No scores yet."));
      leaders.forEach((row,i) => board.append(node("p",(i+1) + ". " + row.name + " · " + row.score.toLocaleString())));
      board.append(field("Your score",score), button("Post score", async () => {
        await api("score",{game:ref, name:name(),score:score.valueAsNumber});
        score.value = "";
        await refresh();
      }), node("h3","Compatibility and tips"));
      for (const note of result.reports) board.append(node("p",note.name + " · " + note.content));
      board.append(field("Report",kind), field("Notes",report),button("Share report", async () => {
        if (!report.value.trim()) throw Error("Add a note before sharing.");
        await api("report",{game:ref,name:name(),content:kind.value + " · " + report.value.trim()});
        report.value = "";
        await refresh();
      }));
    }
    await refresh();
    if (item) return;
    const list = node("div");
    async function shared() {
      list.replaceChildren();
      for (const row of await api("collections")) {
        const entry = JSON.parse(row.content);
        list.append(button("Copy “" + entry.title + "” from " + row.name + " · " + entry.members.length,
          () => {collections.importList(entry); dialog.close();}));
      }
    }
    body.append(node("h3","Shared collections"));
    const choices = collections.lists(), picker = node("select");
    for (const entry of choices) picker.add(new Option(entry.name, entry.id));
    if (choices.length) body.append(field("Your collection",picker), button("Share a copy", async () => {
      const entry = choices.find(c => c.id === picker.value);
      await api("collection", {name:name(),content:{title:entry.name, members:entry.members}});
      await shared();
    }));
    else body.append(node("p","Add a game to a collection to share it here."));
    body.append(list);
    await shared();
  } catch (err) { status.textContent = err.message; }
}
