import { scanFiles } from "./scan-files.mjs";
import { chmod, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { configuration, formatOf, summary } from "./library.mjs";

const system = process.argv[2] ?? "cpc";
try {
  const { root, index } = configuration(system);
  const source = await realpath(root);
  const target = join(await realpath(dirname(index)), basename(index));
  if (source !== root || !relative(source, target).startsWith("../"))
    throw Error("Use a real source directory and an index outside it");
  const data = await scanFiles(source, system, formatOf);
  const temp = target + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await chmod(temp, 0o644);
    await rename(temp, target);
  } finally {
    await unlink(temp).catch(() => {});
  }
  console.log(JSON.stringify(summary(data)));
} catch (error) {
  console.error("Scan failed. Previous index retained.", error.message);
  process.exitCode = 1;
}
