"""Exercise the self-host wizard and PWA against temporary library state."""
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from manage_browser import with_server
from browser import root

INSTALLED_REVISION = "1" * 40
LATEST_REVISION = "2" * 40


def wizard(context, address, env, games, update_log):
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(address + "/setup")
    expect(page.get_by_role("heading", name="Install emulators")).to_be_visible()
    expect(page.get_by_text("Base runtime installed")).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.request.get(address + "/api/manage/setup/export").status == 401
    assert page.request.get(address + "/api/manage/setup/backup?id=example").status == 401
    assert page.request.post(address + "/api/manage/setup/check-update", data={},
                             headers={"Origin": address}).status == 401
    page.get_by_role("button", name="Pair this browser").click()
    expect(page.get_by_role("heading", name="Approve this browser")).to_be_visible()
    command = page.locator("pre").filter(has_text="node approve-library").first.inner_text()
    code = re.search(r"[0-9A-F]{8}$", command)[0]
    subprocess.run(["node", "approve-library.mjs", code], cwd=root, env=env, check=True)
    page.get_by_role("button", name="Check approval").click()
    expect(page.get_by_role("status")).to_contain_text("This browser is paired.")
    assert page.request.post(address + "/api/manage/setup/install", data={"base": True}).status == 403
    locked = page.request.post(address + "/api/manage/setup/install", data={"base": True},
                               headers={"Origin": address})
    assert locked.status == 403 and "from the host" in locked.json()["error"]

    page.get_by_role("link", name="Game folders").click()
    page.get_by_label("Folder inside Games").fill("roms")
    page.get_by_role("button", name="Find system folders").click()
    expect(page.get_by_label("System for snes", exact=True)).to_have_value("snes")
    expect(page.get_by_label("System for extra", exact=True)).to_have_value("")
    page.get_by_role("button", name="Scan and add folders").click()
    expect(page.get_by_role("status")).to_contain_text("Added 1 system folder.")
    assert page.request.get(address + "/api/systems").json() == ["snes"]

    page.get_by_role("link", name="Backups").click()
    with page.expect_download() as download:
        page.get_by_role("link", name="Download layout").click()
    data = json.loads(download.value.path().read_text())
    assert data["libraries"] == [{"system": "snes", "root": "games", "folder": "roms/snes", "autoScan": False}]
    page.get_by_label("Layout file").set_input_files({
        "name": "layout.json", "mimeType": "application/json", "buffer": json.dumps(data).encode(),
    })
    page.get_by_role("button", name="Review import").click()
    expect(page.get_by_text("Super Nintendo · roms/snes")).to_be_visible()
    page.get_by_role("button", name="Import and scan").click()
    expect(page.get_by_role("status")).to_contain_text("already has a library")
    data["libraries"][0].update(system="gba", folder="roms/extra")
    page.get_by_label("Layout file").set_input_files({
        "name": "layout.json", "mimeType": "application/json", "buffer": json.dumps(data).encode(),
    })
    page.get_by_role("button", name="Review import").click()
    expect(page.get_by_text("Game Boy Advance · roms/extra")).to_be_visible()
    page.get_by_role("button", name="Import and scan").click()
    expect(page.get_by_role("status")).to_contain_text("Layout imported and folders scanned.")
    assert sorted(page.request.get(address + "/api/systems").json()) == ["gba", "snes"]
    assert (games / "roms" / "snes" / "Demo.sfc").read_bytes() == bytes(64)
    with page.expect_download() as backup:
        page.get_by_role("link", name="Download backup").click()
    snapshot = json.loads(backup.value.path().read_text())
    assert snapshot["libraries"] == [
        {"system": "snes", "root": "games", "folder": "roms/snes", "autoScan": False},
    ]

    page.set_viewport_size({"width": 1440, "height": 900})
    page.get_by_role("link", name="Finish").click()
    check = page.get_by_role("button", name="Check public source")
    expect(check).to_be_visible()
    assert page.request.post(address + "/api/manage/setup/check-update", data={}).status == 403
    assert not update_log.exists()
    check.click()
    expect(page.get_by_role("status")).to_contain_text("Public source checked.")
    expect(page.get_by_text(LATEST_REVISION, exact=True)).to_be_visible()
    expect(page.get_by_role("link", name="Review on GitHub")).to_have_attribute(
        "href", f"https://github.com/Glenno-H/RasterPlay/compare/{INSTALLED_REVISION}...{LATEST_REVISION}")
    assert update_log.read_text() == "checked\n"
    for label, href, disk in [
        ("Play the CPC demo", "/?demo=1", "replay.dsk"),
        ("Play Signal Shift", "/?demo=signal", "signal.dsk"),
        ("Play Moon Moth", "/?demo=moth", "moth.dsk"),
    ]:
        demo = page.get_by_role("link", name=label)
        expect(demo).to_have_attribute("href", href)
        with page.expect_response(lambda response: response.url.endswith("/demo/" + disk)) as load:
            demo.click()
        assert load.value.ok
        expect(page.locator("#session")).to_be_visible(timeout=10000)
        page.goto(address + "/setup#finish")
    page.goto(address + "/setup")
    manifest = page.request.get(address + "/manifest.webmanifest")
    assert manifest.headers["content-type"] == "application/manifest+json"
    assert all(page.request.get(address + icon["src"]).ok for icon in manifest.json()["icons"])
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    devtools = page.context.new_cdp_session(page)
    install_errors = devtools.send("Page.getInstallabilityErrors")["installabilityErrors"]
    assert not install_errors, install_errors
    page.context.set_offline(True)
    page.goto(address + "/")
    expect(page.get_by_role("heading", name="RasterPlay is offline")).to_be_visible()
    assert not errors, errors


if __name__ == "__main__":
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    with TemporaryDirectory() as temporary, sync_playwright() as pw:
        directory = Path(temporary)
        games = directory / "games"
        for filename in ["roms/snes/Demo.sfc", "roms/extra/Demo.gba"]:
            target = games / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(bytes(64))
        update_log = directory / "update-checks"
        github_fixture = directory / "github-fixture.mjs"
        github_fixture.write_text(f"""
import {{ appendFileSync }} from "node:fs";
const realFetch = globalThis.fetch;
globalThis.fetch = (url, ...args) => {{
  if (url !== "https://api.github.com/repos/Glenno-H/RasterPlay/commits/main")
    return realFetch(url, ...args);
  appendFileSync(process.env.RASTERPLAY_TEST_UPDATE_LOG, "checked\\n");
  return Promise.resolve(Response.json({{ sha: "{LATEST_REVISION}" }}));
}};
""")
        env.update(PORT="0", REPLAY_LIBRARY_ROOT=str(games), REPLAY_SETUP_DEMO="1",
                   REPLAY_LIBRARY_STATE=str(directory / "state"), REPLAY_APP_VERSION=INSTALLED_REVISION,
                   RASTERPLAY_TEST_UPDATE_LOG=str(update_log),
                   NODE_OPTIONS="--import=" + github_fixture.as_uri())
        context = pw.chromium.launch_persistent_context(
            directory / "chrome", channel="chrome",
            viewport={"width": 320, "height": 740}, accept_downloads=True,
        )
        try:
            with_server(env, lambda address: wizard(context, address.rstrip("/"), env, games, update_log))
        finally:
            context.close()
    print("Setup pairing, RomM mapping, backups, opt-in source check, three demos and PWA offline passed")
