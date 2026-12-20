import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { portablePage } from "../portable.mjs";

test("Replay-CPC.html is freshly built and loads no external resources", async () => {
  const artifact = new URL("../Replay-CPC.html", import.meta.url);
  const saved = await readFile(artifact, "utf8");
  assert.equal(
    saved,
    await portablePage(),
    "Replay-CPC.html is stale; run node portable.mjs",
  );

  const references = Array.from(
    saved.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi),
    (match) => match[1],
  );
  const network = references.filter(
    (reference) =>
      /^(?:https?:)?\/\//i.test(reference) || /^\//.test(reference),
  );
  assert.deepEqual(network, [], "portable page requests network resources");
  assert.ok(
    !saved.includes("portable:settings-link:start"),
    "portable page must stay separate from served settings",
  );
  assert.ok(
    !saved.includes('id="kickstart-file"'),
    "portable page must not expose the served Kickstart library",
  );
});