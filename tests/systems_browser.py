"""Boot a synthetic ROM for every EmulatorJS system and check the screen colour.

Usage: python3 tests/systems_browser.py [system-id ...]
Each ROM comes from tests/roms.py and fills the screen with one known colour.
"""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.parse import urlsplit
import os
import subprocess
import sys

from PIL import Image
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import roms

TOLERANCE = 40      # per channel, against the expected colour
COVERAGE = 0.9      # share of the central box that must match
BOX = (0.3, 0.3, 0.7, 0.7)
SECONDS = 40


def central(img):
    w, h = img.size
    x1, y1, x2, y2 = BOX
    return img.crop((int(x1 * w), int(y1 * h), int(x2 * w), int(y2 * h)))


def match(img, expected):
    colours = central(img).getcolors(1 << 24)
    good = sum(n for n, p in colours if all(abs(a - b) <= TOLERANCE for a, b in zip(p, expected)))
    return good / sum(n for n, _ in colours)


def dominant(img):
    colours = central(img).getcolors(1 << 24)
    return max(colours)[1]


def play(page, system, folder):
    # These machines share .prg with the default Commodore 64.
    page.select_option("#local-system", system if system in ("vic20", "plus4", "c128") else "")
    name, data = roms.rom(system)
    path = Path(folder) / name
    path.write_bytes(data)
    expected = roms.EXPECTED[system]
    start = monotonic()
    page.locator("#disk").set_input_files(str(path))
    page.locator("iframe").wait_for(timeout=15000)
    page.locator("#status[hidden],#error:not([hidden])").first.wait_for(
        state="attached", timeout=SECONDS * 1000)
    assert not page.locator("#error").is_visible(), page.inner_text("#error")
    seen = None
    while monotonic() - start < SECONDS:
        img = Image.open(BytesIO(page.locator("#screen").screenshot())).convert("RGB")
        seen = dominant(img)
        if match(img, expected) >= COVERAGE:
            return monotonic() - start, seen
        page.wait_for_timeout(250)
    raise AssertionError(f"{system}: expected {expected}, dominant colour {seen}")


def launch(page, path):
    page.locator("#disk").set_input_files(str(path))
    page.locator("iframe").wait_for(timeout=15000)
    page.locator("#status[hidden],#error:not([hidden])").first.wait_for(
        state="attached", timeout=SECONDS * 1000)
    assert not page.locator("#error").is_visible(), page.inner_text("#error")
    frame = next(f for f in page.frames if f.url.endswith("/emu"))
    frame.wait_for_function("window.emulator?.gameManager")
    return frame


def back(page):
    page.click("#exit", timeout=5000)
    page.locator("iframe").wait_for(state="detached", timeout=5000)


def saves(page, folder):
    """Battery saves are per game, survive Back and are found on relaunch."""
    page.select_option("#local-system", "")
    name, data = roms.rom("nes")
    first, second = Path(folder) / "save-a.nes", Path(folder) / "save-b.nes"
    first.write_bytes(data)
    second.write_bytes(data[:-1] + bytes([data[-1] ^ 0xFF]))
    marker = [83, 65, 86, 69, 1, 2, 3]
    frame = launch(page, first)
    path_a = frame.evaluate("""marker => new Promise(done => {
        const gm = emulator.gameManager, path = gm.getSaveFilePath();
        gm.FS.writeFile(path, new Uint8Array(marker));
        gm.FS.syncfs(false, () => done(path));
    })""", marker)
    back(page)
    frame = launch(page, second)
    path_b = frame.evaluate("emulator.gameManager.getSaveFilePath()")
    assert path_a != path_b, (path_a, path_b)
    back(page)
    frame = launch(page, first)
    saved = frame.evaluate("""() => {
        const gm = emulator.gameManager;
        try { return Array.from(gm.FS.readFile(gm.getSaveFilePath())); }
        catch { return null; }
    }""")
    assert saved == marker, saved
    back(page)
    print(f"PASS saves: {path_a} kept, other game uses {path_b}", flush=True)


def main(systems):
    env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
    env["PORT"] = "0"
    failures = []
    with TemporaryDirectory() as folder, sync_playwright() as pw, subprocess.Popen(
        ["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE
    ) as server:
        try:
            url = server.stdout.readline().split()[-1]
            origin = urlsplit(url).netloc
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            page = browser.new_page(viewport={"width": 980, "height": 760})
            errors, requests = [], []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("request", lambda r: requests.append(r.url))
            page.goto(url)
            for system in systems:
                try:
                    seconds, seen = play(page, system, folder)
                    print(f"PASS {system}: {seen} after {seconds:.1f}s", flush=True)
                except Exception as error:
                    print(f"FAIL {system}: {str(error).splitlines()[0]}", flush=True)
                    failures.append(system)
                try:
                    page.click("#exit", timeout=5000)
                    page.locator("iframe").wait_for(state="detached", timeout=5000)
                except Exception:
                    page.goto(url)
                page.wait_for_timeout(300)
            if "nes" in systems:
                try:
                    saves(page, folder)
                except Exception as error:
                    print(f"FAIL saves: {str(error).splitlines()[0]}", flush=True)
                    failures.append("saves")
            external = [r for r in requests
                        if urlsplit(r).scheme not in ("blob", "data", "about")
                        and urlsplit(r).netloc != origin]
            assert not external, external
            assert not errors, errors
            browser.close()
        finally:
            server.terminate()
    if failures:
        raise SystemExit("Failed: " + ", ".join(failures))
    print("All systems passed")


if __name__ == "__main__":
    wanted = sys.argv[1:] or list(roms.EXPECTED)
    if not sys.argv[1:] and not (root / "vendor/ejs/extra/dosbox_pure/core.js").exists():
        wanted = [s for s in wanted if s not in ("vic20", "plus4", "c128", "dos")]
        print("Optional pack absent, testing bundled cores only")
    unknown = [s for s in wanted if s not in roms.EXPECTED]
    if unknown:
        raise SystemExit("Unknown system: " + ", ".join(unknown))
    main(wanted)
