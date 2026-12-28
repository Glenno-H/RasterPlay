"""Choosing which version starts by default, shared between two browsers."""
from pathlib import Path
import os
from tempfile import TemporaryDirectory
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root
from roms import rom

names = [f"Star Quest (Japan) (Rev {i}).nes" for i in range(31)] + ["Star Quest (USA).nes"]
target = "Star Quest (Japan) (Rev 7).nes"


def shelf(browser, url):
    page = browser.new_context(viewport={"width": 1280, "height": 900}).new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)))
    page.goto(url)
    expect(page.locator("#results li")).to_have_count(3)
    return page


def run(browser, url):
    first = shelf(browser, url)
    card = first.locator('#results li:has([data-versions])')
    dialog = first.locator("#versions-dialog")
    name = card.locator(".name")
    usual = "Star Quest (USA).nes"
    expect(name).to_have_text(usual)
    card.locator("[data-versions]").click()
    pressed = dialog.locator('.version-default[aria-pressed="true"]')
    expect(dialog.locator(".version-default")).to_have_count(30)
    expect(pressed).to_have_count(0)
    row = dialog.locator(".version-row").filter(has_text=target)
    row.locator(".version-default").click()
    expect(row.locator(".version-default")).to_have_text("✓ Starts by default")
    expect(pressed).to_have_count(1)
    expect(dialog.locator(".versions-status")).to_contain_text("every device")
    expect(name).to_have_text(target)
    # The rest of the list still loads once each after the order changes.
    first.click(".versions-more")
    listed = dialog.locator(".version-name")
    expect(listed).to_have_count(32)
    assert sorted(listed.all_text_contents()) == sorted(names)
    for width in (320, 390, 768, 1280):
        first.set_viewport_size({"width": width, "height": 800})
        assert dialog.evaluate("e => e.querySelector('.versions-content').scrollWidth <= e.clientWidth"), width
    if os.environ.get("SHOT"):
        row.scroll_into_view_if_needed()
        first.screenshot(path=os.environ["SHOT"])
    first.keyboard.press("Escape")
    expect(card.locator("[data-versions]")).to_be_focused()

    # Another device sees it in the shelf, a search, the list and Spotlight.
    second = shelf(browser, url)
    other = second.locator('#results li:has([data-versions])')
    expect(other.locator(".name")).to_have_text(target)
    second.fill("#search", "star quest")
    expect(second.locator("#results li")).to_have_count(1)
    expect(other.locator(".name")).to_have_text(target)
    second.click('[data-view="list"]')
    expect(other.locator(".name")).to_have_text(target)
    # Changing the default redraws the card without losing the shared error panel.
    second.route("**/disk/*", lambda route: route.fulfill(status=503))
    for _ in range(2):
        other.locator(".play").click()
        expect(second.locator("#error")).to_be_visible()
        other.locator("[data-versions]").click()
        toggle = second.locator("#versions-dialog .version-row").filter(has_text=target).locator(".version-default")
        before = toggle.get_attribute("aria-pressed")
        toggle.click()
        expect(toggle).to_have_attribute("aria-pressed", "false" if before == "true" else "true")
        expect(other.locator(".name")).to_have_text(usual if before == "true" else target)
        second.keyboard.press("Escape")
        expect(second.locator("#error")).to_have_count(1)
        expect(second.locator("#details")).to_have_count(1)
        expect(second.locator("#error")).to_be_hidden()
    second.unroute("**/disk/*")
    second.click('[data-view="spotlight"]')
    expect(second.locator("#spotlight")).to_have_attribute("title", target)

    # Clearing it from Spotlight brings back the usual version and the focus.
    button = second.locator("#spotlight [data-versions]")
    button.click()
    chosen = second.locator('#versions-dialog .version-row').first
    expect(chosen.locator(".version-name")).to_have_text(target)
    chosen.locator(".version-default").click()
    expect(chosen.locator(".version-default")).to_have_text("Start this version by default")
    expect(second.locator("#spotlight")).to_have_attribute("title", usual)
    # A failed save says so and changes nothing.
    second.route("**/api/versions/default", lambda route: route.fulfill(
        status=500, content_type="application/json", body='{"error":"The server could not save this choice."}'))
    chosen.locator(".version-default").click()
    expect(second.locator(".versions-status")).to_have_text("The server could not save this choice.")
    expect(chosen.locator(".version-default")).to_have_attribute("aria-pressed", "false")
    second.keyboard.press("Escape")
    expect(button).to_be_focused()

    # Play really does start the chosen file.
    second.unroute("**/api/versions/default")
    button.click()
    second.locator("#versions-dialog .version-row").filter(has_text=target).locator(".version-default").click()
    expect(second.locator("#spotlight")).to_have_attribute("title", target)
    second.keyboard.press("Escape")
    second.locator("#spotlight .play").click()
    expect(second.locator("#session")).to_be_visible()
    expect(second.locator("#title")).to_contain_text("Rev 7")
    assert not first.errors + second.errors, first.errors + second.errors


def without_store(browser, url):
    page = shelf(browser, url)
    page.locator("#results [data-versions]").click()
    expect(page.locator("#versions-dialog .version-row")).to_have_count(30)
    expect(page.locator(".version-default")).to_have_count(0)


with TemporaryDirectory() as folder, sync_playwright() as pw:
    env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
    source = Path(folder) / "nes"
    source.mkdir()
    for game in [*names, "Next.nes", "Alpha.nes"]:
        (source / game).write_bytes(rom("nes")[1])
    env.update(PORT="0", REPLAY_NES_DIR=str(source), REPLAY_NES_INDEX=str(source.with_suffix(".json")))
    subprocess.run(["node", "scan.mjs", "nes"], cwd=root, env=env, check=True)
    games = Path(folder) / "games"
    games.mkdir()
    shared = {**env, "REPLAY_LIBRARY_ROOT": str(games), "REPLAY_LIBRARY_STATE": str(Path(folder) / "state")}
    browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
    for settings, check in ((shared, run), (env, without_store)):
        with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=settings, stdout=subprocess.PIPE, text=True) as server:
            try:
                check(browser, server.stdout.readline().split()[-1])
            finally:
                server.terminate()
    browser.close()
print("Default version shared, shown in every view, cleared, refused and played")
