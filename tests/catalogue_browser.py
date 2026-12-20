"""Check the full catalogue with real indexes and a local-only browser."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from browser import disk, root


@contextmanager
def host(folder, files):
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    env["PORT"] = "0"
    for system, names in files.items():
        source = Path(folder) / system
        source.mkdir()
        for name in names:
            (source / name).write_bytes(disk if system == "cpc" else b"")
        prefix = f"REPLAY_{system.upper()}"
        env[prefix + "_DIR"] = str(source)
        env[prefix + "_INDEX"] = str(source.with_suffix(".json"))
        subprocess.run(["node", "scan.mjs", system], cwd=root, env=env, check=True)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE) as server:
        try:
            yield server.stdout.readline().split()[-1]
        finally:
            server.terminate()


def catalogue(page, url, registry, connected):
    errors = []
    page.set_default_timeout(7000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Exercise both installed and missing states regardless of this checkout's optional pack.
    page.route("**/api/cores", lambda route: route.fulfill(json=["snes9x", "mupen64plus_next", "prboom"]))
    page.goto(url)
    trigger = page.get_by_role("button", name="All systems", exact=True)
    trigger.click()
    dialog = page.get_by_role("dialog", name="All systems")
    search = dialog.get_by_role("searchbox", name="Search systems")
    filter_menu = dialog.get_by_label("Filter systems")
    cards = dialog.locator(".system-card")
    visible = cards.filter(visible=True)
    expect(search).to_be_focused()
    assert set(cards.evaluate_all("cards => cards.map(card => card.dataset.system)")) == set(registry)
    expect(cards.locator(".system-art svg")).to_have_count(len(registry))
    expect(visible).to_have_count(len(registry))

    if connected:
        expect(cards.locator(".system-library").get_by_text("indexed", exact=False)).to_have_count(5)
        expect(dialog.locator('[data-system="amiga"] .system-library')).to_have_text("1 game indexed")
        expect(dialog.locator('[data-system="cpc"] .system-library')).to_have_text("2 disks indexed")
    filter_menu.select_option("connected")
    expect(visible).to_have_count(5 if connected else 0)
    if not connected:
        expect(dialog.get_by_role("status")).to_have_text("No libraries are connected.")
    filter_menu.select_option("installed")
    expect(visible).to_have_count(5)
    filter_menu.select_option("all")
    search.fill("playstation")
    expect(visible).to_have_count(2)
    psx = dialog.locator('[data-system="psx"]')
    expect(psx.locator(".system-core")).to_have_text("pcsx_rearmed · Core pack required")
    expect(psx.get_by_role("button", name="Choose Sony PlayStation file")).to_be_disabled()
    setup = psx.get_by_role("button", name="Sony PlayStation library setup")
    setup.click()
    expect(dialog.get_by_role("heading", name="Sony PlayStation library setup")).to_be_focused()
    expect(dialog.locator("pre")).to_contain_text("export REPLAY_PSX_DIR=")
    expect(dialog.locator("pre")).to_contain_text("export REPLAY_PSX_INDEX=")
    expect(dialog.locator("pre")).to_contain_text("node scan.mjs psx")
    dialog.get_by_role("button", name="Back to systems", exact=False).click()
    expect(setup).to_be_focused()
    expect(search).to_have_value("playstation")
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    expect(trigger).to_be_focused()

    if connected:
        switcher = page.get_by_label("Filter games by system")
        expect(switcher.locator("option")).to_have_count(6)
        expect(switcher).to_have_value("all")
        switcher.select_option("n64")
        expect(page.locator("#count")).to_contain_text("1 game")
        trigger.click()
        search.fill("Super Nintendo")
        dialog.get_by_role("button", name="Browse Super Nintendo library").click()
        expect(dialog).to_be_hidden()
        expect(switcher).to_have_value("snes")
        expect(page.locator("#results")).to_contain_text("Test SNES")
        expect(page.locator("#search")).to_be_focused()
        for name in ("List", "Spotlight", "Shelf"):
            page.get_by_role("button", name=name, exact=True).click()
            expect(trigger).to_be_visible()
    else:
        expect(page.locator("#library")).to_be_hidden()
        expect(page.locator("#open")).to_be_visible()

    trigger.click()
    search.fill("amiga")
    with page.expect_file_chooser() as picker:
        dialog.get_by_role("button", name="Choose Commodore Amiga file").click()
    assert picker.value.element.get_attribute("id") == "disk"
    expect(page.locator("#local-system")).to_have_value("amiga")
    assert ".adf" in page.locator("#disk").get_attribute("accept").split(",")
    trigger.click()
    search.fill("cpc")
    with page.expect_file_chooser() as picker:
        dialog.get_by_role("button", name="Choose Amstrad CPC file", exact=True).click()
    expect(page.locator("#local-system")).to_have_value("cpc")
    picker.value.set_files({"name": "Demo.dsk", "mimeType": "application/octet-stream", "buffer": disk})
    expect(page.locator("#session")).to_be_visible()
    expect(trigger).to_be_visible()
    trigger.click()
    expect(dialog).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    page.click("#exit")

    for width in (320, 390, 768, 1100, 1280, 1440):
        page.set_viewport_size({"width": width, "height": 680})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        trigger.click()
        search.fill("")
        assert search.bounding_box()["width"] >= 240, width
        rect = dialog.bounding_box()
        assert rect["x"] >= 0 and rect["x"] + rect["width"] <= width, width
        assert dialog.locator(".catalogue-grid").evaluate("grid => grid.scrollWidth <= grid.clientWidth"), width
        assert dialog.locator(".catalogue-contents").evaluate("pane => pane.scrollHeight > pane.clientHeight"), width
        if width in (390, 1440) and connected and os.environ.get("RASTERPLAY_CATALOGUE_SCREENSHOTS"):
            page.screenshot(path=f"/tmp/raster-expand/catalogue-{width}.png")
        dialog.get_by_role("button", name="Close systems catalogue").click()

    assert not errors, errors


if __name__ == "__main__":
    output = subprocess.check_output(
        ["node", "--input-type=module", "-e",
         "import { emulatorSystems } from './app/systems.mjs'; console.log(JSON.stringify([...emulatorSystems.keys(), 'cpc', 'amiga']));"],
        cwd=root,
    )
    registry = json.loads(output)
    files = {
        "cpc": ("First CPC.dsk", "Second CPC.dsk"),
        "amiga": ("Amiga Demo (Disk 1 of 2).adf", "Amiga Demo (Disk 2 of 2).adf"),
        "snes": ("Test SNES.sfc",),
        "n64": ("Test N64.z64",),
        "doom": ("Test Doom.wad",),
    }
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        for fixtures in (files, {}):
            page = browser.new_page()
            with host(folder, fixtures) as url:
                catalogue(page, url, registry, bool(fixtures))
            page.close()
    print("Catalogue registry, counts, core status, navigation, picker and responsive layouts passed")
