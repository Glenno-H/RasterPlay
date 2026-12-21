export function node(tag, text = "", cls = "") {
  const el = document.createElement(tag);
  el.className = cls;
  if (text) el.textContent = text;
  return el;
}

export function button(text, action, cls) {
  const el = node("button", text, cls);
  el.type = "button";
  el.onclick = async event => {
    try { await action(event); }
    catch (err) {
      const alert = el.closest("dialog")?.querySelector(".club-status") || document.querySelector("#notice");
      if (alert) alert.textContent = err.message;
    }
  };
  return el;
}

export function panel(title, cls = "") {
  const dialog = node("dialog", "", "club " + cls);
  dialog.setAttribute("aria-label", title);
  const head = node("div", "", "club-head"), body = node("div", "", "club-body");
  const status = node("p", "", "club-status");
  status.setAttribute("role", "status");
  const close = button("Close", () => dialog.close());
  head.append(node("h2", title), close);
  dialog.append(head, status, body);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), {once:true});
  dialog.showModal();
  return {dialog, body, status};
}

export function field(title, child) {
  const label = node("label", title);
  label.append(child);
  return label;
}

export async function request(path, data, signal) {
  const response = await fetch(path, { signal, ...(data === undefined ? {} :
    {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(data)}) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || "Server unavailable. Please try again.");
  return result;
}

export function download(name, value) {
  const link = node("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value)], {type:"application/json"}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

// IPS offsets are absolute. Always work on a copy and reject partial records.
export function patchIPS(source, patch) {
  const fail = () => { throw Error("Invalid or oversized IPS patch."); };
  const max = 32 * 1024 ** 2;
  if (source.length > max || patch.length > 8 * 1024 ** 2 ||
      String.fromCharCode(...patch.subarray(0,5)) !== "PATCH") fail();
  let pos = 5, size = source.length, work = 0;
  const number = n => {
    if (pos + n > patch.length) fail();
    let value = 0;
    while (n--) value = value * 256 + patch[pos++];
    return value;
  };
  let target = source.slice();
  function extend(end) {
    if (end > max) fail();
    if (target.length < end) {
      const bigger = new Uint8Array(Math.min(max, Math.max(target.length * 2, end)));
      bigger.set(target);
      target = bigger;
    }
    size = Math.max(size, end);
  }
  for (;;) {
    const index = number(3);
    if (index === 0x454f46) break;
    const length = number(2);
    const count = length || number(2);
    if (!count || (work += count) > max * 2) fail();
    extend(index + count);
    if (length) {
      if (pos + count > patch.length) fail();
      target.set(patch.subarray(pos, pos + count), index);
      pos += count;
    } else target.fill(number(1), index, index + count);
  }
  if (pos + 3 === patch.length) {
    const end = number(3);
    extend(end);
    size = end;
  }
  if (pos !== patch.length || !size) fail();
  return target.slice(0, size);
}
