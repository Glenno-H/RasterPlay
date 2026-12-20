"""Boot a synthetic Amiga disk in Replay with no NAS or external firmware."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
from playwright.sync_api import expect, sync_playwright
from browser import root, disk, eventually


def boot_disk():
    # A checksum-valid bootblock which continually writes magenta to COLOR00.
    image = bytearray(901120)
    code = [0x444F5300, 0, 880, 0x33FC0F0F, 0x00DFF180, 0x60F60000]
    checksum = sum(code)
    code[1] = ~(checksum + (checksum >> 32)) & 0xFFFFFFFF
    for index, word in enumerate(code):
        image[index*4:index*4+4] = word.to_bytes(4, "big")
    return image


def test(page, url):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    # Keep the long-scroll and game-launch assertions on the established list.
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    rows = page.locator("#results li")
    expect(page.locator("#summary")).to_have_text("401 results")
    page.evaluate("window.scrollTo(0,document.documentElement.scrollHeight)")
    row = rows.filter(has_text="Z Test")
    expect(row).to_be_in_viewport()
    assert rows.count() <= 96
    row.locator(".favourite").click()
    position = row.bounding_box()["y"]
    row.locator(".play").click()
    page.locator("iframe").wait_for(timeout=10000)
    page.locator('#status[hidden],#error:not([hidden])').first.wait_for(state="attached", timeout=35000)
    assert not page.is_visible("#error"), page.inner_text("#error")
    picker = page.get_by_label("Change Amiga disk")
    expect(picker).to_be_visible()
    print("Player started with multi-disk set")
    eventually(page, lambda im: im.getpixel((im.width//2, 3*im.height//4)) == (255,0,255), seconds=65)
    print("Amiga bootblock ran")
    page.locator("#compatibility summary").click()
    expect(page.locator("#compatibility summary")).to_contain_text("AROS")
    page.locator("#rom").set_input_files({"name":"kick34005.A500", "mimeType":"application/octet-stream", "buffer":bytes(262144)})
    expect(page.locator("#rom-error")).to_be_visible()
    expect(page.locator("#aros")).to_be_hidden()
    page.locator("#compatibility summary").click()
    picker.select_option("1")
    expect(picker).to_have_value("1")
    page.wait_for_timeout(800)
    picker.select_option("0")
    expect(picker).to_have_value("0")
    with page.expect_popup() as popup:
        page.click(".game-settings")
    settings = popup.value
    expect(settings.locator("dialog")).to_contain_text("Z Test")
    settings.select_option("dialog [name=model]", "A600")
    settings.select_option("dialog [name=chip]", "4")
    settings.click("dialog .primary")
    expect(settings.locator("dialog")).to_be_hidden()
    settings.close()
    expect(page.locator("#compatibility summary")).not_to_contain_text("A600")
    page.click("#reset")
    expect(page.locator("#compatibility summary")).to_contain_text("A600 · 2 MB Chip RAM")
    expect(picker).to_be_visible(timeout=35000)
    print("Per-game preferences applied on restart")
    page.click("#exit")
    expect(row.locator(".play")).to_be_focused()
    page.wait_for_timeout(350)
    assert abs(row.bounding_box()["y"] - position) < 2
    page.click("#top")
    page.click('[data-filter="all"]')
    expect(page.locator("#summary")).to_have_text("402 results")
    page.click('[data-filter="favourites"]')
    expect(rows).to_have_count(1)
    page.click('[data-system="cpc"]')
    expect(page.locator("#summary")).to_have_text("0 results")
    page.click('[data-system="amiga"]')
    expect(rows).to_have_count(1)
    assert not errors, errors
    print("Disk picker, scroll restoration and independent favourites passed")


with TemporaryDirectory() as folder, sync_playwright() as pw:
    env = dict(os.environ, PORT='0')
    for system in ("amiga","cpc"):
        source = Path(folder) / system
        source.mkdir()
        if system == "amiga":
            for i in range(400):
                (source / f"Game {i}.adf").touch()
            for n in (1, 2):
                (source / f"Z Test (Disk {n} of 2).adf").write_bytes(boot_disk())
        else:
            (source / "Demo.dsk").write_bytes(disk)
        env["REPLAY_" + system.upper() + "_DIR"] = str(source)
        env["REPLAY_" + system.upper() + "_INDEX"] = str(source.with_suffix(".json"))
        subprocess.run(["node","scan.mjs",system],cwd=root,env=env,check=True)
    with subprocess.Popen(["node","serve.mjs"],cwd=root,env=env,text=True,stdout=subprocess.PIPE) as server:
        try:
            b=pw.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
            test(b.new_page(viewport={"width":980,"height":760}),server.stdout.readline().split()[-1])
        finally:
            server.terminate()
