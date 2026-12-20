"""Exercise library collections and facets through the local server in Chrome."""
from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from browser import disk, root


@contextmanager
def host(folder):
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    env["PORT"] = "0"
    fixtures = {
        "cpc": ("Arcade/Star Drive (1994) (Europe).dsk",
                "Arcade/Shooter/Star Drive (1994) (Japan).dsk",
                "Quiet Hills (1992) (Europe).dsk"),
        "snes": ("Arcade/Shooter/Field Test (1994) (Japan).sfc",),
    }
    for system, paths in fixtures.items():
        source = Path(folder) / system
        for name in paths:
            path = source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(disk if system == "cpc" else b"")
        prefix = f"REPLAY_{system.upper()}"
        env[prefix + "_DIR"] = str(source)
        env[prefix + "_INDEX"] = str(source.with_suffix(".json"))
        subprocess.run(["node", "scan.mjs", system], cwd=root, env=env, check=True)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env,
                          text=True, stdout=subprocess.PIPE) as server:
        try:
            yield server.stdout.readline().split()[-1]
        finally:
            server.terminate()


def verify(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)
    page.goto(url)
    summary = page.locator("#summary")
    results = page.locator("#results")
    picker = page.get_by_label("Collection", exact=True)
    manage = page.get_by_role("button", name="Manage collections", exact=True)
    editor = page.locator("#collections-dialog")
    name = editor.get_by_label("Collection name")
    expect(summary).to_have_text("3 results")
    expect(picker).to_have_value("")
    manage.click()
    name.fill("Weekend")
    editor.get_by_role("button", name="Create collection").click()
    name.fill("Archive")
    editor.get_by_role("button", name="Create collection").click()
    page.keyboard.press("Escape")
    expect(manage).to_be_focused()
    picker.select_option(label="Archive")
    expect(summary).to_have_text("0 results")
    picker.select_option("")
    expect(summary).to_have_text("3 results")

    versions = page.get_by_role("button", name="2 versions of Star Drive")
    versions.click()
    releases = page.locator("#versions-dialog")
    japanese = releases.get_by_role("button", name="Collections for Star Drive (1994) (Japan).dsk")
    japanese.click()
    member = editor.get_by_role("checkbox", name="Weekend")
    member.check()
    assert member.bounding_box()["width"] <= 24
    assert editor.evaluate("el => el.scrollWidth <= el.clientWidth")
    editor.get_by_role("checkbox", name="Archive").check()
    editor.get_by_role("button", name="Save memberships").click()
    expect(releases).to_be_visible()
    expect(japanese).to_be_focused()
    page.keyboard.press("Escape")
    expect(versions).to_be_focused()
    results.get_by_role("button", name="Collections for Field Test (1994) (Japan).sfc").click()
    editor.get_by_role("checkbox", name="Weekend").check()
    editor.get_by_role("button", name="Save memberships").click()
    picker.select_option(label="Weekend")
    expect(summary).to_have_text("2 results")
    expect(results).to_contain_text("Field Test")
    expect(results.get_by_role("button", name="Collections for Star Drive (1994) (Japan).dsk")).to_be_visible()
    page.locator("#system button[data-system=cpc]").click()
    expect(summary).to_have_text("1 result")
    page.locator("#system button[data-system=all]").click()
    expect(summary).to_have_text("2 results")

    for mode in ("List", "Spotlight", "Shelf"):
        page.get_by_role("button", name=mode, exact=True).click()
        expect(summary).to_have_text("2 results")
        expect(page.locator("body")).to_have_attribute("data-mode", mode.lower())
    page.get_by_role("searchbox").fill("Field")
    expect(summary).to_have_text("1 result")
    page.get_by_role("searchbox").fill("")
    expect(summary).to_have_text("2 results")

    manage.click()
    editor.get_by_role("button", name="Rename Weekend").click()
    name.fill("Weekend picks")
    editor.get_by_role("button", name="Save name").click()
    page.keyboard.press("Escape")
    expect(picker.locator("option:checked")).to_have_text("Weekend picks")
    picker.select_option("")
    page.locator(".library-facets summary").click()
    folder = page.get_by_label("Folder", exact=True)
    region = page.get_by_label("Region", exact=True)
    genre = page.get_by_label("Genre", exact=True)
    year = page.get_by_label("Year", exact=True)
    folder.select_option("Arcade")
    expect(summary).to_have_text("2 results")
    region.select_option(label="Japan")
    expect(summary).to_have_text("2 results")
    genre.select_option(label="Shooter")
    expect(summary).to_have_text("2 results")
    expect(results.get_by_role("button", name="Collections for Star Drive (1994) (Japan).dsk")).to_be_visible()
    year.select_option("1992")
    expect(summary).to_have_text("0 results")
    page.get_by_role("button", name="Clear filters").click()
    folder.select_option(label="Library root")
    expect(summary).to_have_text("1 result")
    expect(results).to_contain_text("Quiet Hills")
    page.get_by_role("button", name="Clear filters").click()

    # Personal views still search and combine with the optional filters.
    row = results.locator("li").filter(has_text="Quiet Hills")
    row.locator(".favourite").click()
    page.get_by_role("button", name="Favourites", exact=True).click()
    expect(summary).to_have_text("1 result")
    page.get_by_role("searchbox").fill("unmatched")
    expect(summary).to_have_text("0 results")
    page.get_by_role("searchbox").fill("")
    expect(summary).to_have_text("1 result")
    folder.select_option("Arcade")
    expect(summary).to_have_text("0 results")
    page.get_by_role("button", name="Clear filters").click()
    expect(summary).to_have_text("1 result")
    page.get_by_role("button", name="All games", exact=True).last.click()

    # Reload preserves sets but opens the full library. A different player starts fresh.
    page.reload()
    expect(summary).to_have_text("3 results")
    expect(picker).to_have_value("")
    picker.select_option(label="Weekend picks")
    results.get_by_role("button", name="Collections for Field Test (1994) (Japan).sfc").click()
    editor.get_by_role("checkbox", name="Weekend picks").uncheck()
    editor.get_by_role("button", name="Save memberships").click()
    expect(summary).to_have_text("1 result")
    manage.click()
    editor.get_by_role("button", name="Delete Weekend picks").click()
    editor.get_by_role("button", name="Confirm delete Weekend picks").click()
    page.keyboard.press("Escape")
    expect(picker).to_have_value("")
    expect(picker.locator("option")).to_have_count(2)
    expect(summary).to_have_text("3 results")
    page.evaluate("""() => localStorage.setItem('rasterplay.players.v1', JSON.stringify({
      list: [{id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Player 2'}],
      active: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    }))""")
    page.reload()
    expect(picker.locator("option")).to_have_count(1)

    for width in (320, 390, 1440):
        page.set_viewport_size({"width": width, "height": 800})
        for mode in ("List", "Spotlight", "Shelf"):
            page.get_by_role("button", name=mode, exact=True).click()
            expect(summary).to_have_text("3 results")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, mode)
            if mode == "Spotlight":
                page.locator("#spotlight .add-to-collection").click()
            else:
                results.locator(".add-to-collection").first.click()
            expect(editor).to_be_visible()
            rect = editor.bounding_box()
            assert rect["x"] >= 0 and rect["x"] + rect["width"] <= width, (width, mode)
            expect(editor.get_by_role("button", name="Create and add")).to_be_visible()
            page.keyboard.press("Escape")
    assert not errors, errors


if __name__ == "__main__":
    with TemporaryDirectory() as folder, host(folder) as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        verify(browser.new_page(viewport={"width": 1440, "height": 820}), url)
    print("Collections, exact versions, facets, personal search, player isolation and responsive library views passed")
