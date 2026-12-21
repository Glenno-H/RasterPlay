"""Exercise discovery from RasterPlay's library at mobile and desktop widths."""
from base64 import b64decode
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from collections_browser import host


def verify(page, url):
    failures = []
    page.on("pageerror", lambda error: failures.append(str(error)))
    page.set_default_timeout(7000)
    screen = "b" * 64

    def attach_screen(route):
        response = route.fetch()
        data = response.json()
        if data.get("item", {}).get("title") == "Quiet Hills":
            data["item"]["art"] = {"screen": screen}
        route.fulfill(response=response, json=data)

    page.route("**/api/discover?action=details&**", attach_screen)
    page.route("**/api/cpc/art/" + screen, lambda route: route.fulfill(
        content_type="image/gif",
        body=b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
    ))
    page.add_init_script("""document.addEventListener('gameextras', event => {
        event.detail.body.dataset.gameExtrasTest = event.detail.item.title;
    });""")
    page.goto(url)
    page.get_by_role("button", name="Discover", exact=True).click()
    panel = page.locator("#discover-dialog")
    expect(panel.get_by_text("1–3 of 3 games")).to_be_visible()
    panel.get_by_label("Region").select_option(label="Japan")
    expect(panel.get_by_text("1–2 of 2 games")).to_be_visible()
    panel.get_by_label("Smart collection name").fill("Japan releases")
    panel.get_by_role("button", name="Save smart collection").click()
    panel.get_by_role("button", name="Clear filters").click()
    expect(panel.get_by_text("1–3 of 3 games")).to_be_visible()
    panel.get_by_label("Saved collections").select_option(label="Japan releases")
    expect(panel.get_by_text("1–2 of 2 games")).to_be_visible()

    panel.get_by_role("button", name="Surprise me", exact=True).click()
    panel.get_by_label("System").select_option("snes")
    panel.get_by_role("button", name="Pick a game").click()
    expect(panel.get_by_role("button", name="Field Test", exact=True)).to_be_visible()

    panel.get_by_role("button", name="Museum timeline").click()
    panel.get_by_role("button", name="Clear filters").click()
    panel.get_by_label("Release year").select_option("1992")
    panel.get_by_role("button", name="Quiet Hills", exact=True).click()
    expect(panel.locator(".discover-content")).to_have_attribute("data-game-extras-test", "Quiet Hills")
    panel.get_by_label("Your rating").select_option("4")
    panel.get_by_label("Your review").fill("Easy to pick up.")
    panel.get_by_role("button", name="Save review").click()
    expect(panel.get_by_text("Saved to this player profile.")).to_be_visible()
    with page.expect_download() as download_event:
        panel.get_by_role("link", name="Download this game’s metadata").click()
    assert download_event.value.suggested_filename == "game-metadata.json"
    panel.get_by_role("button", name="Add to comparison").click()
    panel.get_by_role("button", name="Compare", exact=True).click()
    expect(panel.get_by_role("button", name="Remove Quiet Hills")).to_be_visible()
    screenshot = panel.get_by_role("img", name="Screenshot for Quiet Hills")
    expect(screenshot).to_have_js_property("naturalWidth", 1)

    panel.get_by_role("button", name="Discover", exact=True).click()
    panel.get_by_label("Release year").select_option("1994")
    panel.get_by_role("button", name="Star Drive", exact=True).click()
    expect(panel.get_by_role("heading", name="Versions (2)")).to_be_visible()
    vote = panel.get_by_label("Vote for Star Drive (1994) (Japan).dsk", exact=True)
    vote.select_option("5")
    expect(panel.get_by_text("Your highest-rated version is Star Drive (1994) (Japan).dsk.")).to_be_visible()
    panel.get_by_text("Look up metadata on Wikidata").click()
    panel.get_by_role("button", name="Search Wikidata").click()
    expect(panel.get_by_text("Sign into library management to import metadata.")).to_be_visible()
    for width in (320, 390, 1440):
        page.set_viewport_size({"width": width, "height": 800})
        assert panel.evaluate("el => el.scrollWidth <= el.clientWidth"), width
        assert panel.locator(".discover-content").evaluate("el => el.scrollWidth <= el.clientWidth"), width
    page.keyboard.press("Escape")
    expect(panel).not_to_be_visible()
    page.goto(url)
    page.get_by_role("button", name="Details for Quiet Hills (1992) (Europe).dsk", exact=True).click()
    expect(panel.get_by_label("Your review")).to_have_value("Easy to pick up.")
    panel.get_by_role("button", name="Play", exact=True).click()
    expect(page.locator("#session")).to_be_visible()
    page.locator("#exit").click()
    page.get_by_role("button", name="Details for Quiet Hills (1992) (Europe).dsk", exact=True).click()
    expect(panel.get_by_text("1 session ·", exact=False)).to_be_visible()
    panel.get_by_role("button", name="Discover", exact=True).click()
    panel.get_by_role("button", name="Museum timeline").click()
    panel.get_by_role("button", name="Hardware releases").click()
    expect(panel.get_by_role("heading", name="1984")).to_be_visible()
    panel.get_by_role("button", name="Amstrad CPC 464").click()
    expect(panel.get_by_label("System")).to_have_value("cpc")
    panel.get_by_label("Players").select_option("4")
    expect(panel.get_by_text("No games match these filters.")).to_be_visible()
    panel.get_by_role("button", name="Clear filters").click()
    panel.get_by_label("Theme").select_option("childhood")
    expect(panel.get_by_text("Choose the decade you want to revisit.")).to_be_visible()
    panel.get_by_label("Decade").select_option("1990")
    expect(panel.get_by_text("1–3 of 3 games")).to_be_visible()
    panel.get_by_role("button", name="Surprise me", exact=True).click()
    panel.get_by_label("Theme").select_option("new")
    panel.get_by_role("button", name="Pick a game").click()
    expect(panel.get_by_role("button", name="Field Test", exact=True)).to_be_visible()
    assert not failures, failures


if __name__ == "__main__":
    with TemporaryDirectory() as folder, host(folder) as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        verify(browser.new_page(viewport={"width": 1440, "height": 820}), url)
    print("Discovery filters, surprise, timeline, reviews, comparison, votes, lookup access and mobile fit passed.")
