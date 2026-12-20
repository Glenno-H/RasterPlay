"""Exercise the browser-local synthetic Kickstart library and Amiga delivery.

No real firmware is used. A test-only digest hook identifies fixtures whose
content is explicitly marked as synthetic, so these tests never claim boot
coverage with Commodore ROMs.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import json
import os
import re
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root, disk

MAGIC = b"RasterPlay synthetic Kickstart fixture v1; not firmware"
DIGEST_HOOK = r"""
window.__rasterplayTestKickstartDigest = (bytes) => {
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const marker = new TextEncoder().encode(
    "RasterPlay synthetic Kickstart fixture v1; not firmware"
  );
  if (value.length < 168 || !marker.every((b, i) => value[i] === b))
    return new Uint8Array(20);
  const id = new TextDecoder().decode(value.slice(128, 168));
  if (!/^[0-9a-f]{40}$/.test(id)) return new Uint8Array(20);
  return Uint8Array.from(id.match(/../g), (pair) => parseInt(pair, 16));
};
"""
# EmulatorJS is replaced in the frame so the real app/amiga.mjs can expose its
# firmware file, gameName and managed PUAE options without starting a core.
EMULATOR_STUB = r"""
export default class EmulatorJS {
  constructor(selector, config) {
    this.config = config;
    this.frontend = { hideDisksButton() {} };
    this.gameManager = {
      FS: {
        files: {},
        writeFile(path, bytes) { this.files[path] = new Uint8Array(bytes); },
      },
      getDiskCount() { return 1; },
      getCurrentDisk() { return 0; },
      setCurrentDisk() {},
    };
    window.lastPlayer = this;
    this.loadSettings();
  }
  on(name, callback) {
    if (name === "start") setTimeout(callback, 10);
    return this;
  }
  async initializeGameManager() {}
  startGame() {}
  getLocalStorageKey() {
    return "ejs-test-" + (this.config.gameName || "game");
  }
  preGetSetting(key) {
    try {
      const data = JSON.parse(
        localStorage.getItem(this.getLocalStorageKey()) || "null"
      );
      if (data?.settings && key in data.settings) return data.settings[key];
    } catch {}
    return this.config.defaultOptions?.[key] ?? null;
  }
  loadSettings() {
    const raw = localStorage.getItem(this.getLocalStorageKey());
    if (!raw) return;
    const data = JSON.parse(raw);
    this.loadedSettings = { ...(data.settings || {}) };
    this.controls = data.controlSettings;
    this.cheats = data.cheats;
  }
  getCoreSettings() {
    const raw = localStorage.getItem(this.getLocalStorageKey());
    const lines = [];
    const format = (key, value) =>
      key + " = " + (isNaN(value) ? JSON.stringify(value) : value);
    if (raw) {
      const data = JSON.parse(raw);
      for (const [key, value] of Object.entries(data.settings || {}))
        lines.push(format(key, value));
    }
    for (const [key, value] of Object.entries(this.config.defaultOptions || {})) {
      if (!lines.some(line => line.startsWith(key + " = ")))
        lines.push(format(key, value));
    }
    return lines.length ? lines.join("\n") + "\n" : "";
  }
}
"""
AMIGA_PAGE = """<!doctype html><html><head><meta charset="utf-8"></head>
<body><div id="machine"></div><script type="module" src="/amiga.mjs"></script>
</body></html>"""


def rom_id(filename):
    text = (root / "app/kickstart.mjs").read_text()
    block = re.search(
        r'\{[^{}]*filename: "' + re.escape(filename) + r'"[^{}]*\}', text
    ).group()
    return re.search(r'id: "([0-9a-f]{40})"', block).group(1)


def fixture(filename, identifier=None):
    descriptor = None
    text = (root / "app/kickstart.mjs").read_text()
    block = re.search(
        r'\{[^{}]*filename: "' + re.escape(filename) + r'"[^{}]*\}', text
    ).group()
    size = int(re.search(r"size: (\d+)", block).group(1))
    identifier = identifier or rom_id(filename)
    data = bytearray([0x5A]) * size
    data[:len(MAGIC)] = MAGIC
    data[128:128 + len(identifier)] = identifier.encode()
    return {
        "name": "synthetic-not-firmware.bin",
        "mimeType": "application/octet-stream",
        "buffer": bytes(data),
    }


def invalid_fixture(filename="kick40068.A1200"):
    return fixture(filename, "0" * 40)


def add_rom(page, filename):
    page.locator("#kickstart-file").set_input_files(fixture(filename))
    expect(page.locator("#toast")).to_contain_text("Added Kickstart")


def use_default(page, identifier):
    page.click(f'[data-do="kickstart-select-{identifier}"]')
    expect(page.locator("[name=amigaKickstart]")).to_have_value(identifier)


def go(page, section):
    page.click(f'nav [href="#{section}"]')
    expect(page.locator(f'nav [href="#{section}"]')).to_have_attribute(
        "aria-current", "page"
    )


def switch_player(page, name):
    go(page, "users")
    row = page.locator("#page .row").filter(has_text=name)
    row.locator('[data-do^="switch-"]').click()
    expect(page.locator("header .username")).to_have_text(name)


def test_library(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")
    expect(page.locator("#kickstart-library")).to_contain_text(
        "No Kickstarts stored. AROS remains available."
    )

    add_rom(page, "kick34005.A500")
    expect(page.locator("#kickstart-library")).to_contain_text(
        "Kickstart 1.3 34.005"
    )
    use_default(page, a500)
    page.reload()
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("[name=amigaKickstart]")).to_have_value(a500)

    # A second player has the same shared library but an independent default.
    go(page, "users")
    page.click('[data-do="add"]')
    page.fill("dialog input", "Sam")
    page.click("dialog .primary")
    switch_player(page, "Sam")
    go(page, "emulator")
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")
    use_default(page, a500)
    switch_player(page, "Player 1")

    # Replacing with a ROM already in the library updates all players without
    # deleting the pre-existing target.
    go(page, "emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick40068.A1200")
    page.click(f'[data-do="kickstart-replace-{a500}"]')
    page.locator("#kickstart-file").set_input_files(fixture("kick40068.A1200"))
    expect(page.locator("#toast")).to_contain_text("Stored Kickstart 3.1 40.068")
    expect(page.locator("[name=amigaKickstart]")).to_have_value(a1200)
    expect(page.locator("#kickstart-library")).not_to_contain_text(
        "kick34005.A500"
    )
    expect(page.locator("#kickstart-library")).to_contain_text(
        "kick40068.A1200"
    )
    switch_player(page, "Sam")
    go(page, "emulator")
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("[name=amigaKickstart]")).to_have_value(a1200)

    # Removing the shared ROM returns every player to AROS.
    page.click(f'[data-do="kickstart-remove-{a1200}"]')
    page.click("dialog .primary")
    expect(page.locator("#toast")).to_contain_text("Kickstart removed")
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")
    expect(page.locator("#kickstart-library")).to_contain_text(
        "No Kickstarts stored"
    )
    switch_player(page, "Player 1")
    go(page, "emulator")
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")

    for width, height in ((600, 800), (320, 700)):
        page.set_viewport_size({"width": width, "height": height})
        assert page.evaluate(
            "document.documentElement.scrollWidth <= innerWidth"
        ), width
    assert not errors, errors
    print("Synthetic library add/select/replace/remove and player scope passed")


def test_damaged_and_failed_removal(page, url):
    a500 = rom_id("kick34005.A500")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick34005.A500")
    use_default(page, a500)
    # Replace the valid bytes with a same-key damaged record behind the UI.
    page.evaluate(
        """async (id) => {
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('rasterplay.kickstarts.v1', 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction('roms', 'readwrite');
            tx.objectStore('roms').put({
              id,
              filename: 'kick34005.A500',
              bytes: new Uint8Array(262144),
              addedAt: Date.now(),
            });
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
          db.close();
        }""",
        a500,
    )
    page.reload()
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("#kickstart-library")).to_contain_text(
        "Failed its integrity check"
    )
    expect(page.locator("#page .warning")).to_contain_text(
        "failed its integrity check"
    )
    # A storage failure must roll the library back and keep the selection.
    page.evaluate(
        """() => {
          const set = Storage.prototype.setItem;
          window.__restoreSetItem = () => { Storage.prototype.setItem = set; };
          Storage.prototype.setItem = function(key, value) {
            if (key.includes('preferences')) throw new Error('blocked');
            return set.call(this, key, value);
          };
        }"""
    )
    page.click(f'[data-do="kickstart-discard-0"]')
    page.click("dialog .primary")
    expect(page.locator("dialog .fail")).to_contain_text(
        "library was left unchanged"
    )
    page.evaluate("window.__restoreSetItem()")
    page.keyboard.press("Escape")
    expect(page.locator("#kickstart-library")).to_contain_text(
        "Failed its integrity check"
    )
    expect(page.locator("[name=amigaKickstart]")).to_have_value(a500)
    page.click(f'[data-do="kickstart-discard-0"]')
    page.click("dialog .primary")
    expect(page.locator("#toast")).to_contain_text("Kickstart removed")
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")
    print("Damaged ROM and rollback states passed")


def test_storage_unavailable(browser, url):
    page = browser.new_page()
    page.add_init_script(DIGEST_HOOK)
    page.add_init_script(
        "Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });"
    )
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    expect(page.locator("#page .warning")).to_contain_text(
        "storage is unavailable"
    )
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")
    page.locator("#kickstart-file").set_input_files(
        fixture("kick34005.A500")
    )
    expect(page.locator("#toast")).to_contain_text("storage is unavailable")
    expect(page.locator("[name=amigaKickstart]")).to_have_value("aros")
    page.close()
    print("Unavailable Kickstart storage leaves AROS usable")


def test_failed_add_and_replace_preserve_state(page, url):
    a500 = rom_id("kick34005.A500")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick34005.A500")
    use_default(page, a500)

    # Validation happens before any IndexedDB mutation or preference update.
    page.locator("#kickstart-file").set_input_files(invalid_fixture())
    expect(page.locator("#toast")).to_contain_text("not a recognised Kickstart")
    expect(page.locator("[name=amigaKickstart]")).to_have_value(a500)
    expect(page.locator("#kickstart-library")).to_contain_text("kick34005.A500")
    expect(page.locator("#kickstart-library")).not_to_contain_text(
        "kick40068.A1200"
    )

    # A failed replacement leaves the original ROM and selection in place.
    page.click(f'[data-do="kickstart-replace-{a500}"]')
    page.locator("#kickstart-file").set_input_files(invalid_fixture())
    expect(page.locator("#toast")).to_contain_text("not a recognised Kickstart")
    expect(page.locator("[name=amigaKickstart]")).to_have_value(a500)
    expect(page.locator("#kickstart-library")).to_contain_text("kick34005.A500")
    print("Failed add and replace leave the library and selection intact")


def test_managed_options_override_saved_puae(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    a1200 = rom_id("kick40068.A1200")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick40068.A1200")
    use_default(page, a1200)
    page.select_option("[name=amigaVideo]", "NTSC")
    page.select_option("[name=amigaCpuModel]", "68030")
    page.select_option("[name=amigaCpuCompatibility]", "exact")
    page.select_option("[name=amigaImmediateBlits]", "immediate")
    page.select_option("[name=amigaCollision]", "full")
    page.wait_for_function(
        """expected => {
          const p = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          return p.amigaKickstart === expected
            && p.amigaCpuModel === '68030'
            && p.amigaCpuCompatibility === 'exact'
            && p.amigaImmediateBlits === 'immediate'
            && p.amigaCollision === 'full';
        }""",
        arg=a1200,
    )
    install_amiga_stub(page)
    page.goto(url)
    launch_game(page, "Plain Game")
    first = frame_config(page)
    storage_key = page.evaluate(
        "document.querySelector('iframe').contentWindow.lastPlayer"
        ".getLocalStorageKey()"
    )
    page.evaluate(
        """key => localStorage.setItem(key, JSON.stringify({
          controlSettings: { 0: { button: 'stale' } },
          cheats: [],
          settings: {
            puae_kickstart: 'kick34005.A500',
            puae_model: 'A500',
            puae_chipmem_size: '1',
            puae_floppy_speed: '100',
            puae_video_standard: 'PAL',
            puae_cpu_model: '68000',
            puae_cpu_compatibility: 'normal',
            puae_immediate_blits: 'false',
            puae_collision_level: 'none',
            custom_future_setting: 'keep',
          },
        }))""",
        storage_key,
    )
    page.click("#reset")
    restarted = frame_config(page)
    assert restarted["gameName"] == first["gameName"], (first, restarted)
    saved = page.evaluate(
        """key => {
          const player = document.querySelector('iframe').contentWindow
            .lastPlayer;
          const settings = {};
          for (const line of player.getCoreSettings().split(/\\r?\\n/)) {
            const at = line.indexOf('=');
            if (at > 0)
              settings[line.slice(0, at).trim()] = line.slice(at + 1).trim();
          }
          return {
            loaded: player.loadedSettings,
            settings,
            raw: JSON.parse(localStorage.getItem(key)).settings,
          };
        }""",
        storage_key,
    )
    assert saved["loaded"] == {"custom_future_setting": "keep"}, saved
    assert saved["settings"]["custom_future_setting"] == '"keep"', saved
    expected = {
        "puae_kickstart": "kick40068.A1200",
        "puae_model": "A1200",
        "puae_chipmem_size": "auto",
        "puae_floppy_speed": "400",
        "puae_video_standard": "NTSC",
        "puae_cpu_model": "68030",
        "puae_cpu_compatibility": "exact",
        "puae_immediate_blits": "immediate",
        "puae_collision_level": "full",
    }
    for key, value in expected.items():
        rendered = value if value.isdigit() else json.dumps(value)
        assert saved["settings"][key] == rendered, (key, saved)
        assert saved["raw"][key] != value, (key, saved)
    assert not errors, errors
    print("Managed PUAE options beat stale EmulatorJS saved settings")


def install_amiga_stub(page):
    page.route(
        "**/amiga/src/emulator.js",
        lambda route: route.fulfill(
            status=200,
            content_type="text/javascript",
            body=EMULATOR_STUB,
        ),
    )
    page.route(
        "**/amiga",
        lambda route: route.fulfill(
            status=200,
            content_type="text/html",
            headers={"Cross-Origin-Embedder-Policy": "require-corp"},
            body=AMIGA_PAGE,
        ),
    )


def frame_config(page):
    page.wait_for_function(
        """() => {
          const frame = document.querySelector('iframe');
          return frame && frame.contentWindow.lastPlayer;
        }"""
    )
    return page.evaluate(
        """() => {
          const config = document.querySelector('iframe').contentWindow.lastPlayer.config;
          const bytes = config.kickstart;
          return {
            gameName: config.gameName,
            kickstartFilename: config.kickstartFilename,
            defaultOptions: config.defaultOptions,
            kickstart: bytes ? {
              length: bytes.length,
              marker: new TextDecoder().decode(bytes.slice(0, 32)),
            } : null,
          };
        }"""
    )


def launch_game(page, name):
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    row = page.locator("#results li").filter(has_text=name)
    row.locator(".play").click()
    try:
        page.locator("iframe").wait_for(timeout=10000)
    except Exception:
        print("LAUNCH ERROR", page.locator("#error").inner_text())
        print("LAUNCH BODY", page.locator("body").inner_text()[-2000:])
        raise


def test_launch_and_session_overrides(page, url):
    errors = []
    requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(request.url))
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick40068.A1200")
    add_rom(page, "kick34005.A500")
    use_default(page, a1200)
    page.select_option("[name=amigaVideo]", "NTSC")
    page.select_option("[name=amigaCpuModel]", "68030")
    page.select_option("[name=amigaCpuCompatibility]", "exact")
    page.select_option("[name=amigaImmediateBlits]", "immediate")
    page.select_option("[name=amigaCollision]", "full")
    install_amiga_stub(page)

    # Library firmware, curated options and gameName reach the real startDisk.
    page.goto(url)
    launch_game(page, "Plain Game")
    config = frame_config(page)
    assert config["kickstartFilename"] == "kick40068.A1200", config
    assert config["kickstart"]["length"] == 524288, config
    assert config["kickstart"]["marker"].startswith(
        "RasterPlay synthetic"
    ), config
    assert config["defaultOptions"]["puae_kickstart"] == "kick40068.A1200"
    assert config["defaultOptions"]["puae_model"] == "A1200"
    assert config["defaultOptions"]["puae_chipmem_size"] == "auto"
    assert config["defaultOptions"]["puae_video_standard"] == "NTSC"
    assert config["defaultOptions"]["puae_cpu_model"] == "68030"
    assert config["defaultOptions"]["puae_cpu_compatibility"] == "exact"
    assert config["defaultOptions"]["puae_immediate_blits"] == "immediate"
    assert config["defaultOptions"]["puae_collision_level"] == "full"
    assert "-fw-kick40068_A1200" in config["gameName"], config
    assert "-opts-NTSC.68030.exact.immediate.full" in config["gameName"], config
    files = page.evaluate(
        """async () => {
          const player = document.querySelector('iframe').contentWindow.lastPlayer;
          await player.downloadFiles();
          return Object.keys(player.gameManager.FS.files);
        }"""
    )
    assert "/kick40068.A1200" in files, files

    # Choosing AROS during play is a session override which survives Restart,
    # even though the saved library default remains the A1200 ROM.
    page.locator("#compatibility summary").click()
    page.click("#aros")
    config = frame_config(page)
    assert config["kickstart"] is None, config
    assert config["defaultOptions"]["puae_kickstart"] == "aros"
    page.click("#reset")
    config = frame_config(page)
    assert config["kickstart"] is None, config
    assert config["defaultOptions"]["puae_kickstart"] == "aros"

    # The one-game A500 1.3 picker stays session-only and forces the A500 model.
    page.locator("#rom").set_input_files(fixture("kick34005.A500"))
    config = frame_config(page)
    assert config["kickstartFilename"] == "kick34005.A500", config
    assert config["defaultOptions"]["puae_model"] == "A500", config
    assert "-13" in config["gameName"], config
    page.click("#reset")
    config = frame_config(page)
    assert config["kickstartFilename"] == "kick34005.A500", config
    assert config["defaultOptions"]["puae_model"] == "A500", config
    assert "-13" in config["gameName"], config
    page.click("#exit")

    # AGA media rejects non-AGA firmware before creating a player frame.
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    use_default(page, a500)
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    row = page.locator("#results li").filter(has_text="AGA Game")
    row.locator(".play").click()
    expect(page.locator("#error")).to_contain_text(
        "AGA game needs an Amiga 1200 or 4000 Kickstart"
    )
    assert page.locator("iframe").count() == 0

    # A library ROM paired with an incompatible explicit machine model fails
    # before creating a frame, rather than silently overriding the setting.
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    page.select_option("[name=amigaModel]", "A1200")
    page.wait_for_function(
        """() => JSON.parse(
          localStorage.getItem('replay.preferences.v1') || '{}'
        ).amigaModel === 'A1200'"""
    )
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    row = page.locator("#results li").filter(has_text="Plain Game")
    row.locator(".play").click()
    expect(page.locator("#error")).to_contain_text(
        "The selected Kickstart is for Amiga 500 / 2000"
    )
    assert page.locator("iframe").count() == 0

    origin = urlsplit(url).netloc
    external = [
        request
        for request in requests
        if urlsplit(request).scheme in ("http", "https")
        and urlsplit(request).netloc != origin
    ]
    assert not external, external
    assert not errors, errors
    print("Library, curated settings, gameName and session overrides passed")


def main():
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
        env["PORT"] = "0"
        for system in ("amiga", "cpc"):
            source = Path(folder) / system
            source.mkdir()
            if system == "amiga":
                (source / "Plain Game.adf").write_bytes(bytes(901120))
                (source / "AGA Game.adf").write_bytes(bytes(901120))
                (source / "Hard Disk.hdf").touch()
            else:
                (source / "Demo.dsk").write_bytes(disk)
            env[f"REPLAY_{system.upper()}_DIR"] = str(source)
            env[f"REPLAY_{system.upper()}_INDEX"] = str(
                source.with_suffix(".json")
            )
            subprocess.run(
                ["node", "scan.mjs", system],
                cwd=root,
                env=env,
                check=True,
            )
        with subprocess.Popen(
            ["node", "serve.mjs"],
            cwd=root,
            env=env,
            text=True,
            stdout=subprocess.PIPE,
        ) as server:
            try:
                browser = pw.chromium.launch(
                    channel="chrome",
                    args=["--enable-unsafe-swiftshader"],
                )
                url = server.stdout.readline().split()[-1]
                page = browser.new_page()
                page.add_init_script(DIGEST_HOOK)
                test_library(page, url)
                test_damaged_and_failed_removal(page, url)
                test_failed_add_and_replace_preserve_state(page, url)
                test_storage_unavailable(browser, url)
                page.close()
                page = browser.new_page()
                page.add_init_script(DIGEST_HOOK)
                test_launch_and_session_overrides(page, url)
                page.close()
                page = browser.new_page()
                page.add_init_script(DIGEST_HOOK)
                test_managed_options_override_saved_puae(page, url)
                page.close()
            finally:
                server.terminate()


if __name__ == "__main__":
    main()