"""Combined search, platform filtering, version selection and profile-local lists."""
from pathlib import Path
import os
from tempfile import TemporaryDirectory
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root, disk
from roms import rom


def run(page, url):
    errors, reads = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda req: reads.append(req.url) if "/disk/" in req.url else None)
    page.goto(url)
    menu = page.locator("#system-menu")
    search = page.locator("#search")
    rows = page.locator("#results li")
    expect(menu).to_have_value("all")
    expect(search).to_have_attribute("placeholder", "Search all games…")
    expect(page.locator("#summary")).to_have_text("6 results")
    expect(page.locator("#count")).to_contain_text("6 games across 4 systems")
    assert len(set(rows.evaluate_all("els => els.map(e => e.dataset.library)"))) == 4
    search.fill("starforge")
    expect(rows).to_have_count(1)
    expect(rows.locator(".name")).to_contain_text("Side A")
    rows.locator("[data-versions]").click()
    sides = page.locator("#versions-dialog .version-row")
    expect(sides).to_have_count(4)
    expect(sides.locator(".play")).to_have_count(4)
    assert set(sides.locator(".version-name").all_text_contents()) == set(side_files)
    page.keyboard.press("Escape")
    page.click('[data-filter="all"]')
    expect(rows).to_have_count(4)
    page.click('[data-filter="disks"]')
    expect(rows).to_have_count(1)
    search.fill("starlgiht")
    expect(rows).to_have_count(3)
    expect(rows.locator(".platform-badge")).to_have_count(3)
    menu.select_option("cpc")
    expect(search).to_have_value("starlgiht")
    expect(rows).to_have_count(1)
    expect(rows.locator(".platform-badge")).to_have_text("CPC")
    origin = rows.locator("[data-versions]")
    origin.click()
    dialog = page.locator("#versions-dialog")
    choices = dialog.locator(".version-row")
    expect(choices).to_have_count(30)
    page.click(".versions-more")
    expect(choices).to_have_count(32)
    alternate = choices.last
    filename = alternate.locator(".version-name").inner_text()
    alternate.locator(".favourite").click()
    expect(alternate.locator(".favourite")).to_have_attribute("aria-pressed", "true")
    alternate.locator(".play").click()
    expect(dialog).to_be_hidden()
    expect(page.locator("#session")).to_be_visible()
    assert len(reads) == 1 and "/cpc/" in reads[-1]
    expect(page.locator("#title")).to_contain_text(filename[:-4])
    page.click("#exit")
    expect(origin).to_be_focused()
    menu.select_option("all")
    expect(rows).to_have_count(3)
    nes = page.locator('#results li[data-library="nes"]')
    nes.locator(".favourite").click()
    nes.locator(".play").click()
    expect(page.locator("#session")).to_be_visible()
    expect(page.locator('#status[hidden]')).to_be_attached(timeout=30000)
    assert len(reads) == 2 and "/nes/" in reads[-1]
    page.click("#exit")
    expect(search).to_have_value("starlgiht")
    page.reload()
    page.click('[data-filter="recent"]')
    expect(rows).to_have_count(2)
    expect(rows.first).to_have_attribute("data-library", "nes")
    expect(rows.last.locator(".name")).to_have_text(filename)
    page.click('[data-filter="favourites"]')
    expect(rows).to_have_count(2)
    expect(page.locator('#results li[data-library="cpc"] .name')).to_have_text(filename)
    menu.select_option("nes")
    expect(rows).to_have_count(1)
    nes.locator(".favourite").click()
    expect(rows).to_have_count(0)
    menu.select_option("all")
    expect(rows).to_have_count(1)
    expect(rows.first.locator(".name")).to_have_text(filename)
    page.click('[data-filter="all"]')
    expect(page.locator("#summary")).to_have_text("41 results")
    page.click('[data-filter="disks"]')
    search.fill("Starlight")
    expect(rows).to_have_count(3)
    for view in ("list", "spotlight", "shelf"):
        page.click(f'[data-view="{view}"]')
        expect(rows).to_have_count(3)
        for width in (320, 390, 768, 1280):
            page.set_viewport_size({"width": width, "height": 800})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (view, width)
        if view == "spotlight":
            nes.locator(".pick").click()
            expect(page.locator("#spot-kicker")).to_contain_text("Nintendo")
            expect(page.locator("#spotlight .favourite")).to_have_attribute("aria-pressed", "false")
        page.locator('#results li[data-library="cpc"] [data-versions]').click()
        expect(choices).to_have_count(30)
        page.keyboard.press("Escape")
        expect(dialog).to_be_hidden()
    assert not errors, errors
    print("Combined library, typo, filters, 32 versions, multi-system launch, favourites and history passed")


with TemporaryDirectory() as folder, sync_playwright() as pw:
    env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
    env["PORT"] = "0"
    side_files = ["Starforge (F) (Face A) (1987) [Original] [UTILITAIRE] (GAPS).dsk",
                  "Starforge (F) (Face B) (1987) [Original] [UTILITAIRE] (GAPS).dsk",
                  "Starforge (French) (Side A).dsk", "Starforge (French) (Side B).dsk"]
    files = {
        "cpc": {**{f"Starlight (Rev {i}).dsk": disk for i in range(32)}, "Tape.cdt": b"", **dict.fromkeys(side_files, disk)},
        "nes": {"Starlight.nes": rom("nes")[1], "Next.nes": rom("nes")[1]},
        "amiga": {"Starlight.adf": b""},
        "n64": {"Galaxy.z64": b""},
    }
    for system, games in files.items():
        source = Path(folder) / system
        source.mkdir()
        for name, data in games.items():
            (source / name).write_bytes(data)
        env["REPLAY_" + system.upper() + "_DIR"] = str(source)
        env["REPLAY_" + system.upper() + "_INDEX"] = str(source.with_suffix(".json"))
        subprocess.run(["node", "scan.mjs", system], cwd=root, env=env, check=True)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, stdout=subprocess.PIPE, text=True) as server:
        try:
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            run(browser.new_page(), server.stdout.readline().split()[-1])
        finally:
            server.terminate()
