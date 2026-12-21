"""Use two isolated browser profiles and an original test ROM for private play."""
import os
import hashlib
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from roms import rom
from systems_browser import root


def run(browser, url, folder):
    errors = []
    host = browser.new_page(viewport={"width": 1360, "height": 900})
    guest = browser.new_page(viewport={"width": 390, "height": 805})
    for page in (host, guest):
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(10000)
        page.goto(url)
        expect(page.locator("#summary")).to_have_text("2 results")
        page.get_by_role("button", name="Arcade", exact=True).click()
        expect(page.locator(".cabinet.lit")).to_be_visible()
        page.keyboard.press("ArrowRight")
        expect(page.locator(".arcade-floor h3")).to_have_text("Second")
        assert page.locator(".arcade-floor").evaluate("el=>el.scrollWidth<=el.clientWidth")
        page.keyboard.press("Escape")
    host.locator(".add-to-collection").first.click()
    host.get_by_label("Collection name").fill("Weekend")
    host.get_by_role("button", name="Create and add").click()
    expect(host.get_by_role("checkbox",name="Weekend")).to_be_checked()
    host.keyboard.press("Escape")
    host.get_by_role("button", name="Household", exact=True).click()
    host.get_by_label("Nickname").fill("Pilot")
    host.get_by_label("Your score").fill("170")
    host.get_by_role("button", name="Post score").click()
    expect(host.get_by_text("1. Pilot · 170")).to_be_visible()
    host.get_by_label("Notes").fill("Use the second controller.")
    host.get_by_role("button", name="Share report").click()
    expect(host.get_by_text("Pilot · Works well · Use the second controller.")).to_be_visible()
    host.get_by_role("button",name="Share a copy").click()
    expect(host.get_by_text("Copy “Weekend”",exact=False)).to_be_visible()
    host.keyboard.press("Escape")
    guest.get_by_role("button", name="Household", exact=True).click()
    expect(guest.get_by_text("1. Pilot · 170")).to_be_visible()
    guest.get_by_text("Copy “Weekend”",exact=False).click()
    expect(guest.locator("#summary")).to_have_text("1 result")
    host.locator("#results button.play").first.click()
    host.locator("#host-room").click()
    host.get_by_role("button", name="Create room").click()
    code = host.locator(".room-code").inner_text()
    guest.locator("#join-room").click()
    guest.get_by_label("Room code").fill(code)
    guest.get_by_role("button", name="Connect", exact=True).click()
    expect(guest.get_by_text("Connected as player 2", exact=False)).to_be_visible(timeout=16000)
    guest.wait_for_function("() => document.querySelector('video').videoWidth > 0")
    frame = next(frame for frame in host.frames if frame.url.endswith("/emu"))
    frame.evaluate("""() => {
        const manager = emulator.gameManager;
        const native = manager.simulateInput.bind(manager);
        window.inputs = [];
        manager.simulateInput = (...args) => { inputs.push(args); native(...args); };
    }""")
    guest.keyboard.down("ArrowRight")
    frame.wait_for_function("() => inputs.some(([p,k,v])=>p===1 && k===7 && v===1)")
    guest.keyboard.up("ArrowRight")
    frame.wait_for_function("() => inputs.some(([p,k,v])=>p===1 && k===7 && v===0)")
    host.locator("#host-room").click()
    guest.keyboard.press("Escape")
    host.get_by_role("button", name="Save checkpoint", exact=True).click()
    expect(host.get_by_text("Checkpoint saved.", exact=True)).to_be_visible()
    host.click("#exit")
    host.locator("#continue-playing button").first.click()
    expect(host.get_by_text("Checkpoint restored.", exact=True)).to_be_visible()
    host.click("#exit")
    host.get_by_role("button", name="Details for First.nes").click()
    host.get_by_text("Personal covers, manual, keyboard and video").click()
    host.get_by_label("Media type").select_option("overlay")
    host.get_by_label("Choose media").set_input_files(root / "app/brand/pwa-192.png")
    expect(host.get_by_text("Keyboard overlay saved.")).to_be_visible()
    host.get_by_role("button", name="Game tools").click()
    host.get_by_text("RetroAchievements", exact=True).click()
    host.get_by_label("Progress JSON").set_input_files({
        "name":"progress.json","mimeType":"application/json",
        "buffer":json.dumps({"ID":1,"Title":"Synthetic","Achievements":{
            "1":{"Title":"Try it","Points":1,"DateEarned":"2026-01-01"}}}).encode()})
    host.get_by_text("Use progress for Synthetic").click()
    expect(host.get_by_text("Synthetic · 1 of 1 unlocked", exact=False)).to_be_visible()
    host.get_by_text("Translations and patches").click()
    patch = folder / "translation.ips"
    patch.write_bytes(b"PATCH\x00\x01\x00\x00\x01\x00EOF")
    host.get_by_label("Choose IPS").set_input_files(patch)
    host.get_by_role("button", name="Play patched copy").click()
    host.locator("#host-room").wait_for()
    host.click("#exit")
    host.locator("iframe").wait_for(state="detached")
    host.evaluate("""async () => {
      const response = await fetch('/api/manage/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'fixture'})});
      if (!response.ok) throw Error();
    }""")
    host.get_by_role("button",name="Library health").click()
    host.get_by_role("button",name="Verify files").click()
    expect(host.get_by_text("1 exact duplicate",exact=False)).to_be_visible()
    digest = hashlib.sha1(rom("nes")[1]).hexdigest()
    host.get_by_label("Choose DAT").set_input_files({
        "name":"games.dat","mimeType":"application/xml",
        "buffer":f'<datafile><game><rom name="First.nes" sha1="{digest}"/><rom name="Missing.nes" crc="12345678"/></game></datafile>'.encode()})
    expect(host.get_by_text("1 matched · 1 missing",exact=False)).to_be_visible()
    host.keyboard.press("Escape")
    host.locator("#results button.play").first.click()
    host.locator("#keyboard-extra summary").click()
    expect(host.locator("#keyboard-extra img")).to_have_js_property("naturalWidth",192)
    assert not errors, errors


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        folder = Path(tmp)
        src = folder / "games" / "nes"
        src.mkdir(parents=True)
        for name in ("First", "Second"):
            (src / (name + ".nes")).write_bytes(rom("nes")[1])
        env = {k:v for k,v in os.environ.items() if not k.startswith("REPLAY_")}
        env.update(PORT="0", REPLAY_NES_DIR=str(src), REPLAY_NES_INDEX=str(folder / "index"),
                   REPLAY_LIBRARY_ROOT=str(src.parent), REPLAY_LIBRARY_STATE=str(folder / "state"),
                   REPLAY_LIBRARY_TOKEN="fixture")
        subprocess.run(["node", "scan.mjs","nes"], env=env, cwd=root, check=True)
        with subprocess.Popen(["node","serve.mjs"],env=env,cwd=root,text=True,stdout=subprocess.PIPE) as proc:
            try:
                browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
                run(browser, proc.stdout.readline().split()[-1], folder)
                browser.close()
            finally:
                proc.terminate()
