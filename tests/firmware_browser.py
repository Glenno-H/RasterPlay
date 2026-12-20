"""Check local BIOS import, persistence and removal with synthetic bytes."""

import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def test_firmware(browser, url):
    page = browser.new_page(viewport={"width": 320, "height": 700})
    errors = []
    requests = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append((request.method, request.url)))
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-other"]')
    page.get_by_role("link", name="Manage BIOS files").click()
    expect(page.get_by_role("heading", name="BIOS files")).to_be_visible()
    info = page.evaluate("""async () => {
      const { emulatorSystems } = await import('/systems.mjs');
      return [...emulatorSystems.values()].find(info =>
        info.bios?.filter(spec => !spec.optional).length > 1);
    }""")
    assert info, "Expected a registered system with multiple required BIOS files"
    required = [item for item in info["bios"] if not item.get("optional")]
    first = required[0]

    lookup = """async info => {
      const { firmwareFor } = await import('/firmware.mjs');
      try {
        return (await firmwareFor(info)).map(([name, bytes]) => [name, bytes.length, bytes[0]]);
      } catch (error) {
        return error.message;
      }
    }"""
    assert first["name"] in page.evaluate(lookup, info)
    assert "Settings" in page.evaluate(lookup, info)

    def row(spec):
        return page.locator("#firmware-library .setting").filter(
            has=page.get_by_role("heading", name=spec["name"], exact=True)
        )

    def select(spec, name, data):
        row(spec).locator("input").set_input_files(
            {"name": name, "mimeType": "application/octet-stream", "buffer": data}
        )

    select(first, "wrong.file", bytes(first["sizes"][0]))
    expect(page.locator("#toast")).to_contain_text("Choose the file named")
    select(first, first["name"], b"invalid size")
    expect(page.locator("#toast")).to_contain_text("must be")
    expect(row(first)).to_contain_text("Not added")

    expected = []
    for index, spec in enumerate(required):
        size = spec["sizes"][0]
        select(spec, spec["name"].upper(), b"B" + bytes(size - 1))
        expect(row(spec)).to_contain_text("Installed")
        expected.append([spec["name"], size, ord("B")])
        if index + 1 < len(required):
            assert required[index + 1]["name"] in page.evaluate(lookup, info)
    page.reload()
    expect(row(first)).to_contain_text("Installed")
    assert page.evaluate(lookup, info) == expected
    assert page.evaluate(lookup, {"name": "Another system", "bios": [first]}) == expected[:1]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    select(first, first["name"], b"invalid replacement")
    expect(page.locator("#toast")).to_contain_text("must be")
    assert page.evaluate(lookup, info) == expected
    row(first).get_by_role("button", name=f"Remove {first['name']}").click()
    expect(row(first)).to_contain_text("Not added")
    assert first["name"] in page.evaluate(lookup, info)
    assert page.evaluate(lookup, {"name": "Optional firmware", "bios": [{**first, "optional": True}]}) == []

    regional = page.evaluate("""async () => {
      const { emulatorSystems } = await import('/systems.mjs');
      return [...emulatorSystems.values()].find(info => info.regionBios);
    }""")
    assert regional, "Expected a registered system with regional BIOS alternatives"
    regional_file = regional["bios"][0]
    expect(row(regional_file)).to_contain_text("One regional BIOS required")
    assert "needs a regional BIOS" in page.evaluate(lookup, regional)
    regional_size = regional_file["sizes"][0]
    select(regional_file, regional_file["name"], b"R" + bytes(regional_size - 1))
    expect(row(regional_file)).to_contain_text("Installed")
    assert page.evaluate(lookup, regional) == [[regional_file["name"], regional_size, ord("R")]]

    origin = urlsplit(url).netloc
    assert all(method == "GET" and urlsplit(address).netloc == origin for method, address in requests), requests
    assert not errors, errors
    page.close()

    page = browser.new_page()
    page.add_init_script("Object.defineProperty(window, 'indexedDB', { value: undefined });")
    page.goto(url + "settings#firmware")
    expect(page.locator("#firmware-library")).to_contain_text("Check that site data is enabled")
    assert "Check that site data is enabled" in page.evaluate(lookup, info)
    assert page.evaluate(lookup, {"name": "No firmware"}) == []
    page.close()
    print("Local BIOS validation, persistence, sharing, removal and storage failures passed")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    env["PORT"] = "0"
    with sync_playwright() as pw, subprocess.Popen(
        ["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE
    ) as server:
        try:
            url = server.stdout.readline().split()[-1]
            browser = pw.chromium.launch(channel="chrome")
            test_firmware(browser, url)
        finally:
            server.terminate()
