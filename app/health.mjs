import { node, button, field, panel, request, download } from "./extras.mjs";
const path = "/api/manage/health";

export function compareDat(xml, rows) {
  if (/<!ENTITY/i.test(xml)) throw Error("Unsupported DAT entities.");
  const tree = new DOMParser().parseFromString(xml, "application/xml");
  if (tree.querySelector("parsererror")) throw Error("Use a Logiqx XML DAT file.");
  const available = new Set(), names = new Set();
  for (const row of rows) {
    names.add(row.path.split("/").pop());
    for (const kind of ["sha256", "sha1", "crc"])
      if (row[kind]) available.add(kind + ":" + row[kind]);
  }
  const matched = [], missing = [], different = [];
  for (const rom of tree.querySelectorAll("rom")) {
    if (rom.getAttribute("status") === "nodump") continue;
    const type = ["sha256","sha1","crc"].find(k => rom.getAttribute(k));
    if (!type) continue;
    const name = rom.getAttribute("name") || "Unnamed";
    const found = available.has(type + ":" + rom.getAttribute(type).toLowerCase());
    (found ? matched : names.has(name) ? different : missing).push(name);
  }
  if (!matched.length && !missing.length && !different.length)
    throw Error("No ROM checksums found in this DAT.");
  return { matched, missing, different };
}

export async function showHealth(systemName) {
  const {dialog, body, status} = panel("Library health");
  const controller = new AbortController();
  const call = (suffix, data) => request(path + suffix, data, controller.signal);
  let timer, task, rows = [];
  dialog.onclose = () => { clearTimeout(timer); controller.abort(); };
  try {
    status.textContent = "Checking the index…";
    const stats = await call("?summary");
    status.textContent = "";
    const select = node("select");
    select.add(new Option("All systems", "all"));
    for (const item of stats) {
      const line = node("div", "", "club-item");
      line.append(node("strong", systemName(item.system)));
      if (item.offline) line.append(node("span","Offline"));
      else {
        select.add(new Option(systemName(item.system), item.system));
        line.append(node("span", item.files.toLocaleString() + " files · " +
          (item.files - item.covers).toLocaleString() + " without a cover"));
        if (item.missing) {
          const detail = node("details");
          detail.append(node("summary", item.missing + " incomplete sets"));
          for (const set of item.sets) detail.append(node("p", set.name + " · missing " + set.missing.join(", ")));
          line.append(detail);
        }
      }
      body.append(line);
    }
    const art = node("a", "Download missing artwork");
    art.href = "/settings#art";
    const result = node("div"), progress = node("p");
    const start = button("Verify files", () => refresh({ system:select.value }), "primary");
    const cancel = button("Stop check", () => refresh({cancel:task}));
    cancel.hidden = true;
    body.append(art, node("h3","File verification"),
      node("p","Reads each playable game once. ZIP games use the extracted ROM. Large libraries can take hours. You can close this window while the check runs."),
      field("Library", select), start, cancel, progress, result);
    async function refresh(data) {
      clearTimeout(timer);
      start.disabled = true;
      try {
        let page = await call("", data);
        if (!page.id) { start.disabled = false; return; }
        task = page.id;
        cancel.hidden = !page.running;
        progress.textContent = page.checked.toLocaleString() + " checked · " + (page.bytes / 1048576).toFixed(1) +
          " MiB of game data · " + page.duplicates + (page.duplicates === 1 ? " exact duplicate" : " exact duplicates") + " · " + page.failed + " unreadable or unsupported" +
          (page.running ? " · Checking…" : page.error ? " · " + page.error : page.cancelled ? " · Stopped" : " · Complete");
        result.replaceChildren();
        if (page.running) {
          timer = setTimeout(() => refresh().catch(e => status.textContent = e.message), 1800);
          return;
        }
        rows = page.rows;
        while (rows.length < page.checked) {
          const part = await call("?offset=" + rows.length);
          if (part.id !== task || !part.rows.length) throw Error("A newer check has started. Reopen Library health.");
          rows.push(...part.rows);
        }
        const issues = rows.filter(row => row.duplicate || row.invalid);
        for (const row of issues.slice(0,60)) result.append(node("p", row.system + "/" + row.path +
          (row.duplicate ? " matches " + row.duplicate : " · check file")));
        if (issues.length > 60) result.append(node("p","Download the report for the full list."));
        const input = node("input"), output = node("div");
        input.type = "file";
        input.accept = ".dat,.xml";
        input.onchange = async () => {
          try {
            const file = input.files[0];
            if (!file) return;
            if (file.size > 24 * 1024 ** 2) throw Error("Choose a DAT under 24 MiB.");
            const report = compareDat(await file.text(), rows);
            output.replaceChildren(node("p",report.matched.length + " matched · " + report.missing.length +
              " missing · " + report.different.length + " same name with a different checksum"),
              button("Download comparison", () => download("comparison.json", report)));
            for (const name of [...report.different, ...report.missing].slice(0,30)) output.append(node("p",name));
          } catch (err) { output.textContent = err.message; }
        };
        result.append(button("Download report", () => download("verification.json",rows)),
          node("h3","Compare with a reference catalogue"),
          node("p","Use a Logiqx XML DAT for the games you checked. Comparison stays in this browser."),
          field("Choose DAT", input), output);
      } finally { start.disabled = !cancel.hidden; }
    }
    await refresh();
  } catch (err) {
    status.textContent = err.message;
    const link = node("a","Open library settings");
    link.href = "/settings#library";
    body.append(link);
  }
}
