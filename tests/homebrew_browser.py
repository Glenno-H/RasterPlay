"""Play the original homebrew disks in the CPC player with Chrome and Playwright."""

from argparse import ArgumentParser
import os
import subprocess

from playwright.sync_api import sync_playwright

from browser import cyan, eventually, root, sample, yellow


def white(r, g, b):
    return min(r, g, b) > 175


def orange(r, g, b):
    return r > 160 and 45 < g < 180 and b < 70


def cell(column, row):
    """Return a CPC MODE 1 character cell in screenshot coordinates."""
    left = 0.083 + (column - 1) * 0.02075
    top = 0.138 + (row - 1) * 0.030
    return left, top, left + 0.02075, top + 0.030


def marker(img, column, row, color):
    return len(sample(img, cell(column, row), color)) > 20


def start(page, disk, title_color):
    page.locator("#disk").set_input_files(root / "demo" / disk)
    page.locator("#status[hidden],#error:not([hidden])").first.wait_for(
        state="attached", timeout=35000
    )
    assert not page.locator("#error").is_visible(), page.inner_text("#error")
    eventually(
        page,
        lambda img: len(sample(img, (.25, .305, .78, .36), title_color)) > 100
        and len(sample(img, (.3, .735, .7, .78), yellow)) > 100,
    )
    page.keyboard.press("Space", delay=200)


def signal_shift(page):
    start(page, "signal.dsk", cyan)
    ready = eventually(page, lambda img: marker(img, 21, 21, white))
    score_zero = sample(ready, cell(11, 2), white)
    assert score_zero
    match = eventually(
        page, lambda img: len(sample(img, (.64, .255, .67, .50), yellow)) > 20
    )
    score_one = sample(match, cell(11, 2), white)
    assert score_one and score_one != score_zero
    page.keyboard.press("ArrowRight", delay=200)
    eventually(page, lambda img: marker(img, 28, 21, white))
    eventually(
        page,
        lambda img: marker(img, 28, 21, white)
        and sample(img, cell(11, 2), white) not in ([], score_one),
    )
    page.keyboard.press("ArrowLeft", delay=200)
    eventually(page, lambda img: marker(img, 21, 21, white))
    print("Signal Shift booted, tuned both ways and received two signals", flush=True)


def moon_moth(page):
    start(page, "moth.dsk", orange)
    ready = eventually(
        page,
        lambda img: marker(img, 8, 12, white) and marker(img, 10, 12, yellow),
    )
    score_zero = sample(ready, cell(10, 2), white)
    assert score_zero
    page.keyboard.press("ArrowRight", delay=460)
    moved = eventually(
        page,
        lambda img: len(sample(img, (.27, .47, .37, .50), white)) > 20
        and not marker(img, 10, 12, yellow),
    )
    score_one = sample(moved, cell(10, 2), white)
    assert score_one and score_one != score_zero
    page.keyboard.press("ArrowDown", delay=340)
    eventually(
        page, lambda img: len(sample(img, (.27, .51, .37, .68), white)) > 20
    )
    print("Moon Moth booted, flew across both axes and collected nectar", flush=True)


def check(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", args=["--enable-unsafe-swiftshader"]
        )
        for play in (signal_shift, moon_moth):
            page = browser.new_page(viewport={"width": 980, "height": 800})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            response = page.goto(url)
            assert response is None or response.ok
            play(page)
            assert not errors, errors
            page.close()


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--url", help="Use an existing RasterPlay server or portable page")
    args = parser.parse_args()
    if args.url:
        check(args.url)
    else:
        with subprocess.Popen(
            ["node", "serve.mjs"], cwd=root, env={**os.environ, "PORT": "0"},
            stdout=subprocess.PIPE, text=True,
        ) as server:
            try:
                line = server.stdout.readline()
                if not line:
                    raise RuntimeError("RasterPlay server exited before listening")
                check(line.split()[-1])
            finally:
                server.terminate()
