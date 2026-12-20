"""Check RasterPlay settings against temporary indexes, without the NAS."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root, disk


def open_settings(page):
    link = page.get_by_role("link", name="Settings", exact=True)
    expect(link).to_be_visible()
    button = link.bounding_box()
    # Check the visible gear and hub, not just the SVG viewport.
    shapes = link.locator("svg > *").all()
    assert shapes
    for shape in shapes:
        box = shape.bounding_box()
        for axis, size in (("x", "width"), ("y", "height")):
            offset = box[axis] + box[size] / 2 - (button[axis] + button[size] / 2)
            assert abs(offset) < 0.5, (axis, offset)
    page.mouse.click(button["x"] + button["width"] / 2, button["y"] + button["height"] / 2)
    expect(page.locator("h1")).to_have_text("Game library")


def test(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    api_requests = []
    page.on("request", lambda request: api_requests.append(request.url))
    page.set_default_timeout(6000)
    page.goto(url)
    assert page.locator("#demo").count() == 0
    expect(page.locator("#library")).to_have_attribute("aria-label", "All games")
    page.click("[data-system=cpc]")
    expect(page.locator("#summary")).to_have_text("1 result")
    page.click("#results .favourite")
    open_settings(page)

    def go(section):
        page.click(f'nav [href="#{section}"]')
        expect(page.locator(f'nav [href="#{section}"]')).to_have_attribute("aria-current", "page")

    def button(action):
        page.click(f'[data-do="{action}"]')

    def cpc_layout():
        button("platform-cpc")
        setting = page.locator(".setting:has(.range)")
        assert setting.bounding_box()["width"] - page.locator(
            ".range"
        ).bounding_box()["width"] <= 30
        number = page.locator(".number").first
        field = number.locator("input").bounding_box()
        unit = number.locator("span").bounding_box()
        assert 7 <= unit["x"] - field["x"] - field["width"] <= 9

    expect(page.locator(".banner")).to_contain_text("4 indexed files")
    expect(page.locator("[name=system]")).to_have_value("all")
    expect(page.locator("[name=start] option:checked")).to_have_text("All games")
    page.select_option("[name=system]", "cpc")
    page.wait_for_function("""
        JSON.parse(localStorage.getItem('replay.preferences.v1')).system === 'cpc'
    """)
    page.reload()
    expect(page.locator("[name=system]")).to_have_value("cpc")
    page.select_option("[name=system]", "all")
    page.wait_for_function("""
        JSON.parse(localStorage.getItem('replay.preferences.v1')).system === 'all'
    """)
    button("details-amiga")
    expect(page.locator("dialog")).to_contain_text("ADF")
    page.keyboard.press("Escape")
    page.select_option("[name=start]", "recent")
    page.click("[data-key=history]")
    expect(page.locator("[name=start]")).to_have_value("disks")
    page.click("[data-key=groupDisks]")

    go("art")
    page.select_option("[name=artSystem]", "amiga")
    page.fill("#query", "Test")
    page.click("#find button")
    expect(page.locator("#results")).to_contain_text("Test <b>disk<b>")
    assert page.locator("#results b").count() == 0
    page.click("[data-key=artwork]")

    go("emulator")
    page.fill("#query", "Test")
    page.click("#find button")
    page.click("#results button")
    page.select_option("dialog [name=model]", "A600")
    page.select_option("dialog [name=speed]", "800")
    page.click("#edit .primary")
    expect(page.locator("#page")).to_contain_text("Amiga 600 · Automatic RAM · 8×")
    page.reload()
    page.click('[data-do^="game-"]')
    expect(page.locator("dialog [name=model]")).to_have_value("A600")
    page.click('[data-do^="inherit-"]')
    expect(page.locator("#page")).to_contain_text("0 saved")
    button("platform-cpc")
    page.select_option("[name=cpcStart]", "ask")
    page.select_option("[name=cpcVideoMode]", "tv")
    page.locator("[data-key=cpcVolume]").evaluate("""el => {
        el.value = '35';
        el.dispatchEvent(new Event('input', {bubbles: true}));
        el.dispatchEvent(new Event('change', {bubbles: true}));
    }""")
    expect(page.locator(".range output")).to_have_text("35%")
    for key, value in (("cpcDelayInitial", "240"), ("cpcWarpFrames", "0")):
        page.locator(f"[data-key={key}]").fill(value)
        page.locator(f"[data-key={key}]").evaluate(
            "el => el.dispatchEvent(new Event('change', {bubbles: true}))"
        )
    for key in ("cpcShowVideo", "cpcShowPause", "cpcShowVolume"):
        page.click(f"[data-key={key}]")
        page.wait_for_function(
            """key => {
                const saved = JSON.parse(
                    localStorage.getItem('replay.preferences.v1') || '{}'
                );
                return saved[key] === false;
            }""",
            arg=key,
        )
    page.reload()
    button("platform-cpc")
    expect(page.locator("[name=cpcStart]")).to_have_value("ask")
    expect(page.locator("[name=cpcVideoMode]")).to_have_value("tv")
    expect(page.locator("[data-key=cpcVolume]")).to_have_value("35")
    expect(page.locator(".range output")).to_have_text("35%")
    expect(page.locator("[data-key=cpcDelayInitial]")).to_have_value("240")
    expect(page.locator("[data-key=cpcWarpFrames]")).to_have_value("0")
    for key in ("cpcShowVideo", "cpcShowPause", "cpcShowVolume"):
        expect(page.locator(f"[data-key={key}]")).not_to_be_checked()
    expect(page.locator("[data-key=cpcVolume]")).to_have_attribute(
        "aria-valuetext", "35%"
    )
    expect(page.locator("[data-key=cpcDelayInitial]")).to_have_attribute(
        "aria-valuetext", "240 frames"
    )
    for key, saved in (("cpcDelayInitial", "240"), ("cpcWarpFrames", "0")):
        field = page.locator(f"[data-key={key}]")
        field.fill("1001" if key == "cpcDelayInitial" else "")
        field.evaluate("el => el.dispatchEvent(new Event('change', {bubbles: true}))")
        expect(page.locator("#toast")).to_contain_text("whole number")
        expect(field).to_have_value(saved)

    go("controls")
    expect(page.locator("#page")).to_contain_text("Standard gamepad buttons")
    button("key-left")
    page.keyboard.press("ArrowRight")
    expect(page.locator('[data-do=key-right] kbd')).to_have_text("Left")
    button("key-search")
    page.keyboard.press("f")
    go("appearance")
    button("view-list")
    page.select_option("[name=density]", "compact")
    go("server")
    button("gpu")
    expect(page.locator("dialog")).to_contain_text("WebGL 2")
    page.click("dialog .primary")
    go("setup")
    expect(page.locator("[name=startup][value=all]")).to_be_checked()
    page.check("[name=startup][value=amiga]")
    button("step")
    button("draft-spotlight")
    button("step")
    expect(page.locator("#page")).to_contain_text("Amiga · Spotlight")
    button("prev")
    button("step")
    button("step")
    expect(page.locator("body")).to_have_attribute("data-mode", "spotlight")
    expect(page.locator("#library")).to_have_attribute("aria-label", "Amiga")
    expect(page.locator("#results")).to_have_attribute("data-density", "compact")
    expect(page.locator("#summary")).to_have_text("3 results")
    expect(page.locator("[data-filter=recent]")).to_be_hidden()
    page.keyboard.press("f")
    expect(page.locator("#search")).to_be_focused()
    page.click("[data-system=cpc]")
    page.click("[data-view=list]")
    page.click("#results .play")
    expect(page.locator("#program")).to_be_focused()
    expect(page.locator("#session")).to_be_hidden()

    page.click("#settings-link")
    go("users")
    button("add")
    page.fill("dialog input", "Player 1")
    page.click("dialog .primary")
    expect(page.locator(".fail")).to_contain_text("different player")
    page.fill("dialog input", "Sam <b>")
    page.click("dialog .primary")
    expect(page.locator("#page")).to_contain_text("Sam <b>")
    page.click('[data-do^="switch-"]')
    expect(page.locator("header .username")).to_have_text("Sam <b>")
    page.click("header .back")
    expect(page.locator("body")).to_have_attribute("data-mode", "shelf")
    expect(page.locator("#library")).to_have_attribute("aria-label", "All games")
    page.click("[data-system=cpc]")
    expect(page.locator("#summary")).to_have_text("1 result")
    expect(page.locator("#results .favourite")).to_have_attribute("aria-pressed", "false")
    page.click("#settings-link")
    go("users")
    button("switch-default")
    expect(page.locator("header .username")).to_have_text("Player 1")
    page.evaluate("""() => {
        for (const key of ['all.recent', 'cpc.recent', 'amiga.recent'])
            localStorage.setItem('replay.' + key, '[]');
        const sam = JSON.parse(localStorage.getItem('rasterplay.players.v1')).list[1];
        localStorage.setItem('rasterplay.' + sam.id + '.all.recent', '[]');
    }""")
    go("library")
    button("clear")
    page.click("dialog .primary")
    expect(page.locator("#toast")).to_contain_text("Recent games cleared")
    assert page.evaluate("""() => {
        const sam = JSON.parse(localStorage.getItem('rasterplay.players.v1')).list[1];
        return ['all.recent', 'cpc.recent', 'amiga.recent'].every(
            key => localStorage.getItem('replay.' + key) === null
        ) && localStorage.getItem('rasterplay.' + sam.id + '.all.recent') === '[]';
    }""")
    go("users")
    button("reset")
    page.click("dialog .primary")
    page.click("header .back")
    expect(page.locator("#library")).to_have_attribute("aria-label", "All games")
    page.click("[data-system=cpc]")
    expect(page.locator("#summary")).to_have_text("1 result")
    expect(page.locator("#results .favourite")).to_have_attribute("aria-pressed", "true")

    page.set_viewport_size({"width": 600, "height": 800})
    open_settings(page)
    go("emulator")
    cpc_layout()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.set_viewport_size({"width": 320, "height": 700})
    for section in ("library", "users", "appearance", "emulator", "art", "controls", "server", "setup"):
        go(section)
        if section == "emulator":
            cpc_layout()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), section
    page.route("**/api/systems", lambda route: route.fulfill(json=[]))
    page.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('blocked')}})")
    page.goto(url + "settings#library")
    page.reload()
    expect(page.locator("#page")).to_contain_text("No library configured")
    go("appearance")
    button("view-list")
    expect(page.locator("#toast")).to_contain_text("Could not save")
    expect(page.locator('[data-do=view-shelf]')).to_have_attribute("aria-pressed", "true")
    assert not errors, errors
    assert not [url for url in api_requests if "/api/all" in url], api_requests
    print("Setup, profiles, preferences, overrides, narrow layout and blocked storage passed")


with TemporaryDirectory() as folder, sync_playwright() as pw:
    env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
    env["PORT"] = "0"
    for system in ("amiga", "cpc"):
        source = Path(folder) / system
        source.mkdir()
        if system == "amiga":
            (source / "Test <b>disk<b>.adf").touch()
            for n in (1, 2):
                (source / f"Game (Disk {n} of 2).adf").touch()
        else:
            (source / "Demo.dsk").write_bytes(disk)
        env[f"REPLAY_{system.upper()}_DIR"] = str(source)
        env[f"REPLAY_{system.upper()}_INDEX"] = str(source.with_suffix(".json"))
        subprocess.run(["node", "scan.mjs", system], cwd=root, env=env, check=True)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE) as server:
        try:
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            test(browser.new_page(), server.stdout.readline().split()[-1])
        finally:
            server.terminate()

