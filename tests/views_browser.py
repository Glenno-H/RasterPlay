"""Exercise Replay's library views with a local synthetic media catalogue."""
from pathlib import Path
from tempfile import TemporaryDirectory
from base64 import b64decode
import os
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root, disk


def test_scenes(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.install()
    page.emulate_media(reduced_motion="reduce")
    page.goto(url)
    canvas = page.locator("#feature canvas")
    label = page.locator("#scene-name")
    motion = page.locator("#scene-motion")
    pin = page.locator("#scene-pin")

    def pixels():
        return canvas.evaluate("c => c.toDataURL()")

    def stationary():
        before = pixels()
        page.wait_for_timeout(280)
        assert pixels() == before

    def moving():
        page.wait_for_function(
            "before => document.querySelector('#feature canvas').toDataURL() !== before",
            arg=pixels(), timeout=3000, polling=110)

    expect(label).to_have_text("Orbital Express")
    expect(motion).to_have_accessible_name("Play animation")
    stationary()
    page.emulate_media(reduced_motion="no-preference")
    page.locator("#search").fill("Game 017")
    expect(page.locator("#summary")).to_have_text("1 result")
    page.clock.fast_forward(31_000)
    expect(label).to_have_text("Cloud Castle")
    expect(page.locator("#search")).to_have_value("Game 017")
    pin.click()
    expect(pin).to_have_attribute("aria-pressed", "true")
    page.clock.fast_forward(32_000)
    expect(label).to_have_text("Cloud Castle")
    moving()
    page.click("#scene-prev")
    expect(label).to_have_text("Orbital Express")
    page.reload()
    expect(pin).to_have_attribute("aria-pressed", "true")
    expect(label).to_have_text("Orbital Express")
    pin.click()
    page.clock.fast_forward(16_000)
    page.click("#scene-next")
    page.clock.fast_forward(16_000)
    expect(label).to_have_text("Cloud Castle")
    page.click("#scene-prev")
    page.locator("#search").fill("Game 017")
    scenes = set()
    for _ in range(6):
        scenes.add(label.inner_text())
        moving()
        page.click("#scene-next")
    assert len(scenes) == 6
    expect(label).to_have_text("Orbital Express")
    expect(page.locator("#search")).to_have_value("Game 017")
    page.click("#scene-prev")
    expect(label).to_have_text("Sunset Lake")
    motion.click()
    stationary()
    page.clock.fast_forward(32_000)
    expect(label).to_have_text("Sunset Lake")
    page.reload()
    expect(label).to_have_text("Sunset Lake")
    expect(motion).to_have_accessible_name("Play animation")
    stationary()
    for width in (320, 375, 680, 1024):
        page.set_viewport_size({"width": width, "height": 720})
        page.click("#scene-next")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        expect(page.locator("#search")).to_be_in_viewport()
    motion.click()
    moving()
    page.click('[data-view="list"]')
    expect(canvas).to_be_hidden()
    stationary()
    previous = label.text_content()
    page.clock.fast_forward(35_000)
    page.click('[data-view="shelf"]')
    expect(canvas).to_be_visible()
    moving()
    expect(label).to_have_text(previous)
    page.emulate_media(reduced_motion="reduce")
    expect(motion).to_have_accessible_name("Play animation")
    stationary()
    assert not errors, errors
    print("All six scenes animate, pause, resize and preserve search and player preferences")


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
                test_scenes(browser.new_page(), url)
                test(browser.new_page(viewport={"width": 1100, "height": 800}), url)
            finally:
                browser.close()
        finally:
            server.terminate()
