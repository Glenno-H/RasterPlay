"""Exercise the library in Chrome using only temporary local demo media."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from browser import root, disk, title
import os
import subprocess


def padded_demo():
    """Use the original demo to mimic the 45-slot 3D Construction Kit disk."""
    image = bytearray(disk)
    image[:34] = b"EXTENDED CPC DSK File\r\nDisk-Info\r\n"
    image[48] = 45
    image[50:52] = bytes(2)
    image[52:92] = bytes([19]) * 40
    for track in range(40):
        for sector in range(9):
            image[256 + 4864*track + 31 + 8*sector] = 2
    image[513:524] = b"DISC    \xa0  "
    image[544:576] = bytes(32)
    image[545:556] = b"HELPER  BIN"
    return image


def exercise(page, url):
    errors = []
    reads = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda req: reads.append(req.url) if "/api/cpc/disk/" in req.url else None)
    page.goto(url)
    assert page.locator("#demo").count() == 0
    page.click('[data-view="list"]')
    rows = page.locator("#results li")
    expect(rows.first).to_have_attribute("aria-posinset", "1")
    expect(page.locator("#summary")).to_contain_text("402 results")
    assert not page.locator("#next, #previous, #pager").count()
    page.evaluate("window.scrollTo(0,document.documentElement.scrollHeight)")
    expect(rows.last).to_have_attribute("aria-posinset", "402")
    expect(rows.last).to_be_in_viewport()
    assert rows.count() <= 96
    page.evaluate("window.scrollTo(0,0)")
    expect(rows.first).to_have_attribute("aria-posinset", "1")
    expect(rows.first).to_be_in_viewport()
    page.keyboard.press("/")
    search = page.locator("#search")
    expect(search).to_be_focused()
    search.fill("zzmissing")
    expect(page.locator("#summary")).to_have_text("0 results")
    search.fill("tape")
    page.click('[data-filter="all"]')
    expect(rows).to_have_count(1)
    expect(rows.locator(".play")).to_have_count(0)
    expect(rows.locator(".indexed")).to_be_visible()
    search.fill("demo cafe")
    expect(rows).to_have_count(1)
    expect(rows.locator(".name")).to_have_text("Café Demo <b>.DSK")
    rows.locator(".favourite").click()
    page.reload()
    page.click('[data-filter="favourites"]')
    expect(rows).to_have_count(1)
    expect(rows.locator(".favourite")).to_have_attribute("aria-pressed", "true")
    assert not reads
    page.set_viewport_size({"width": 360, "height": 760})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1024, "height": 780})
    rows.locator(".play").click()
    page.locator("iframe").wait_for()
    expect(page.locator("#instructions")).to_contain_text("CPC keyboard · DISC")
    title(page)
    assert len(reads) == 1
    page.click("#exit")
    expect(rows.locator(".play")).to_be_focused()
    rows.locator(".favourite").click()
    expect(page.locator("#summary")).to_have_text("0 results")
    page.click('[data-filter="disks"]')
    search.fill("broken")
    expect(rows).to_have_count(1)
    rows.locator(".play").click()
    expect(page.locator("#error")).to_be_visible()
    assert not errors, errors
    # A CPC-only host predating the combined API remains browsable.
    page.route("**/api/systems", lambda route: route.fulfill(status=404))
    page.route("**/api/games?*", lambda route: route.fulfill(status=404))
    page.reload()
    expect(page.locator("#summary")).to_have_text("402 results")
    search.fill("demo cafe")
    expect(rows).to_have_count(1)
    rows.locator(".favourite").click()
    page.click('[data-filter="favourites"]')
    expect(rows.locator(".name")).to_have_text("Café Demo <b>.DSK")
    print("Library search, scrolling, favourites, disk start, Back, errors and legacy host passed")


with TemporaryDirectory() as folder, sync_playwright() as pw:
    source = Path(folder) / "acpc"
    source.mkdir()
    for n in range(400):
        (source / f"Disk {n}.dsk").touch()
    (source / "Café Demo <b>.DSK").write_bytes(padded_demo())
    (source / "Tape.cdt").touch()
    (source / "Broken.dsk").touch()
    env = dict(os.environ, REPLAY_CPC_DIR=str(source),
               REPLAY_CPC_INDEX=str(source.parent / "index.json"), PORT="0")
    subprocess.run(["node", "scan.mjs"], cwd=root, env=env, check=True)
    with subprocess.Popen(["node", "serve.mjs"], cwd=root, env=env, text=True,
                          stdout=subprocess.PIPE) as server:
        try:
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            exercise(browser.new_page(), server.stdout.readline().split()[-1])
        finally:
            server.terminate()
