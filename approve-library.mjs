import { approve } from "./library-access.mjs";
import { resolve } from "node:path";

try {
  await approve(resolve(process.env.REPLAY_LIBRARY_STATE || ".rasterplay"), process.argv[2] ?? "");
  console.log("Browser approved. Keep the pairing window open until it connects.");
} catch {
  console.error("No matching pending request. Check the browser code and REPLAY_LIBRARY_STATE.");
  process.exitCode = 1;
}
