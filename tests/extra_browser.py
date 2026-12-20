"""Exercise the installed expansion pack with Chrome, without commercial media.

Initialise real WASM and check the virtual filesystem immediately before
callMain. Separately run original test programs through the unmodified player.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import os
import subprocess
import zipfile

from playwright.sync_api import sync_playwright, expect

from systems_browser import back, play, root


def verify_pack(browser, url, folder):
    page = browser.new_page()
    page.set_default_timeout(15000)
    requests, errors = [], []
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    # Exit immediately before execution. Do not run synthetic BIOS bytes.
    player = (root / "app/emu.mjs").read_text().replace(
        "this.startGame();",
        """window.filesReady = true;
        parent.playerStatus(window, "");""")
    page.route("**/emu.mjs", lambda route: route.fulfill(
        content_type="text/javascript", body=player))
    page.goto(url)
    assert page.evaluate("crossOriginIsolated")
    systems = page.evaluate("""async () => {
        const { emulatorSystems } = await import("/systems.mjs");
        const { importFirmware } = await import("/firmware.mjs");
        for (const info of emulatorSystems.values())
          for (const spec of info.bios || [])
            await importFirmware(spec, new File([new Uint8Array(spec.sizes[0])], spec.name));
        return [...emulatorSystems.values()];
    }""")
    cores = set()
    failures = []
    for info in systems:
        system = info["id"]
        for core in [info["core"], *info["alternatives"]]:
            if core in cores and not info.get("bios"):
                continue
            cores.add(core)
            try:
                page.evaluate("([id,core])=>localStorage.setItem('replay.core.'+id,core)", [system, core])
                page.select_option("#local-system", system)
                ext = info["extensions"][0]
                path = Path(folder) / ("fixture." + ext)
                header = {"chd": b"MComprHD", "pbp": b"\0PBP", "cso": b"CISO",
                          "3dsx": b"3DSX", "wad": b"IWAD", "nes": b"NES\x1a",
                          "z64": b"\x80\x37\x12\x40"}
                if ext in ("zip", "dosz"):
                    with zipfile.ZipFile(path, "w") as archive:
                        archive.writestr("chip.01", bytes(512))
                        archive.writestr("chip.02", bytes(512))
                else:
                    path.write_bytes(header.get(ext, b"") + bytes(512))
                page.locator("#disk").set_input_files(path)
                page.locator("iframe,#error:not([hidden])").first.wait_for(state="attached")
                page.locator("#status[hidden],#error:not([hidden])").first.wait_for(state="attached")
                assert not page.locator("#error").is_visible(), page.inner_text("#error")
                frame = page.frames[-1]
                loaded = frame.evaluate("window.filesReady && emulator.coreName")
                assert loaded == core, (loaded, core)
                assert frame.evaluate("emulator.gameManager.FS.stat('/'+emulator.fileName).size") == path.stat().st_size
                if info.get("arcade"):
                    assert frame.evaluate("emulator.fileName") == "fixture.zip"
                for spec in info.get("bios", []):
                    assert frame.evaluate("name=>emulator.gameManager.FS.stat('/'+name).size",
                                          spec["name"]) == spec["sizes"][0]
                if core == "ppsspp":
                    assert frame.evaluate("emulator.gameManager.FS.stat('/PPSSPP/compat.ini').size > 0")
                print("Ready", core, system, flush=True)
                back(page)
            except Exception as error:
                print("FAIL", system, core, repr(error)[:250], flush=True)
                failures.append(core)
                page.goto(url)
    assert not failures, failures
    assert not errors, errors
    assert not [r for r in requests if urlsplit(r).scheme in ("http", "https")
                and urlsplit(r).netloc != urlsplit(url).netloc]
    print(len(cores), "generic cores initialised, all assets local")
    page.close()


def actual_programs(browser, url, folder):
    page = browser.new_page()
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-other"]')
    page.select_option('[data-core="nes"]', "nestopia")
    page.reload()
    page.click('[data-do="platform-other"]')
    expect(page.locator('[data-core="nes"]')).to_have_value("nestopia")
    page.goto(url)
    for system, core in [("nes", "nestopia"), ("dos", "dosbox_pure"), ("sgx", "mednafen_pce")]:
        print(system, play(page, system, folder), flush=True)
        assert page.frames[-1].evaluate("emulator.coreName") == core
        back(page)
    page.select_option("#local-system", "intv")
    page.locator("#disk").set_input_files({"name": "test.int", "mimeType": "application/octet-stream",
                                          "buffer": bytes(512)})
    expect(page.locator("#error")).to_contain_text("exec.bin")
    page.select_option("#local-system", "")
    page.locator("#disk").set_input_files({"name": "test.chd", "mimeType": "application/octet-stream",
                                          "buffer": b"MComprHD" + bytes(512)})
    expect(page.locator("#error")).to_contain_text("Several machines")
    page.close()


if __name__ == "__main__":
    env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
    with TemporaryDirectory() as folder, sync_playwright() as pw, subprocess.Popen(
        ["node", "serve.mjs"], cwd=root, env={**env, "PORT": "0"}, text=True,
        stdout=subprocess.PIPE
    ) as server:
        try:
            url = server.stdout.readline().split()[-1]
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            actual_programs(browser, url, folder)
            verify_pack(browser, url, folder)
            browser.close()
        finally:
            server.terminate()
