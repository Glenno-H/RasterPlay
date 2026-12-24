"""Verify Settings artwork downloads and manual selections against a stub API."""

from base64 import b64decode
import os
import subprocess
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from browser import root


GAME = "a" * 32
COVER = "b" * 64
PREVIEW = b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")
PROVIDERS = [
    {"id": "retro", "name": "Retro catalogue", "systems": ["cpc", "amiga"],
     "kinds": ["cover", "screen", "title", "logo"]},
    {"id": "amiga", "name": "Amiga catalogue", "systems": ["amiga"],
     "kinds": ["cover", "screen"]},
]


def test(page, url):
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(7000)
    mode, job, manual = "enabled", None, False
    status_checks = 0

    def serve_api(route):
        nonlocal job, manual, status_checks
        parsed = urlsplit(route.request.url)
        path = parsed.path
        if path == "/api/systems":
            return route.fulfill(json=["cpc", "amiga"])
        if path.endswith("/summary"):
            return route.fulfill(json={
                "files": 15,
                "artwork": {"matched": int(manual), "covers": int(manual), "screens": 0, "titles": 2, "logos": 3},
            })
        if path == "/api/amiga":
            params = parse_qs(parsed.query)
            assert params.get("ids") == [GAME] or params.get("q") == ["Example"]
            return route.fulfill(json={
                "total": 1,
                "items": [{"id": GAME, "name": "Example <Game>", "playable": True,
                           "art": {"cover": COVER} if manual else {},
                           "manual": ["cover"] if manual else []}],
            })
        if path.startswith("/api/artwork/preview/") or path.endswith("/art/" + COVER):
            return route.fulfill(body=PREVIEW, content_type="image/gif")
        if not path.startswith("/api/artwork/"):
            return route.continue_()

        action = path.rsplit("/", 1)[1]
        if action == "status":
            status_checks += 1
            if mode == "unavailable":
                return route.fulfill(status=503)
        else:
            assert route.request.method == "POST"
            assert route.request.headers["x-rasterplay"] == "1"
            if action == "upload":
                requests.append((action, {key: value[0] for key, value in parse_qs(parsed.query).items()},
                                 route.request.headers["content-type"], len(route.request.post_data_buffer)))
                manual = True
                return route.fulfill(json={"ok": True, "games": 3})
            data = route.request.post_data_json
            requests.append((action, data))
            if action == "start":
                systems = ["cpc", "amiga"] if data["system"] == "all" else [data["system"]]
                job = {"id": "job-1", "state": "running", "systems": systems,
                       "provider": data["provider"], "kinds": data["kinds"], "system": "amiga",
                       "processed": 2, "total": 15, "downloaded": 1, "matched": 1, "failed": 1}
            if action in ("pause", "resume", "cancel"):
                assert data == {"id": "job-1"}
                job["state"] = {"pause": "paused", "resume": "running", "cancel": "cancelled"}[action]
                job["message"] = "Provider rate limit reached." if action == "pause" else ""
            if action == "search":
                return route.fulfill(json={"items": [{
                    "id": "cover-1", "name": "Example <Game> (Europe)",
                    "provider": "retro", "kind": "cover", "preview": "/api/artwork/preview/cover-1",
                }]})
            if action in ("apply", "clear"):
                manual = action == "apply"
                return route.fulfill(json={"ok": True, "games": 3 if data.get("versions") else 1})
        return route.fulfill(json={
            "enabled": mode == "enabled", "providers": PROVIDERS, "job": job,
            "reason": "Artwork downloads are disabled on this server.",
            "bytes": 2 * 1048576, "limit": 10 * 1048576,
        })

    page.route("**/api/**", serve_api)
    page.goto(url + "settings#art")

    def go(section):
        page.locator(f'nav [href="#{section}"]').click()
        expect(page.locator(f'nav [href="#{section}"]')).to_have_attribute("aria-current", "page")

    manager = page.locator("#art-manager")
    download = manager.locator("form")
    picker = page.locator("#art-correction")
    start = download.get_by_role("button", name="Download missing artwork")
    expect(start).to_be_enabled()
    expect(manager).to_contain_text("continue when you leave")
    expect(manager).to_contain_text("2 MiB of 10 MiB")
    expect(download.locator("[name=system]")).to_have_value("all")
    expect(download.locator("[name=provider]")).to_have_value("all")
    download.locator("[name=system]").select_option("cpc")
    expect(download.locator("[name=provider] option")).to_have_count(2)
    download.locator("[name=system]").select_option("amiga")
    download.locator("[name=provider]").select_option("amiga")
    expect(download.get_by_label("Logo", exact=True)).to_be_disabled()
    download.get_by_label("Screenshot", exact=True).uncheck()
    download.get_by_label("Cover", exact=True).uncheck()
    expect(start).to_be_disabled()
    download.get_by_label("Cover", exact=True).check()
    start.click()
    expect(manager).to_contain_text("2 of 15 games checked")
    expect(manager).to_contain_text("1 error")
    assert requests[0] == ("start", {"system": "amiga", "provider": "amiga", "kinds": ["cover"]})

    job["processed"], job["downloaded"], job["matched"] = 6, 4, 4
    expect(manager).to_contain_text("6 of 15 games checked")
    expect(manager).to_contain_text("4 images downloaded")
    manager.get_by_role("button", name="Pause").click()
    expect(manager).to_contain_text("Provider rate limit reached.")
    expect(manager.get_by_role("button", name="Resume")).to_be_enabled()
    go("appearance")
    checks = status_checks
    page.wait_for_timeout(1350)
    assert status_checks == checks
    go("art")
    expect(manager.get_by_role("heading", name="Download paused")).to_be_visible()
    manager.get_by_role("button", name="Resume").click()
    expect(manager.get_by_role("heading", name="Downloading artwork")).to_be_visible()
    manager.get_by_role("button", name="Cancel download").click()
    expect(manager.get_by_role("heading", name="Download cancelled")).to_be_visible()
    expect(start).to_be_enabled()
    start.click()
    expect(manager.get_by_role("heading", name="Downloading artwork")).to_be_visible()
    assert requests[-1][1]["system"] == "all"
    assert requests[-1][1]["provider"] == "all"
    job.update(state="completed", processed=15, message="Some games have no catalogue match.")
    expect(manager.get_by_role("heading", name="Download complete")).to_be_visible()
    expect(manager).to_contain_text("Some games have no catalogue match.")

    page.select_option("[name=artSystem]", "amiga")
    page.locator("#query").fill("Example")
    page.locator("#find").get_by_role("button").click()
    expect(page.locator("#results")).to_contain_text("Example <Game>")
    expect(page.locator("#results")).to_contain_text("No cached images")
    page.get_by_role("button", name="Manage artwork").click()
    expect(picker.get_by_role("heading")).to_have_text("Example <Game>")
    expect(picker.get_by_label("Game title")).to_have_value("Example <Game>")
    picker.get_by_role("button", name="Search artwork").click()
    preview = picker.get_by_role("img", name="Cover preview")
    expect(preview).to_have_attribute("src", "/api/artwork/preview/cover-1")
    preview.scroll_into_view_if_needed()
    page.wait_for_function("document.querySelector('.art-preview img').naturalWidth > 0")
    picker.get_by_role("button", name="Use artwork for Example <Game> (Europe)").click()
    expect(picker).to_contain_text("Artwork saved for 3 versions.")
    expect(picker.get_by_role("img", name="Current artwork")).to_have_attribute("src", "/api/amiga/art/" + COVER)
    expect(page.locator("#results")).to_contain_text("Cover · Manual")
    expect(page.locator("#art-coverage")).to_contain_text("1 cover")
    expect(page.locator("#art-coverage")).to_contain_text("2 title screens")
    assert requests[-2:] == [
        ("search", {"system": "amiga", "provider": "all", "kind": "cover", "q": "Example <Game>"}),
        ("apply", {"system": "amiga", "game": GAME, "kind": "cover", "versions": True, "provider": "retro", "id": "cover-1"}),
    ]
    picker.get_by_label("Change every version of this game").uncheck()
    picker.get_by_role("button", name="Clear manual selection").click()
    expect(picker).to_contain_text("Manual selection cleared.")
    expect(picker.get_by_role("img", name="Current artwork")).to_be_hidden()
    expect(page.locator("#results")).to_contain_text("No cached images")
    assert requests[-1] == ("clear", {"system": "amiga", "game": GAME, "kind": "cover"})

    web = picker.get_by_role("link", name="Find pictures on the web")
    query = parse_qs(urlsplit(web.get_attribute("href")).query)["q"][0]
    assert query == "Example <Game> Amiga box art", query
    assert web.get_attribute("rel") == "noopener noreferrer"
    small = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
    picker.locator("input[type=file]").set_input_files({"name": "mine.png", "mimeType": "image/png", "buffer": small})
    expect(picker).to_contain_text("Artwork saved for 3 versions.")
    target = {"system": "amiga", "game": GAME, "kind": "cover"}
    assert requests[-1] == ("upload", target, "image/png", len(small)), requests[-1]
    picker.get_by_label("Change every version of this game").check()
    # Paste a picture that is too wide. The browser shrinks it before sending.
    page.evaluate("""async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 2400; canvas.height = 600;
        canvas.getContext('2d').fillRect(0, 0, 900, 600);
        const blob = await new Promise(done => canvas.toBlob(done));
        const data = new DataTransfer();
        data.items.add(new File([blob], 'wide.png', {type: 'image/png'}));
        document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true}));
    }""")
    for _ in range(50):
        if requests[-1][0] == "upload" and requests[-1][2] == "image/webp":
            break
        page.wait_for_timeout(100)
    assert requests[-1][:3] == ("upload", {**target, "versions": "1"}, "image/webp"), requests[-1]
    count = len(requests)
    picker.locator("input[type=file]").set_input_files({"name": "x.png", "mimeType": "image/png", "buffer": b"text"})
    expect(picker.get_by_role("alert")).to_contain_text("Choose a PNG, JPEG, WebP or GIF")
    assert len(requests) == count
    picker.get_by_role("button", name="Close").click()
    expect(picker).to_be_hidden()
    expect(page.get_by_role("button", name="Manage artwork")).to_be_focused()

    # A game's details page links straight to its pictures.
    page.goto(url + "settings#art/amiga/" + GAME)
    expect(picker.get_by_role("heading")).to_have_text("Example <Game>")
    page.locator(f'nav [href="#art"]').click()
    expect(picker).to_be_hidden()

    page.set_viewport_size({"width": 320, "height": 700})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    mode, job = "disabled", None
    page.reload()
    expect(manager).to_contain_text("disabled on this server")
    expect(start).to_be_hidden()
    expect(page.locator("#query")).to_be_visible()

    mode = "unavailable"
    page.reload()
    expect(manager).to_contain_text("artwork service is unavailable")
    mode = "enabled"
    manager.get_by_role("button", name="Retry connection").click()
    expect(start).to_be_enabled()
    assert not errors, errors
    print("Artwork download progress, navigation, manual selections and disabled/offline states passed")


if __name__ == "__main__":
    env = {key: value for key, value in os.environ.items() if not key.startswith("REPLAY_")}
    env["PORT"] = "0"
    with sync_playwright() as pw, subprocess.Popen(
        ["node", "serve.mjs"], cwd=root, env=env, text=True, stdout=subprocess.PIPE,
    ) as server:
        try:
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
            test(browser.new_page(), server.stdout.readline().split()[-1])
        finally:
            server.terminate()
