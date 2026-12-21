"""Exercise core checkpoints, rewind, controllers, cheats, and vault transfer."""
from base64 import b64decode, b64encode
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess

from PIL import Image
from playwright.sync_api import sync_playwright

from roms import rom
from systems_browser import launch, root


with TemporaryDirectory() as folder, sync_playwright() as pw:
    env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
    env.update(PORT="0", REPLAY_LIBRARY_STATE=folder)
    name, data = rom("nes")
    game = Path(folder) / name
    game.write_bytes(data)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE) as server:
        try:
            url = server.stdout.readline().split()[-1]
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            page = browser.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.add_init_script("""(() => {
              const pads = [0, 1].map(index => ({
                id: "Test controller " + (index + 1), index,
                axes: [0, 0, 0, 0], buttons: Array.from({length: 16}, () => ({pressed: false}))
              }));
              Object.defineProperty(navigator, "getGamepads", {value: () => pads});
              window.testPads = pads;
            })()""")
            page.goto(url)
            assert page.evaluate("""async () => {
              const { firmwareSignature } = await import("/ejs.mjs");
              const files = [["first", new Uint8Array([1, 2])], ["second", new Uint8Array([3, 4])]];
              const first = await firmwareSignature(files);
              const reordered = await firmwareSignature([...files].reverse());
              files[1][1][0] = 6;
              return first.length === 64 && first === reordered && first !== await firmwareSignature(files);
            }""")
            frame = launch(page, game)
            page.get_by_role("button", name="Controller setup", exact=True).click()
            assert frame.evaluate("emulator.frontend.controlMenu.style.display") == ""
            frame.wait_for_function("""() => emulator.frontend.gamepadSelection[1] === "Test controller 2_1" """, timeout=4000)
            frame.evaluate("""() => {
              const menu = emulator.frontend;
              menu.controlPopup.setAttribute("button-num", "0");
              menu.controlPopup.setAttribute("player-num", "1");
              menu.controlPopup.parentElement.parentElement.removeAttribute("hidden");
              testPads[1].buttons[3].pressed = true;
            }""")
            frame.wait_for_function('() => emulator.controls[1][0]?.value2 === "BUTTON_4"')
            frame.evaluate("testPads[1].buttons[3].pressed = false")
            frame.evaluate("emulator.frontend.controlMenu.style.display = 'none'")
            page.get_by_role("button", name="Cheats", exact=True).click()
            frame.get_by_text("Add Cheat", exact=True).wait_for()
            frame.evaluate("emulator.frontend.cheatMenu.style.display = 'none'")
            page.get_by_label("Display").select_option("Warm CRT")
            assert page.locator("#screen").get_attribute("data-crt") == "2"
            frame.evaluate("""() => {
              emulator.Module.EmulatorJSGetMemoryData("RETRO_MEMORY_SYSTEM_RAM")[20] = 42;
            }""")
            page.get_by_role("button", name="Save checkpoint", exact=True).click()
            page.get_by_text("Checkpoint saved.", exact=True).wait_for(timeout=5000)
            checkpoint = page.evaluate("""async () => {
              const { listCheckpoints } = await import("/player-plus-store.mjs");
              return (await listCheckpoints())[0];
            }""")
            picture = Image.open(BytesIO(b64decode(checkpoint["screenshot"].split(",")[1]))).convert("RGB")
            assert picture.width > 100 and picture.height > 100
            assert picture.getpixel((picture.width // 2, picture.height // 2))[0] > 20
            page.get_by_role("button", name="Enable rewind", exact=True).click()
            page.wait_for_function("""() => ![...document.querySelectorAll('button')]
              .find(button => button.textContent === 'Rewind 5 seconds').disabled""")
            frame.evaluate('emulator.Module.EmulatorJSGetMemoryData("RETRO_MEMORY_SYSTEM_RAM")[20] = 88')
            page.get_by_role("button", name="Rewind 5 seconds", exact=True).click()
            page.get_by_text("Rewound", exact=False).wait_for(timeout=5000)
            frame.wait_for_function('() => emulator.Module.EmulatorJSGetMemoryData("RETRO_MEMORY_SYSTEM_RAM")[20] === 42', timeout=4000)
            page.click("#exit")
            page.locator("iframe").wait_for(state="detached")
            frame = launch(page, game)
            page.get_by_role("button", name="Load checkpoint", exact=True).click()
            page.get_by_text("Checkpoint restored.", exact=True).wait_for(timeout=5000)
            frame.wait_for_function('() => emulator.Module.EmulatorJSGetMemoryData("RETRO_MEMORY_SYSTEM_RAM")[20] === 42', timeout=4000)
            page.click("#exit")
            page.locator("iframe").wait_for(state="detached")
            page.evaluate("(value) => window.syntheticRom = value", b64encode(data).decode())
            page.evaluate("""async variant => {
              const { openDisk } = await import("/main.mjs");
              const name = "synthetic.nes";
              const data = Uint8Array.from(atob(window.syntheticRom), char => char.charCodeAt(0));
              return openDisk(name, document.getElementById("open"), () => new Blob([data]),
                "nes", { name, format: "nes", local: true }, { resume: variant });
            }""", checkpoint["variant"])
            page.get_by_text("Checkpoint restored.", exact=True).wait_for(timeout=5000)
            page.click("#exit")
            page.locator("iframe").wait_for(state="detached")
            page.get_by_role("button", name="Save vault", exact=True).click()
            page.get_by_text("Transfer to another device").click()
            page.get_by_role("button", name="Create private vault").click()
            page.get_by_text("Uploaded. Copy the private vault code to your other device.").wait_for()
            code = page.get_by_label("Private vault code").input_value()
            assert len(code) == 43
            second = browser.new_page()
            second.goto(url)
            second.get_by_role("button", name="Save vault", exact=True).click()
            second.get_by_text("Transfer to another device").click()
            second.get_by_label("Private vault code").fill(code)
            second.get_by_role("button", name="Download and merge").click()
            second.get_by_text("Downloaded and merged the newest checkpoints.").wait_for()
            second.get_by_text("1 of 24 checkpoints").wait_for()
            assert not errors, errors
            print("PASS player tools, captured frame, rewind, restored state, private vault transfer")
            browser.close()
        finally:
            server.terminate()
