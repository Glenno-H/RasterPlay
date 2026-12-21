"""Capture the README images with Chrome and Playwright using a fictional library.

Run from the checkout with a Python environment containing Playwright and a
locally installed Chrome: python tools/screenshots.py
"""
import json
import os
import secrets
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "docs" / "screenshots"
GAMES = {
    "amiga": ("adf", ("Aster Foundry", "Hollow Weather", "Moonlit Loom")),
    "megadrive": ("md", ("Amber Aqueduct", "Glass Meridian", "Marble Relay")),
    "cpc": ("dsk", ("Blue Semaphore", "Foxglove Circuit", "Starling Causeway")),
    "snes": ("sfc", (
        "Copper Current", "Lumen Orchard (World)", "Lumen Orchard (Europe)",
        "Lumen Orchard (Japan)", "Lumen Orchard (USA) (Rev 1)",
    )),
    "n64": ("z64", ("Delta Kites", "Glacier Courier", "Orchid Viaduct")),
    "gba": ("gba", ("Drift Observatory", "Lumen Orchard 2", "Saffron Buoys")),
    "nes": ("nes", ("Ember Semaphore", "Lumen Orchard Junior", "Thimble Transit")),
    "gb": ("gb", ("Fernway Signal", "Pocket Monsoon", "Tidal Post")),
    "c64": ("d64", ("Copper Kiteworks", "Floodplain Letters", "Moth Dispatch")),
    "psx": ("chd", ("Basalt Beacon", "Lumen Orchard", "Mistral Engine")),
}


def demo_environment(folder):
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    env["PORT"] = "0"
    for system, (extension, titles) in GAMES.items():
        source = folder / system
        source.mkdir()
        index = source.with_suffix(".json")
        # The library UI uses synthetic indexes alone. There are no game files.
        index.write_text(json.dumps({
            "root": str(source),
            "system": system,
            "paths": [f"{title}.{extension}" for title in titles],
        }))
        prefix = f"REPLAY_{system.upper()}"
        env[prefix + "_DIR"] = str(source)
        env[prefix + "_INDEX"] = str(index)
    games = folder / "games"
    for name in ("Game Gear", "Sega Saturn", "Atari 2600"):
        (games / name).mkdir(parents=True)
    env.update(REPLAY_LIBRARY_ROOT=str(games), REPLAY_LIBRARY_STATE=str(folder / "state"),
               REPLAY_LIBRARY_TOKEN=secrets.token_urlsafe(), REPLAY_ART_DIR=str(folder / "art"))
    return env


def capture(browser, url, key):
    page = browser.new_page(viewport={"width": 1360, "height": 1260})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(url) else route.abort())
    page.goto(url)
    expect(page.locator("#count")).to_contain_text("10 systems")
    expect(page.locator("#results canvas.artwork").first).to_be_visible()
    expect(page.locator("#results canvas.artwork").nth(9)).to_be_in_viewport()
    page.mouse.move(0, 0)
    page.screenshot(
        path=OUTPUT / "shelf.png", animations="disabled",
        clip={"x": 110, "y": 0, "width": 1140, "height": 1260},
    )

    page.get_by_role("button", name="Arcade", exact=True).click()
    page.locator(".cabinet.lit").wait_for()
    for _ in range(3):
        page.keyboard.press("ArrowRight")
    page.locator('.cabinet.lit[data-slot="3"]').wait_for()
    page.mouse.move(0, 0)
    page.locator(".arcade-floor").screenshot(path=OUTPUT / "arcade.png", animations="disabled")
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Collections for Amber Aqueduct.md").click()
    editor = page.locator("#collections-dialog")
    editor.get_by_label("Collection name").fill("Weekend favourites")
    editor.get_by_role("button", name="Create and add").click()
    editor.get_by_role("checkbox", name="Weekend favourites").wait_for()
    page.mouse.move(0, 0)
    editor.screenshot(path=OUTPUT / "collections.png", animations="disabled")
    page.keyboard.press("Escape")

    page.set_viewport_size({"width": 1360, "height": 940})
    page.get_by_role("button", name="All systems", exact=True).click()
    catalogue = page.get_by_role("dialog", name="All systems")
    expect(catalogue.locator(".system-card").first).to_be_visible()
    expect(catalogue.locator('[data-system="amiga"] .system-library')).to_have_text("3 games indexed")
    page.mouse.move(0, 0)
    page.screenshot(
        path=OUTPUT / "systems.png", animations="disabled",
        clip={"x": 88, "y": 28, "width": 1184, "height": 884},
    )
    catalogue.get_by_role("button", name="Close systems catalogue").click()

    page.get_by_role("button", name="List", exact=True).click()
    page.locator("#search").fill("lumen orchard")
    expect(page.locator("#summary")).to_have_text("4 results")
    versions_button = page.get_by_role("button", name="4 versions of Lumen Orchard", exact=True)
    expect(versions_button).to_be_visible()
    versions_button.click()
    versions = page.get_by_role("dialog", name="Lumen Orchard")
    expect(versions.locator(".version-row")).to_have_count(4)
    expect(versions.locator(".version-name").last).to_contain_text("Lumen Orchard")
    page.mouse.move(0, 0)
    page.screenshot(
        path=OUTPUT / "versions.png", animations="disabled",
        clip={"x": 321, "y": 222, "width": 718, "height": 496},
    )
    page.set_viewport_size({"width": 390, "height": 820})
    assert versions.bounding_box()["width"] <= 390
    expect(versions.locator(".version-row").last).to_be_in_viewport()
    versions.get_by_role("button", name="Close versions").click()
    page.get_by_role("button", name="Shelf", exact=True).click()
    expect(page.locator("#results canvas.artwork").first).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_role("button", name="All systems", exact=True).click()
    assert catalogue.bounding_box()["width"] <= 390
    expect(catalogue.get_by_role("searchbox", name="Search systems")).to_be_visible()
    page.set_viewport_size({"width": 1152, "height": 900})
    page.goto(url + "settings#library")
    page.get_by_role("button", name="Manage libraries").click()
    dialog = page.locator(".rp-manage")
    dialog.get_by_label("Admin key").fill(key)
    dialog.get_by_role("button", name="Sign in").click()
    dialog.get_by_role("button", name="Add folders").click()
    for name in ("Game Gear", "Sega Saturn", "Atari 2600"):
        dialog.get_by_role("checkbox", name="Select " + name).check()
    dialog.get_by_role("button", name="Review selection (3)").click()
    dialog.get_by_role("checkbox", name="Scan these folders daily").check()
    page.mouse.move(0, 0)
    dialog.screenshot(path=OUTPUT / "libraries.png", animations="disabled")
    assert not errors, errors


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as folder, sync_playwright() as playwright:
        env = demo_environment(Path(folder))
        with subprocess.Popen(
            ["node", "serve.mjs"], cwd=ROOT, env=env, text=True, stdout=subprocess.PIPE,
        ) as server:
            try:
                url = server.stdout.readline().split()[-1]
                browser = playwright.chromium.launch(channel="chrome")
                try:
                    capture(browser, url, env["REPLAY_LIBRARY_TOKEN"])
                finally:
                    browser.close()
            finally:
                server.terminate()


if __name__ == "__main__":
    main()
