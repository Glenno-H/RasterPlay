// Build the offline browser edition from the same assets as the local preview.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
function replaceOnce(source, key, value) {
  if (source.split(key).length !== 2)
    throw Error("Expected one match for " + key);
  return source.replace(key, () => value);
}
const jsURL = (code) =>
  "data:text/javascript;base64," + Buffer.from(code).toString("base64");

export async function portablePage() {
  const [
    index,
    style,
    main,
    disk,
    player,
    adapter,
    engine,
    license,
    logoDark,
    logoLight,
    favicon,
  ] = await Promise.all([
    ...[
      "app/index.html",
      "app/style.css",
      "app/main.mjs",
      "app/disk.mjs",
      "app/player.html",
      "app/player.mjs",
      "vendor/rvmplayer.cpc6128.0.1.1.min.js",
      "vendor/RVMPlayer-LICENSE.txt",
    ].map(read),
    ...[
      "app/brand/wordmark-on-dark.svg",
      "app/brand/wordmark-on-light.svg",
      "app/brand/favicon-on-dark.svg",
    ].map(read),
  ]);
  // Chrome's file origins can reject the blob URL of the audio worklet.
  // The pinned build already has the source in e. Use a data module in this
  // export only. Fail loudly if the upstream call site changes.
  // A file-origin srcdoc cannot access navigator.getGamepads in Chrome.
  // Leave keyboard controls available even where that API throws.
  const keyboardOnly = replaceOnce(engine, "this.joyInput();", "");
  const offlineEngine = replaceOnce(
    keyboardOnly,
    "this.audioContext.audioWorklet.addModule(URL.createObjectURL(A))",
    'this.audioContext.audioWorklet.addModule("data:text/javascript;charset=utf-8,"+encodeURIComponent(e))',
  );
  let child = replaceOnce(
    player,
    'src="/engine.js"',
    'src="' + jsURL(offlineEngine) + '"',
  );
  child = replaceOnce(
    child,
    'src="/player.mjs"',
    'src="' + jsURL(adapter) + '"',
  );
  let entry = replaceOnce(main, '"./disk.mjs"', JSON.stringify(jsURL(disk)));
  entry = replaceOnce(entry, '"./player-plus.mjs"', JSON.stringify(jsURL(
    "export function playerTools(){return {begin(){}, stop(){}, ready(){}, leave(){}}}"
  )));
  // The export only plays CPC disks. Keep the shared imports resolvable.
  entry = replaceOnce(entry, "const localSystems = true;", "const localSystems = false;");
  entry = replaceOnce(
    entry,
    '"./systems.mjs"',
    JSON.stringify(jsURL(await read("app/systems.mjs"))),
  );
  const zipURL = JSON.stringify(jsURL(await read("app/zip.mjs")));
  entry = replaceOnce(entry, '"./zip.mjs"', zipURL);
  entry = replaceOnce(entry, '"./arcade.mjs"', JSON.stringify(jsURL(await read("app/arcade.mjs"))));
  const kickstartURL = jsURL(
    replaceOnce(await read("app/kickstart.mjs"), '"./zip.mjs"', zipURL),
  );
  entry = replaceOnce(
    entry,
    '"./kickstart.mjs"',
    JSON.stringify(kickstartURL),
  );
  const preferences = replaceOnce(
    replaceOnce(
      replaceOnce(
        await read("app/preferences.mjs"),
        '"./kickstart.mjs"',
        JSON.stringify(kickstartURL),
      ),
      '"./amiga-needs.mjs"',
      JSON.stringify(jsURL(await read("app/amiga-needs.mjs"))),
    ),
    '"./systems.mjs"',
    JSON.stringify(jsURL(await read("app/systems.mjs"))),
  );
  entry = replaceOnce(
    entry,
    '"./preferences.mjs"',
    JSON.stringify(jsURL(preferences)),
  );
  entry = replaceOnce(
    entry,
    'frame.src = "/player";',
    "frame.srcdoc = " + JSON.stringify(child) + ";",
  );
  let page = replaceOnce(
    index,
    '<link href="/style.css" rel="stylesheet" />',
    "<style>" + style + "</style>",
  );
  page = replaceOnce(page, '<link href="/browse.css" rel="stylesheet" />', "");
  for (const file of ["collections", "manage"])
    page = replaceOnce(page, `<link href="/${file}.css" rel="stylesheet" />`, "");
  const svgURL = (svg) =>
    "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
  page = replaceOnce(
    page,
    'href="/brand/favicon-on-dark.svg"',
    'href="' + svgURL(favicon) + '"',
  );
  page = replaceOnce(
    page,
    'src="/brand/wordmark-on-dark.svg"',
    'src="' + svgURL(logoDark) + '"',
  );
  page = replaceOnce(
    page,
    'src="/brand/wordmark-on-light.svg"',
    'src="' + svgURL(logoLight) + '"',
  );
  const settingsBlock =
    /\s*<!-- portable:settings-link:start -->[\s\S]*?<!-- portable:settings-link:end -->\s*/;
  if (page.match(settingsBlock)?.length !== 1)
    throw Error("Expected one settings link block");
  page = page.replace(settingsBlock, "\n").replace(/<!-- served:start -->[\s\S]*?<!-- served:end -->/g, "");
  page = replaceOnce(page, "<h2>Play your own game</h2>", "<h2>Play your own disk</h2>");
  page = replaceOnce(
    page,
    "Choose a game file for any supported system. It stays in your browser.",
    "Choose a CPC .dsk file. It stays in your browser.",
  );
  page = replaceOnce(page, '<button id="open">Choose file</button', '<button id="open">Choose disk</button');
  page = replaceOnce(page, 'src="/main.mjs"', 'src="' + jsURL(entry) + '"');
  page = replaceOnce(
    page,
    '<script type="module" src="/library.mjs"></script>',
    "",
  );
  page = replaceOnce(page, 'href="/"', 'href=""');
  return (
    "<!-- RVMPlayer 0.1.1, offline worklet URL and keyboard-only input\n" +
    license +
    "-->\n" +
    page.replace(/[ \t]+$/gm, "")
  );
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await writeFile("Replay-CPC.html", await portablePage());
}
