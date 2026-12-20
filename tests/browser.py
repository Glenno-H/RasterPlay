"""Check the live CPC display and keyboard with Chrome, Playwright and Pillow."""
from io import BytesIO
from argparse import ArgumentParser
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit
import json
import os
import subprocess

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
disk = (root / "demo/replay.dsk").read_bytes()


def pixels(page):
    raw = page.locator("#screen").screenshot()
    return Image.open(BytesIO(raw)).convert("RGB")


def sample(img, box, match):
    w,h = img.size
    x1,y1,x2,y2 = box
    return [x/w for y in range(int(y1*h),int(y2*h))
            for x in range(int(x1*w),int(x2*w)) if match(*img.getpixel((x,y)))]


def cyan(r,g,b):
    return r < 70 and g > 160 and b > 160


def yellow(r,g,b):
    return r > 170 and g > 170 and b < 80


def catcher(img):
    xs = sample(img, (.06,.77,.94,.797), cyan)
    return sum(xs)/len(xs) if xs else -1


def eventually(page, predicate, seconds=12):
    deadline = monotonic()+seconds
    while monotonic()<deadline:
        img = pixels(page)
        if predicate(img):
            return img
        page.wait_for_timeout(120)
    raise AssertionError(f"Missing game state: {predicate}")


def title(page):
    page.locator('#status[hidden],#error:not([hidden])').first.wait_for(state="attached",timeout=35000)
    assert not page.locator('#error').is_visible(), page.inner_text('#error')
    # The two-tone BASIC title AND yellow start prompt, not just a changing frame.
    eventually(page, lambda img: len(sample(img,(.04,.28,.96,.38),cyan))>1500 and
               len(sample(img,(.2,.74,.8,.82),yellow))>100)


def play_disk(page):
    page.locator('#disk').set_input_files(str(root / 'demo/replay.dsk'))


def test(page, no_library=False):
    assert page.locator('#demo').count() == 0
    if no_library:
        assert not page.locator('#feature').is_visible()
    play_disk(page)
    title(page)
    frame = page.frames[1]
    assert frame.locator('.rvmBar input[type="range"]').input_value() == '0.8'
    assert frame.locator('.rvmBar a').count() == 5
    hd_video_icon = frame.locator('.rvmBar a').nth(2).inner_html()
    print("Test disk mounted and title rendered",flush=True)
    page.keyboard.press('Space',delay=240)
    eventually(page,lambda img:.44 < catcher(img) < .54)
    # The opening star is centred. Once caught, SCORE 10 adds a second digit.
    eventually(page,lambda img:len(sample(img,(.274,.165,.289,.198),
                                          lambda r,g,b:min(r,g,b)>180))>8)
    print("Space launched gameplay and first star scored",flush=True)
    page.keyboard.press('ArrowRight',delay=450)
    right=catcher(eventually(page,lambda img:catcher(img)>.54))
    page.keyboard.press('ArrowLeft',delay=460)
    eventually(page,lambda img:.05<catcher(img)<right-.02)
    print("Catcher moved in both directions",flush=True)
    page.click('#reset')
    title(page)
    page.click('#exit')
    picker=page.locator('#disk')
    picker.set_input_files(dict(name='invalid.dsk',mimeType='application/octet-stream',buffer=b'bad'))
    page.locator('#error').wait_for()
    assert not page.locator('iframe').count()
    # Synthetic disks only. Keep the test disk's ASCII BASIC payload, but check
    # that a dated header and companion binaries don't stall automatic start.
    for name in [b'-URIDIUMBAS', b'ULTIMA  BAS']:
        renamed=bytearray(disk)
        renamed[:48] = b'MV - CPCEMU / 29 Jan 97 21:47'.ljust(48, b'\0')
        renamed[513:524]=name
        if name.startswith(b'-'):
            for n in (1, 2):
                start = 512 + 32*n
                renamed[start:start+32] = (b'\0URIDIUM' + str(n).encode() + b'BIN').ljust(32, b'\0')
        picker.set_input_files(dict(name='local.dsk',mimeType='application/octet-stream',buffer=bytes(renamed)))
        title(page)
        page.click('#exit')
        if name.startswith(b'-'):
            assert page.locator('#program').input_value() == '-URIDIUM.BAS'
            assert 'URIDIUM2.BIN' in page.locator('#program').inner_text()
        print('Local disk loaded with directory name',name,flush=True)
    assert page.locator('iframe').count()==0
    return hd_video_icon


def player_settings(page, hd_video_icon):
    play_disk(page)
    title(page)
    frame = page.frames[1]
    volume = frame.locator('.rvmBar input[type="range"]')
    assert volume.input_value() == '0.35'
    assert not volume.is_visible()
    anchors = frame.locator('.rvmBar a')
    assert anchors.count() == 4
    assert anchors.evaluate_all('(els) => els.filter((el) => el.offsetParent).length') == 2
    assert anchors.nth(1).inner_html() != hd_video_icon
    messages = frame.evaluate('() => window.__workerMessages')
    assert {'msg': 'frames', 'n': 240} in messages, messages
    assert {'msg': 'toFrame', 'n': 600} in messages, messages
    print('CPC volume, toolbar and advanced timing preferences applied', flush=True)

    tv = pixels(page)
    anchors.nth(1).evaluate('(a) => a.click()')
    assert anchors.nth(1).inner_html() == hd_video_icon

    def switched_to_hd(img):
        difference = ImageStat.Stat(ImageChops.difference(tv, img)).mean
        return sum(difference) / len(difference) > 5

    eventually(page, switched_to_hd)
    print('CPC Sharp/CRT-TV picture preference applied', flush=True)
    page.click('#exit')
    assert page.locator('iframe').count() == 0


worker_hook = """
(() => {
  const OriginalWorker = window.Worker;
  window.__workerMessages = [];
  window.Worker = class extends OriginalWorker {
    postMessage(message, ...args) {
      if (message && (message.msg === 'frames' || message.msg === 'toFrame'))
        window.__workerMessages.push({msg: message.msg, n: message.n});
      return super.postMessage(message, ...args);
    }
  };
})();
"""


def check(url, offline=False, no_library=False):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        try:
            page = browser.new_page(viewport={'width': 980, 'height': 800}, offline=offline)
            errors = []
            requests = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('request', lambda request: requests.append(request.url))
            response = page.goto(url)
            if response:
                assert response.ok, response.status
            assert page.evaluate("window.isSecureContext")
            hd_video_icon = test(page, no_library=no_library)
            assert not errors, errors
            origin = urlsplit(url).netloc
            external = [
                request for request in requests
                if urlsplit(request).scheme in ('http', 'https')
                and (offline or urlsplit(request).netloc != origin)
            ]
            assert not external, external
            if not offline:
                settings_page = browser.new_page(
                    viewport={'width': 980, 'height': 800}, offline=offline
                )
                settings_errors = []
                settings_requests = []
                settings_page.on(
                    'pageerror', lambda error: settings_errors.append(str(error))
                )
                settings_page.on(
                    'request',
                    lambda request: settings_requests.append(request.url),
                )
                prefs = {
                    'cpcVideoMode': 'tv',
                    'cpcVolume': 35,
                    'cpcShowPause': False,
                    'cpcShowVideo': False,
                    'cpcShowVolume': False,
                    'cpcDelayInitial': 240,
                    'cpcWarpFrames': 600,
                }
                settings_page.add_init_script(
                    "localStorage.setItem('replay.preferences.v1', "
                    + json.dumps(json.dumps(prefs))
                    + ")"
                )
                settings_page.add_init_script(worker_hook)
                response = settings_page.goto(url)
                assert response.ok, response.status
                player_settings(settings_page, hd_video_icon)
                assert not settings_errors, settings_errors
                settings_external = [
                    request for request in settings_requests
                    if urlsplit(request).scheme in ('http', 'https')
                    and urlsplit(request).netloc != origin
                ]
                assert not settings_external, settings_external
                settings_page.close()
        finally:
            browser.close()


if __name__ == '__main__':
    parser = ArgumentParser()
    target = parser.add_mutually_exclusive_group()
    target.add_argument('--offline', action='store_true', help='Test the exported HTML without network access')
    target.add_argument('--url', help='Test the served Replay app at a trusted HTTPS URL')
    args = parser.parse_args()
    if args.offline:
        check((root / 'Replay-CPC.html').as_uri(), offline=True, no_library=True)
    elif args.url:
        if not args.url.startswith('https://'):
            parser.error('--url must use HTTPS')
        check(args.url)
    else:
        with subprocess.Popen(['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': '0'},
                              stdout=subprocess.PIPE, text=True) as server:
            try:
                check(server.stdout.readline().split()[-1], no_library=True)
            finally:
                server.terminate()
