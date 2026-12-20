"""Exercise library management with Chrome and real temporary server folders."""

import os
from pathlib import Path
from secrets import token_urlsafe
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from browser import root


KEY = token_urlsafe(24)


def test(page, url, games, sorted_games):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.goto(url + "settings#library")
    page.get_by_role("button", name="Add library", exact=True).click()
    manager = page.get_by_role("dialog", name="Library management")
    manager.get_by_label("Admin key").fill("wrong-key")
    manager.get_by_role("button", name="Sign in").click()
    expect(manager.get_by_role("alert")).to_contain_text("key was not accepted")
    manager.get_by_label("Admin key").fill(KEY)
    manager.get_by_role("button", name="Sign in").click()
    expect(manager).to_contain_text("No game folders yet")
    manager.get_by_role("button", name="Add folders").click()
    manager = page.locator(".rp-manage")
    manager.get_by_role("checkbox", name="Select SNES").check()
    manager.get_by_role("checkbox", name="Select GBA").check()
    manager.get_by_role("button", name="Review selection (2)").click()
    expect(manager.get_by_role("checkbox", name="Download missing covers after scanning")).to_have_count(0)
    expect(manager.locator("select").nth(0)).to_have_value("snes")
    expect(manager.locator("select").nth(1)).to_have_value("gba")
    manager.get_by_role("checkbox", name="Scan these folders daily").check()
    manager.get_by_role("button", name="Add and scan").click()
    expect(manager.get_by_role("status")).to_contain_text("added and scanned")
    snes = manager.get_by_role("listitem").filter(has_text="Super Nintendo")
    gba = manager.get_by_role("listitem").filter(has_text="Game Boy Advance")
    expect(snes).to_contain_text("1 indexed file")
    expect(gba).to_contain_text("Auto-refresh")
    assert sorted(page.request.get(url + "api/systems").json()) == ["gba", "snes"]

    expect(manager.get_by_role("link", name="Manage artwork")).to_have_attribute("href", "/settings#art")
    snes.get_by_role("button", name="Rescan").click()
    expect(manager.get_by_role("status")).to_contain_text("Super Nintendo was rescanned")
    gba.get_by_role("button", name="Edit folder").click()
    manager.get_by_role("button", name="Change folder").click()
    manager.get_by_role("button", name="New location", exact=True).click()
    manager.get_by_role("button", name="Use this folder").click()
    manager.get_by_role("checkbox", name="Scan this folder daily").uncheck()
    manager.get_by_role("button", name="Save changes").click()
    expect(gba).to_contain_text("New location")
    expect(gba).to_contain_text("1 indexed file")
    gba.get_by_role("button", name="Edit folder").click()
    manager.get_by_role("button", name="Remove folder").click()
    expect(manager).to_contain_text("will stay on the server")
    manager.get_by_role("button", name="Remove from library").click()
    expect(gba).to_have_count(0)
    assert (games / "New location" / "Synthetic.gba").exists()
    assert (games / "GBA" / "Draft.gba").exists()

    page.set_viewport_size({"width": 320, "height": 680})
    manager.get_by_role("button", name="Library organiser").click()
    manager.get_by_role("button", name="Choose source").click()
    manager.get_by_role("button", name="Mixed", exact=True).click()
    manager.get_by_role("button", name="Use this folder").click()
    manager.get_by_label("First group").select_option("region")
    manager.get_by_role("button", name="Preview organisation").click()
    expect(manager).to_contain_text("Demo (USA).sfc")
    expect(manager).to_contain_text("snes/USA/")
    assert manager.evaluate("element => element.scrollWidth <= element.clientWidth")
    manager.get_by_role("button", name="Copy files").click()
    manager.get_by_role("button", name="Copy files").click()
    expect(manager.get_by_role("status")).to_contain_text("1 copied")
    copied = list(sorted_games.rglob("*.sfc"))
    assert len(copied) == 1
    assert (games / "Mixed" / "Demo (USA).sfc").exists()
    manager.get_by_role("button", name="Back").click()
    manager.get_by_role("button", name="Done").click()
    expect(manager).to_be_hidden()
    page.get_by_role("button", name="Manage libraries").click()
    manager.get_by_role("button", name="Library organiser").click()
    manager.get_by_role("button", name="Undo last operation").click()
    expect(manager.get_by_role("status")).to_contain_text("1 file change undone")
    assert not copied[0].exists()
    manager.get_by_role("button", name="Choose source").click()
    manager.get_by_role("button", name="Mixed", exact=True).click()
    manager.get_by_role("button", name="Use this folder").click()
    manager.get_by_role("button", name="Preview organisation").click()
    manager.get_by_role("button", name="Move files").click()
    manager.get_by_role("button", name="Move files").click()
    expect(manager.get_by_role("status")).to_contain_text("1 moved")
    source = games / "Mixed" / "Demo (USA).sfc"
    assert not source.exists()
    manager.get_by_role("button", name="Undo last operation").click()
    expect(manager.get_by_role("status")).to_contain_text("1 file change undone")
    assert source.exists()
    manager.get_by_role("button", name="Back").click()
    manager.get_by_role("link", name="Manage artwork").click()
    expect(manager).to_be_hidden()
    expect(page).to_have_url(url + "settings#art")
    expect(page.get_by_role("heading", name="Artwork", exact=True)).to_be_visible()

    page.set_viewport_size({"width": 1100, "height": 800})
    page.goto(url)
    page.get_by_role("button", name="All systems", exact=True).click()
    catalogue = page.get_by_role("dialog", name="All systems")
    catalogue.get_by_role("button", name="Game Boy Advance library setup").click()
    catalogue.get_by_role("button", name="Add library").click()
    expect(manager.get_by_role("combobox", name="System", exact=True)).to_have_value("gba")
    manager.get_by_role("button", name="Done").click()
    expect(catalogue.get_by_role("button", name="Add library")).to_be_focused()
    assert not errors, errors


def test_pair(page, url, env):
    page.goto(url + "settings#library")
    page.get_by_role("button", name="Add library", exact=True).click()
    manager = page.locator(".rp-manage")
    manager.get_by_role("button", name="Pair this browser").click()
    code = manager.locator("output")
    expect(code).to_be_visible()
    subprocess.run(["node", "approve-library.mjs", code.inner_text()], cwd=root, env=env, check=True)
    expect(manager.get_by_role("button", name="Add folders")).to_be_visible(timeout=8000)

    def status(route):
        result = route.fetch()
        data = result.json()
        route.fulfill(response=result, json={**data, "artworkEnabled": data["authenticated"]})

    def save(route):
        data = route.request.post_data_json
        assert data.pop("artwork") is True
        result = route.fetch(post_data=data)
        route.fulfill(response=result, json={**result.json(), "artworkMessage": "Cover download started."})

    page.route("**/api/manage/status", status)
    page.route("**/api/manage/save", save)
    manager.get_by_role("button", name="Done").click()
    page.get_by_role("button", name="Add library", exact=True).click()
    manager.get_by_role("button", name="Add folders").click()
    manager.get_by_role("checkbox", name="Select SNES").check()
    manager.get_by_role("button", name="Review selection (1)").click()
    artwork = manager.get_by_role("checkbox", name="Download missing covers after scanning")
    expect(artwork).not_to_be_checked()
    expect(artwork).to_have_accessible_description("RasterPlay sends game titles to configured artwork providers.")
    artwork.check()
    manager.get_by_role("button", name="Add and scan").click()
    expect(manager.get_by_role("status")).to_contain_text("Cover download started.")


def test_disabled(page, url):
    page.goto(url + "settings#library")
    page.get_by_role("button", name="Add library", exact=True).click()
    manager = page.get_by_role("dialog", name="Library management")
    expect(manager).to_contain_text("Library management is disabled")
    expect(manager.get_by_role("link", name="Open setup instructions")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.get_by_role("button", name="Add library", exact=True)).to_be_focused()
    page.get_by_role("button", name="Add library", exact=True).click()
    manager.get_by_role("link", name="Open setup instructions").click()
    expect(manager).to_be_hidden()
    expect(page).to_have_url(url + "settings#setup")


def with_server(env, run):
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE) as server:
        try:
            address = server.stdout.readline().split()[-1]
            run(address)
        finally:
            server.terminate()


if __name__ == "__main__":
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    env["PORT"] = "0"
    with TemporaryDirectory() as temporary, sync_playwright() as pw:
        parent = Path(temporary)
        games, sorted_games = parent / "games", parent / "sorted"
        sorted_games.mkdir()
        for file in ["SNES/Nested/Demo.sfc", "GBA/Draft.gba", "New location/Synthetic.gba", "Mixed/Demo (USA).sfc"]:
            target = games / file
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(bytes(64))
        configured = dict(env, REPLAY_LIBRARY_ROOT=str(games), REPLAY_LIBRARY_STATE=str(parent / "state"),
                          REPLAY_SORT_DIR=str(sorted_games), REPLAY_ALLOW_MOVE="1")
        browser = pw.chromium.launch(channel="chrome")
        with_server(dict(configured, REPLAY_LIBRARY_TOKEN=KEY), lambda url: test(browser.new_page(), url, games, sorted_games))
        paired = dict(configured, REPLAY_LIBRARY_STATE=str(parent / "pair-state"))
        with_server(paired, lambda url: test_pair(browser.new_page(), url, paired))
        with_server(env, lambda url: test_disabled(browser.new_page(), url))
    print("Library manager sign-in, pairing, wizard, edit, removal, copy, move, undo and disabled fallback passed")
