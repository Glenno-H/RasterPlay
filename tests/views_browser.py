"""Exercise Replay's library views with a local synthetic media catalogue."""
from pathlib import Path
from tempfile import TemporaryDirectory
from base64 import b64decode
import os
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root, disk


def test(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    expect(page.locator('[data-view="shelf"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(page.locator("body")).to_have_attribute("data-mode", "shelf")
    expect(page.locator("#summary")).to_have_text("120 results")

    for view in ("shelf", "list", "spotlight"):
        page.click(f'[data-view="{view}"]')
        expect(page.locator("body")).to_have_attribute("data-mode", view)
        expect(page.locator("#summary")).to_have_text("120 results")
        expect(page.locator("#results li").first).to_have_attribute("aria-posinset", "1")
        expect(page.locator("#results li").first.locator("img.artwork")).to_have_js_property("naturalWidth", 1)
        expect(page.locator("#results li").nth(1).locator("canvas.artwork")).to_be_visible()
        if view == "spotlight":
            expect(page.locator("#spot-cover img")).to_have_js_property("naturalWidth", 1)
            page.click("#spot-next")
            expect(page.locator("#spot-title")).to_have_text("Game 001")
            page.keyboard.press("ArrowLeft")
            expect(page.locator("#spot-title")).to_have_text("Game 000")
        page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
        expect(page.locator("#results li").last).to_have_attribute("aria-posinset", "120")
        expect(page.locator("#results li").last).to_be_in_viewport()
        assert page.locator("#results li").count() <= 96
        page.evaluate("window.scrollTo(0, 0)")
        expect(page.locator("#results li").first).to_have_attribute("aria-posinset", "1")

    # Search survives a view change and can be used in Spotlight.
    search = page.locator("#search")
    search.fill("Game 017.dsk")
    expect(page.locator("#summary")).to_have_text("1 result")
    page.click('[data-view="list"]')
    expect(page.locator("#summary")).to_have_text("1 result")
    expect(page.locator("#results li .name")).to_have_text("Game 017.dsk")
    page.click('[data-view="spotlight"]')
    expect(page.locator("#spot-title")).to_contain_text("Game 017")
    search.fill("")
    expect(page.locator("#summary")).to_have_text("120 results")

    # Favourites persist across a reload and filter to the saved item.
    page.click('[data-view="list"]')
    favourite_row = page.locator("#results li").filter(has=page.locator(".name", has_text="Game 000.dsk"))
    expect(favourite_row).to_have_count(1)
    favourite_row.locator(".favourite").click()
    expect(favourite_row.locator(".favourite")).to_have_attribute("aria-pressed", "true")
    page.reload()
    expect(page.locator('[data-view="list"]')).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#results li").filter(has=page.locator(".name", has_text="Game 000.dsk")).locator(".favourite")).to_have_attribute("aria-pressed", "true")
    page.click('[data-filter="favourites"]')
    expect(page.locator("#results li")).to_have_count(1)
    expect(page.locator("#results li .name")).to_have_text("Game 000.dsk")

    # Launching a local CPC disk records it in Recent.
    page.click('[data-filter="disks"]')
    expect(page.locator("#summary")).to_have_text("120 results")
    recent_row = page.locator("#results li").filter(has=page.locator(".name", has_text="Game 119.dsk"))
    page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
    expect(recent_row).to_have_count(1)
    recent_row.locator(".play").click()
    page.locator("#session:not([hidden])").wait_for(timeout=15000)
    page.click("#exit")
    page.click('[data-filter="recent"]')
    expect(page.locator("#results li")).to_have_count(1)
    expect(page.locator("#results li .name")).to_have_text("Game 119.dsk")
    assert not errors, errors


with TemporaryDirectory() as folder, sync_playwright() as pw:
    source = Path(folder) / "cpc"
    source.mkdir()
    for number in range(120):
        (source / f"Game {number:03}.dsk").write_bytes(disk)
    for number in range(45):
        (source / f"Tape {number:03}.cdt").write_bytes(b"synthetic tape")
    env = dict(os.environ, PORT="0", REPLAY_CPC_DIR=str(source), REPLAY_CPC_INDEX=str(Path(folder) / "cpc.json"))
    subprocess.run(["node", "scan.mjs"], cwd=root, env=env, check=True, capture_output=True, text=True)
    shots = Path(folder) / "shots"
    shots.mkdir()
    (shots / "Game_000.png").write_bytes(b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))
    env["REPLAY_CPC_ART"] = str(Path(folder) / "cache")
    subprocess.run(["node", "import-art.mjs", env["REPLAY_CPC_INDEX"], env["REPLAY_CPC_ART"], str(shots)], cwd=root, env=env, check=True)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE) as server:
        try:
            url = server.stdout.readline().split()[-1]
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            try:
                test(browser.new_page(viewport={"width": 1100, "height": 800}), url)
            finally:
                browser.close()
        finally:
            server.terminate()
