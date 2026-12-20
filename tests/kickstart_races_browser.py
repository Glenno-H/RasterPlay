"""Deterministic race, scope and delivery regressions for synthetic Kickstarts.

No real firmware is used. These tests execute the application modules with a
replaceable digest hook and an EmulatorJS delivery stub; they do not claim
real-Kickstart or hard-disk boot coverage.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import base64
import os
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser import root, disk
from kickstart_browser import (
    DIGEST_HOOK,
    EMULATOR_STUB,
    add_rom,
    fixture,
    go,
    install_amiga_stub,
    invalid_fixture,
    rom_id,
    switch_player,
    use_default,
)

GATE_HOOK = r"""
(() => {
  const base = window.__rasterplayTestKickstartDigest;
  window.__rasterplayTestKickstartDigest = (bytes) => {
    const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const gate = window.__digestGate;
    if (!gate) return base(value);
    const id = new TextDecoder().decode(value.slice(128, 168));
    if (id !== gate.id) return base(value);
    window.__digestGate = null;
    window.__digestEntered = true;
    return new Promise((resolve, reject) => {
      window.__releaseDigest = () => {
        const result = gate.fail
          ? Promise.reject(new Error("Synthetic digest failure"))
          : Promise.resolve(base(value));
        // Let the browser test await the gated operation itself, then drain
        // the application's promise continuations rather than sleeping.
        result.then(resolve, reject);
        return result.catch(() => {});
      };
    });
  };
})();
"""

LOCK_GATE_HOOK = r"""
(() => {
  const locks = navigator.locks;
  if (!locks) return;
  const request = locks.request.bind(locks);
  window.__gatedLockReleases = [];
  window.__gatedLockAcquired = 0;
  locks.request = (name, options, callback) => {
    if (name !== "rasterplay-browser-storage-v1")
      return request(name, options, callback);
    if (window.__holdStorageLock) {
      window.__holdStorageLock = false;
      window.__storageLockEntered = true;
      return new Promise((resolve, reject) => {
        window.__releaseStorageLock = () =>
          request(name, options, callback).then(resolve, reject);
      });
    }
    if (!window.__gateStorageLock)
      return request(name, options, callback);
    return new Promise((resolve, reject) => {
      window.__gatedLockReleases.push(() =>
        request(name, options, () => {
          window.__gatedLockAcquired++;
          return callback();
        }).then(resolve, reject)
      );
    });
  };
})();
"""


def fixture_b64(filename):
    return base64.b64encode(fixture(filename)["buffer"]).decode()


def new_page(browser, digest=True):
    page = browser.new_page()
    if digest:
        page.add_init_script(DIGEST_HOOK)
        page.add_init_script(GATE_HOOK)
    return page


def flush_promises(page):
    page.evaluate(
        """async () => {
          for (let i = 0; i < 30; i++) await Promise.resolve();
        }"""
    )


def release_digest(page):
    page.evaluate("window.__releaseDigest()")
    flush_promises(page)


def wait_prefs(page, expected):
    page.wait_for_function(
        """expected => {
          const prefs = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          return Object.entries(expected).every(([key, value]) =>
            prefs[key] === value
          );
        }""",
        arg=expected,
    )


def game_id(page, name):
    return page.evaluate(
        """async name => {
          const response = await fetch(
            '/api/amiga?filter=all&q=' + encodeURIComponent(name)
          );
          const data = await response.json();
          return data.items.find(item =>
          item.name === name || item.name.replace(/[.][^.]+$/, "") === name
        ).id;
        }"""
        ,
        name,
    )


def open_game_settings(page, url, identifier):
    target = url + "settings#amiga/" + identifier
    if page.url == target:
        page.reload()
    else:
        page.goto(target)
    expect(page.locator("dialog")).to_be_visible()
    expect(page.locator("dialog [name=model]")).to_be_visible()


def save_game_settings(page):
    page.click("dialog .primary")
    expect(page.locator("dialog")).to_be_hidden()
    expect(page.locator("#toast")).to_contain_text("Saved for")


def launch_config(page, name):
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    row = page.locator("#results li").filter(has_text=name)
    row.locator(".play").click()
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    return frame_config(page)


def frame_config(page):
    page.wait_for_function(
        """() => {
          const frame = document.querySelector('iframe');
          return frame && frame.contentWindow.lastPlayer;
        }"""
    )
    return page.evaluate(
        """() => {
          const config = document.querySelector('iframe')
            .contentWindow.lastPlayer.config;
          return {
            gameName: config.gameName,
            kickstartFilename: config.kickstartFilename,
            defaultOptions: config.defaultOptions,
            hasKickstart: !!config.kickstart,
            format: config.format,
            gameUrl: config.gameUrl,
          };
        }"""
    )


def test_launch_cancellation_and_picker_tokens(browser, url):
    page = new_page(browser)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick40068.A1200")
    add_rom(page, "kick34005.A500")
    use_default(page, a1200)
    install_amiga_stub(page)
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')

    # Navigation away while firmware validation is paused must not be covered
    # by the older launch when it eventually completes.
    page.evaluate("id => window.__digestGate = { id }", a1200)
    page.locator("#results li").filter(has_text="Plain Game").locator(
        ".play"
    ).click()
    page.wait_for_function("() => window.__digestEntered === true")
    page.click('[data-view="shelf"]')
    release_digest(page)
    expect(page.locator("iframe")).to_have_count(0)
    expect(page.locator("#session")).to_be_hidden()
    expect(page.locator("#home")).to_be_visible()

    # A newer launch owns the session after the older firmware wait finishes.
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    page.evaluate(
        "id => { window.__digestEntered = false; window.__digestGate = { id }; }",
        a1200,
    )
    page.locator("#results li").filter(has_text="Plain Game").locator(
        ".play"
    ).click()
    page.wait_for_function("() => window.__digestEntered === true")
    page.locator("#results li").filter(has_text="Other Game").locator(
        ".play"
    ).click()
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    expect(page.locator("#title")).to_have_text("Other Game")
    release_digest(page)
    expect(page.locator("#title")).to_have_text("Other Game")
    assert frame_config(page)["gameName"]

    # Back invalidates a Restart waiting on firmware.
    page.evaluate(
        "id => { window.__digestEntered = false; window.__digestGate = { id }; }",
        a1200,
    )
    page.click("#reset")
    page.wait_for_function("() => window.__digestEntered === true")
    page.click("#exit")
    release_digest(page)
    expect(page.locator("iframe")).to_have_count(0)
    expect(page.locator("#session")).to_be_hidden()
    expect(page.locator("#home")).to_be_visible()

    # A same-game Restart invalidates stale one-off picker success and error.
    launch_config(page, "Plain Game")
    for failure in (False, True):
        page.evaluate(
            """({ id, failure }) => {
              window.__digestEntered = false;
              window.__digestGate = { id, fail: failure };
            }""",
            {"id": a500, "failure": failure},
        )
        page.locator("#rom").set_input_files(fixture("kick34005.A500"))
        page.wait_for_function("() => window.__digestEntered === true")
        page.click("#reset")
        expect(page.locator("iframe")).to_have_count(1, timeout=10000)
        release_digest(page)
        config = frame_config(page)
        assert config["kickstartFilename"] == "kick40068.A1200", config
        expect(page.locator("#rom-error")).to_be_hidden()

    assert not errors, errors
    page.close()
    print("Launch cancellation, navigation and stale picker tokens passed")


def test_coherent_launch_snapshot_and_per_game_scopes(browser, url):
    context = browser.new_context()
    page = context.new_page()
    settings = context.new_page()
    for target in (page, settings):
        target.add_init_script(DIGEST_HOOK)
        target.add_init_script(GATE_HOOK)
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    settings.goto(url + "settings#emulator")
    settings.click('[data-do="platform-amiga"]')
    add_rom(settings, "kick40068.A1200")
    add_rom(settings, "kick34005.A500")
    use_default(settings, a1200)
    for key, value in (
        ("amigaVideo", "NTSC"),
        ("amigaCpuModel", "68030"),
        ("amigaCpuCompatibility", "exact"),
        ("amigaImmediateBlits", "immediate"),
        ("amigaCollision", "full"),
    ):
        settings.select_option(f"[name={key}]", value)
    wait_prefs(
        settings,
        {
            "amigaKickstart": a1200,
            "amigaVideo": "NTSC",
            "amigaCpuModel": "68030",
            "amigaCpuCompatibility": "exact",
            "amigaImmediateBlits": "immediate",
            "amigaCollision": "full",
        },
    )
    install_amiga_stub(page)
    page.goto(url)
    launch_config(page, "Plain Game")

    # Pause the firmware read in Restart, then change preferences in a second
    # tab. The in-flight launch must use one launch-start snapshot.
    page.evaluate("id => window.__digestGate = { id }", a1200)
    page.click("#reset")
    page.wait_for_function("() => window.__digestEntered === true")
    settings.goto(url + "settings#emulator")
    settings.click('[data-do="platform-amiga"]')
    settings.select_option("[name=amigaKickstart]", a500)
    for key, value in (
        ("amigaVideo", "PAL"),
        ("amigaCpuModel", "68000"),
        ("amigaCpuCompatibility", "normal"),
        ("amigaImmediateBlits", "false"),
        ("amigaCollision", "none"),
    ):
        settings.select_option(f"[name={key}]", value)
    wait_prefs(
        settings,
        {
            "amigaKickstart": a500,
            "amigaVideo": "PAL",
            "amigaCpuModel": "68000",
            "amigaCpuCompatibility": "normal",
            "amigaImmediateBlits": "false",
            "amigaCollision": "none",
        },
    )
    page.evaluate("window.__releaseDigest()")
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    config = frame_config(page)
    assert config["kickstartFilename"] == "kick40068.A1200", config
    assert config["defaultOptions"]["puae_video_standard"] == "NTSC", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68030", config

    page.click("#reset")
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    config = frame_config(page)
    assert config["kickstartFilename"] == "kick34005.A500", config
    assert config["defaultOptions"]["puae_video_standard"] == "PAL", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68000", config

    # Per-game firmware and all curated options win over the player default.
    identifier = game_id(page, "Plain Game")
    open_game_settings(settings, url, identifier)
    settings.select_option("dialog [name=model]", "A500")
    settings.select_option("dialog [name=chip]", "1")
    settings.select_option("dialog [name=speed]", "100")
    settings.select_option("dialog [name=kickstart]", a500)
    for key, value in (
        ("amigaVideo", "PAL"),
        ("amigaCpuModel", "68010"),
        ("amigaCpuCompatibility", "compatible"),
        ("amigaImmediateBlits", "waiting"),
        ("amigaCollision", "sprites"),
    ):
        settings.select_option(f"dialog [name={key}]", value)
    save_game_settings(settings)
    expect(settings.locator("#page")).to_contain_text("1 saved")

    page.click("#reset")
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    config = frame_config(page)
    expected = {
        "puae_kickstart": "kick34005.A500",
        "puae_model": "A500",
        "puae_chipmem_size": "1",
        "puae_floppy_speed": "100",
        "puae_video_standard": "PAL",
        "puae_cpu_model": "68010",
        "puae_cpu_compatibility": "compatible",
        "puae_immediate_blits": "waiting",
        "puae_collision_level": "sprites",
    }
    for key, value in expected.items():
        assert config["defaultOptions"][key] == value, config

    # Inherit removes the override and returns to the current player defaults.
    open_game_settings(settings, url, identifier)
    settings.click(f'[data-do="inherit-{identifier}"]')
    expect(settings.locator("dialog")).to_be_hidden()
    page.click("#reset")
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    config = frame_config(page)
    assert config["kickstartFilename"] == "kick34005.A500", config
    assert config["defaultOptions"]["puae_video_standard"] == "PAL", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68000", config
    context.close()
    print("Coherent launch snapshots, per-game options and inherit passed")


def test_per_player_firmware_and_option_isolation(browser, url):
    context = browser.new_context()
    setup = context.new_page()
    setup.add_init_script(DIGEST_HOOK)
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    sam = "d" * 32
    setup.goto(url)
    game = game_id(setup, "Plain Game")
    setup.evaluate(
        """async ({ a, b, game, sam, bytes }) => {
          localStorage.setItem('rasterplay.players.v1', JSON.stringify({
            active: 'default',
            list: [
              { id: 'default', name: 'Player 1' },
              { id: sam, name: 'Sam' },
            ],
          }));
          const p1Override = {
            name: 'Plain Game', model: 'A500', chip: '1', speed: '400',
            format: 'adf', kickstart: a,
            amigaVideo: 'PAL', amigaCpuModel: '68000',
            amigaCpuCompatibility: 'normal',
            amigaImmediateBlits: 'false', amigaCollision: 'none',
          };
          const samOverride = {
            name: 'Plain Game', model: 'A1200', chip: '4', speed: '400',
            format: 'adf', kickstart: b,
            amigaVideo: 'NTSC', amigaCpuModel: '68040',
            amigaCpuCompatibility: 'exact',
            amigaImmediateBlits: 'immediate', amigaCollision: 'full',
          };
          localStorage.setItem('replay.preferences.v1', JSON.stringify({
            amigaKickstart: b, view: 'list',
            amigaVideo: 'NTSC', amigaCpuModel: '68030',
            amigaCpuCompatibility: 'exact',
            amigaImmediateBlits: 'immediate', amigaCollision: 'full',
            overrides: { [game]: p1Override },
          }));
          localStorage.setItem(
            'rasterplay.' + sam + '.preferences.v1',
            JSON.stringify({
              amigaKickstart: a, view: 'list',
              amigaVideo: 'PAL', amigaCpuModel: '68000',
              amigaCpuCompatibility: 'normal',
              amigaImmediateBlits: 'false', amigaCollision: 'none',
              overrides: { [game]: samOverride },
            })
          );
          const k = await import('/kickstart.mjs');
          await k.addKickstart(
            Uint8Array.from(atob(bytes.a), c => c.charCodeAt(0))
          );
          await k.addKickstart(
            Uint8Array.from(atob(bytes.b), c => c.charCodeAt(0))
          );
        }""",
        {
            "a": a500,
            "b": a1200,
            "game": game,
            "sam": sam,
            "bytes": {
                "a": fixture_b64("kick34005.A500"),
                "b": fixture_b64("kick40068.A1200"),
            },
        },
    )

    def launch_as(player):
        setup.evaluate(
            """id => {
              const state = JSON.parse(
                localStorage.getItem('rasterplay.players.v1')
              );
              state.active = id;
              localStorage.setItem(
                'rasterplay.players.v1', JSON.stringify(state)
              );
            }""",
            player,
        )
        page = context.new_page()
        page.add_init_script(DIGEST_HOOK)
        install_amiga_stub(page)
        page.goto(url)
        return page

    first = launch_as("default")
    config = launch_config(first, "Plain Game")
    assert config["kickstartFilename"] == "kick34005.A500", config
    assert config["defaultOptions"]["puae_video_standard"] == "PAL", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68000", config
    assert config["defaultOptions"]["puae_immediate_blits"] == "false", config
    assert sam not in config["gameName"], config
    first.click("#exit")
    config = launch_config(first, "Other Game")
    assert config["kickstartFilename"] == "kick40068.A1200", config
    assert config["defaultOptions"]["puae_video_standard"] == "NTSC", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68030", config
    first.close()

    second = launch_as(sam)
    config = launch_config(second, "Plain Game")
    assert config["kickstartFilename"] == "kick40068.A1200", config
    assert config["defaultOptions"]["puae_video_standard"] == "NTSC", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68040", config
    assert config["defaultOptions"]["puae_immediate_blits"] == "immediate", config
    assert "-" + sam in config["gameName"], config
    second.click("#exit")
    config = launch_config(second, "Other Game")
    assert config["kickstartFilename"] == "kick34005.A500", config
    assert config["defaultOptions"]["puae_video_standard"] == "PAL", config
    assert config["defaultOptions"]["puae_cpu_model"] == "68000", config
    assert "-" + sam in config["gameName"], config
    second.close()
    context.close()
    print("Per-player firmware and curated options stay isolated")


def test_cross_tab_saves_and_kickstart_mutations(browser, url):
    context = browser.new_context()
    first = context.new_page()
    second = context.new_page()
    for target in (first, second):
        target.add_init_script(DIGEST_HOOK)
        target.add_init_script(GATE_HOOK)
        target.add_init_script(LOCK_GATE_HOOK)
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    first.goto(url + "settings#emulator")
    first.click('[data-do="platform-amiga"]')
    add_rom(first, "kick34005.A500")
    add_rom(first, "kick40068.A1200")
    use_default(first, a500)
    identifier = game_id(first, "Plain Game")
    other_id = game_id(first, "Other Game")
    open_game_settings(first, url, identifier)
    open_game_settings(second, url, other_id)
    first.select_option("dialog [name=model]", "A500")
    second.select_option("dialog [name=model]", "A600")
    first.click("dialog .primary")
    second.click("dialog .primary")
    expect(first.locator("dialog")).to_be_hidden()
    expect(second.locator("dialog")).to_be_hidden()
    first.wait_for_function(
        """ids => {
          const prefs = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          return ids.every(id => prefs.overrides && prefs.overrides[id]);
        }""",
        arg=[identifier, other_id],
    )
    prefs = first.evaluate(
        "JSON.parse(localStorage.getItem('replay.preferences.v1'))"
    )
    assert prefs["overrides"][identifier]["model"] == "A500", prefs
    assert prefs["overrides"][other_id]["model"] == "A600", prefs

    # Replace-to-existing and remove-target race in both orders. The final
    # selection must always name a ROM that is actually in IndexedDB.
    for remove_first in (False, True):
        for target in (first, second):
            target.evaluate(
                """({ a, b, bytes }) => {
                  window.__gateStorageLock = false;
                  window.__gatedLockReleases = [];
                  window.__gatedLockAcquired = 0;
                  const open = indexedDB.open('rasterplay.kickstarts.v1', 1);
                  return new Promise((resolve, reject) => {
                    open.onsuccess = async () => {
                      const db = open.result;
                      const tx = db.transaction('roms', 'readwrite');
                      tx.objectStore('roms').clear();
                      tx.oncomplete = async () => {
                        db.close();
                        localStorage.setItem(
                          'replay.preferences.v1',
                          JSON.stringify({
                            amigaKickstart: a,
                            overrides: {},
                            view: 'list',
                          })
                        );
                        const k = await import('/kickstart.mjs');
                        await k.addKickstart(
                          Uint8Array.from(atob(bytes.a), c => c.charCodeAt(0))
                        );
                        await k.addKickstart(
                          Uint8Array.from(atob(bytes.b), c => c.charCodeAt(0))
                        );
                        window.__gateStorageLock = true;
                        resolve();
                      };
                      tx.onabort = () => reject(tx.error);
                    };
                    open.onerror = () => reject(open.error);
                  });
                }""",
                {
                    "a": a500,
                    "b": a1200,
                    "bytes": {
                        "a": fixture_b64("kick34005.A500"),
                        "b": fixture_b64("kick40068.A1200"),
                    },
                },
            )
        first.evaluate(
            """({ a, bytes }) => {
              window.__replaceRace = (async () => {
                const k = await import('/kickstart.mjs');
                const value = Uint8Array.from(
                  atob(bytes), c => c.charCodeAt(0)
                );
                return k.replaceKickstart(value, a)
                  .then(() => ({ ok: true }))
                  .catch(error => ({ ok: false, message: error.message }));
              })();
            }""",
            {"a": a500, "bytes": fixture_b64("kick40068.A1200")},
        )
        second.evaluate(
            """b => {
              window.__removeRace = (async () => {
                const k = await import('/kickstart.mjs');
                return k.removeKickstart(b)
                  .then(() => ({ ok: true }))
                  .catch(error => ({ ok: false, message: error.message }));
              })();
            }""",
            a1200,
        )
        for target in (first, second):
            target.wait_for_function(
                "() => window.__gatedLockReleases.length === 1"
            )
        order = (second, first) if remove_first else (first, second)
        order[0].evaluate("window.__gatedLockReleases[0]()")
        order[0].wait_for_function("() => window.__gatedLockAcquired === 1")
        order[1].evaluate("window.__gatedLockReleases[0]()")
        replaced = first.evaluate("window.__replaceRace")
        removed = second.evaluate("window.__removeRace")
        state = first.evaluate(
            """async () => {
              const k = await import('/kickstart.mjs');
              const { roms } = await k.listKickstarts();
              return {
                selected: JSON.parse(
                  localStorage.getItem('replay.preferences.v1')
                ).amigaKickstart,
                ids: roms.map(rom => rom.id),
              };
            }"""
        )
        assert removed["ok"], removed
        assert replaced["ok"], replaced
        if remove_first:
            # Removal goes first. Replacement then sees no target, adds it, and
            # completes the old-to-new handoff without leaving a dangling id.
            assert state["selected"] == a1200, state
            assert state["ids"] == [a1200], state
        else:
            # Replacement goes first; the racing removal then deletes the new
            # target and updates the freshly-migrated selection to AROS.
            assert state["selected"] == "aros", state
            assert state["ids"] == [], state

    # A failed replacement restores the old library and every player selection.
    first.evaluate(
        """async ({ a, b, bytes }) => {
          window.__gateStorageLock = false;
          const k = await import('/kickstart.mjs');
          await k.addKickstart(Uint8Array.from(atob(bytes.a), c => c.charCodeAt(0)));
          await k.addKickstart(Uint8Array.from(atob(bytes.b), c => c.charCodeAt(0)));
          localStorage.setItem('replay.preferences.v1', JSON.stringify({
            amigaKickstart: a,
            view: 'list',
            overrides: {},
          }));
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function(key, value) {
            if (key.includes('preferences')) throw new Error('blocked');
            return set.call(this, key, value);
          };
          try {
            await k.replaceKickstart(
              Uint8Array.from(atob(bytes.b), c => c.charCodeAt(0)), a
            );
          } catch {}
          Storage.prototype.setItem = set;
        }"""
        ,
        {
            "a": a500,
            "b": a1200,
            "bytes": {
                "a": fixture_b64("kick34005.A500"),
                "b": fixture_b64("kick40068.A1200"),
            },
        },
    )
    rollback = first.evaluate(
        """async a => {
          const k = await import('/kickstart.mjs');
          const { roms, damaged } = await k.listKickstarts();
          return {
            selected: JSON.parse(
              localStorage.getItem('replay.preferences.v1')
            ).amigaKickstart,
            view: JSON.parse(
              localStorage.getItem('replay.preferences.v1')
            ).view,
            ids: roms.map(rom => rom.id),
            damaged,
          };
        }"""
        ,
        a500,
    )
    assert rollback["selected"] == a500, rollback
    assert rollback["view"] == "list", rollback
    assert a500 in rollback["ids"], rollback
    assert a1200 in rollback["ids"], rollback
    assert not rollback["damaged"], rollback
    context.close()
    print("Cross-tab per-game saves and Kickstart mutation races passed")


def test_failed_mutations_keep_every_player_selection(browser, url):
    context = browser.new_context()
    page = context.new_page()
    page.add_init_script(DIGEST_HOOK)
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    page.goto(url)
    game = game_id(page, "Plain Game")
    other = game_id(page, "Other Game")
    sam = "c" * 32
    sam_key = "rasterplay." + sam + ".preferences.v1"
    baseline = {
        "a": a500,
        "b": a1200,
        "game": game,
        "other": other,
        "bytes": {
            "a": fixture_b64("kick34005.A500"),
            "b": fixture_b64("kick40068.A1200"),
        },
    }
    page.evaluate(
        """({ a, b, game, other, bytes }) => {
          const sam = 'c'.repeat(32);
          const overrides = {
            [game]: {
              name: 'Plain Game', model: 'A500', chip: '1', speed: '400',
              format: 'adf', kickstart: a, amigaVideo: 'PAL',
            },
            [other]: {
              name: 'Other Game', model: 'A1200', chip: '4', speed: '100',
              format: 'adf', kickstart: b,
            },
          };
          localStorage.setItem('rasterplay.players.v1', JSON.stringify({
            active: 'default',
            list: [
              { id: 'default', name: 'Player 1' },
              { id: sam, name: 'Sam' },
            ],
          }));
          localStorage.setItem('replay.preferences.v1', JSON.stringify({
            amigaKickstart: a,
            view: 'list',
            amigaVideo: 'NTSC',
            overrides,
          }));
          localStorage.setItem(
            'rasterplay.' + sam + '.preferences.v1',
            JSON.stringify({
              amigaKickstart: a,
              view: 'shelf',
              amigaCpuModel: '68030',
              overrides: {
                [game]: { ...overrides[game], kickstart: a },
                [other]: { ...overrides[other], kickstart: a },
              },
            })
          );
          return (async () => {
            const k = await import('/kickstart.mjs');
            await k.addKickstart(
              Uint8Array.from(atob(bytes.a), c => c.charCodeAt(0))
            );
            await k.addKickstart(
              Uint8Array.from(atob(bytes.b), c => c.charCodeAt(0))
            );
          })();
        }""",
        baseline,
    )
    before = page.evaluate(
        """async ({ samKey }) => {
          const k = await import('/kickstart.mjs');
          const { roms, damaged } = await k.listKickstarts();
          return {
            first: localStorage.getItem('replay.preferences.v1'),
            second: localStorage.getItem(samKey),
            ids: roms.map(rom => rom.id),
            damaged,
          };
        }""",
        {"samKey": sam_key},
    )
    assert set(before["ids"]) == {a500, a1200}, before
    assert not before["damaged"], before

    # An unknown dump fails validation before touching the library.
    added = page.evaluate(
        """async bytes => {
          const k = await import('/kickstart.mjs');
          try {
            await k.addKickstart(
              Uint8Array.from(atob(bytes), c => c.charCodeAt(0))
            );
            return { ok: true };
          } catch (error) {
            return { ok: false, message: error.message };
          }
        }""",
        base64.b64encode(invalid_fixture()["buffer"]).decode(),
    )
    assert not added["ok"], added
    assert "not a recognised" in added["message"], added
    assert page.evaluate(
        "localStorage.getItem('replay.preferences.v1')"
    ) == before["first"]
    assert page.evaluate(
        "key => localStorage.getItem(key)", sam_key
    ) == before["second"]

    for operation in ("replace", "remove"):
        result = page.evaluate(
            """async ({ operation, a, b, bytes, samKey }) => {
              const k = await import('/kickstart.mjs');
              const set = Storage.prototype.setItem;
              Storage.prototype.setItem = function(key, value) {
                if (key === samKey) throw new Error('simulated storage failure');
                return set.call(this, key, value);
              };
              try {
                if (operation === 'replace') {
                  await k.replaceKickstart(
                    Uint8Array.from(atob(bytes), c => c.charCodeAt(0)), a
                  );
                } else {
                  await k.removeKickstart(a);
                }
                return { ok: true };
              } catch (error) {
                return { ok: false, message: error.message };
              } finally {
                Storage.prototype.setItem = set;
              }
            }""",
            {
                "operation": operation,
                "a": a500,
                "b": a1200,
                "bytes": fixture_b64("kick40068.A1200"),
                "samKey": sam_key,
            },
        )
        assert not result["ok"], result
        assert "left unchanged" in result["message"], result
        after = page.evaluate(
            """async ({ samKey }) => {
              const k = await import('/kickstart.mjs');
              const { roms, damaged } = await k.listKickstarts();
              return {
                first: localStorage.getItem('replay.preferences.v1'),
                second: localStorage.getItem(samKey),
                ids: roms.map(rom => rom.id),
                damaged,
              };
            }""",
            {"samKey": sam_key},
        )
        assert after["first"] == before["first"], (operation, after)
        assert after["second"] == before["second"], (operation, after)
        assert set(after["ids"]) == {a500, a1200}, (operation, after)
        assert not after["damaged"], (operation, after)
    context.close()
    print("Failed add/replace/remove preserve the library and every player")


def test_stale_modal_completion(browser, url):
    page = new_page(browser)
    page.add_init_script(LOCK_GATE_HOOK)
    a500 = rom_id("kick34005.A500")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick34005.A500")
    use_default(page, a500)
    page.click(f'[data-do="kickstart-remove-{a500}"]')
    expect(page.locator("dialog")).to_contain_text("Remove Kickstart?")
    page.evaluate("window.__holdStorageLock = true")
    page.click("dialog .primary")
    page.wait_for_function("() => window.__storageLockEntered === true")
    page.keyboard.press("Escape")
    page.click(f'[data-do="kickstart-remove-{a500}"]')
    expect(page.locator("dialog")).to_contain_text("Remove Kickstart?")
    page.evaluate("window.__releaseStorageLock()")
    flush_promises(page)
    expect(page.locator("dialog")).to_be_visible()
    expect(page.locator("dialog")).to_contain_text("Remove Kickstart?")
    page.keyboard.press("Escape")
    page.close()
    print("Stale asynchronous modal completion stays out of newer dialogs")


def test_missing_damaged_and_hdf_delivery(browser, url):
    page = new_page(browser)
    a500 = rom_id("kick34005.A500")
    a1200 = rom_id("kick40068.A1200")
    page.goto(url + "settings#emulator")
    page.click('[data-do="platform-amiga"]')
    add_rom(page, "kick40068.A1200")
    add_rom(page, "kick34005.A500")
    use_default(page, a1200)
    install_amiga_stub(page)

    # A valid signature-shaped synthetic HDF reaches startDisk as HDF. This is
    # delivery coverage only, not evidence that PUAE can mount or boot it.
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    page.get_by_role("button", name="Play Hard Disk.hdf", exact=True).click()
    expect(page.locator("iframe")).to_have_count(1, timeout=10000)
    config = frame_config(page)
    assert config["gameName"]
    assert config["format"] == "hdf", config
    assert config["gameUrl"].endswith(".hdf"), config
    assert config["defaultOptions"]["puae_model"] == "A1200", config
    page.click("#exit")

    # The AGA/HDF combination requires an AGA machine and firmware too.
    page.evaluate(
        """a500 => {
          const prefs = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          prefs.amigaKickstart = a500;
          prefs.amigaModel = 'auto';
          localStorage.setItem(
            'replay.preferences.v1', JSON.stringify(prefs)
          );
        }""",
        a500,
    )
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    page.locator("#results li").filter(has_text="AGA Hard Disk").locator(
        ".play"
    ).click()
    expect(page.locator("#error")).to_contain_text(
        "AGA game needs an Amiga 1200 or 4000 Kickstart"
    )
    expect(page.locator("iframe")).to_have_count(0)
    page.evaluate(
        """id => {
          const prefs = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          prefs.amigaKickstart = id;
          localStorage.setItem(
            'replay.preferences.v1', JSON.stringify(prefs)
          );
        }""",
        a1200,
    )
    page.goto(url)
    config = launch_config(page, "AGA Hard Disk")
    assert config["format"] == "hdf", config
    assert config["kickstartFilename"] == "kick40068.A1200", config
    assert config["defaultOptions"]["puae_model"] == "A1200", config
    page.click("#exit")

    # A missing selected library ROM fails before creating a frame. Use a
    # supported descriptor whose bytes were never added to this browser.
    missing = rom_id("kick40068.A4000")
    page.evaluate(
        """({ id }) => {
          const prefs = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          prefs.amigaKickstart = id;
          localStorage.setItem('replay.preferences.v1', JSON.stringify(prefs));
        }"""
        ,
        {"id": missing},
    )
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    page.locator("#results li").filter(has_text="Plain Game").locator(
        ".play"
    ).click()
    expect(page.locator("#error")).to_contain_text(
        "no longer in this browser’s library"
    )
    expect(page.locator("iframe")).to_have_count(0)

    # A same-key damaged record also fails transparently.
    page.evaluate(
        """id => {
          const prefs = JSON.parse(
            localStorage.getItem('replay.preferences.v1') || '{}'
          );
          prefs.amigaKickstart = id;
          localStorage.setItem('replay.preferences.v1', JSON.stringify(prefs));
        }""",
        a500,
    )
    page.evaluate(
        """async id => {
          const request = indexedDB.open('rasterplay.kickstarts.v1', 1);
          const db = await new Promise((resolve, reject) => {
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
        }"""
        ,
        a500,
    )
    page.goto(url)
    page.click('[data-view="list"]')
    page.click('[data-system="amiga"]')
    page.locator("#results li").filter(has_text="Plain Game").locator(
        ".play"
    ).click()
    expect(page.locator("#error")).to_contain_text("failed its integrity check")
    expect(page.locator("iframe")).to_have_count(0)
    page.close()
    print("Missing/damaged ROM failures and synthetic HDF delivery passed")


def main():
    with TemporaryDirectory() as folder, sync_playwright() as pw:
        env = {k: v for k, v in os.environ.items() if not k.startswith("REPLAY_")}
        env["PORT"] = "0"
        for system in ("amiga", "cpc"):
            source = Path(folder) / system
            source.mkdir()
            if system == "amiga":
                for name in (
                    "Plain Game.adf",
                    "Other Game.adf",
                    "AGA Game.adf",
                    "AGA Hard Disk.hdf",
                ):
                    data = bytearray(901120)
                    data[:4] = b"DOS\0"
                    (source / name).write_bytes(data)
                hdf = bytearray(512)
                hdf[:4] = b"RDSK"
                (source / "Hard Disk.hdf").write_bytes(hdf)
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
                test_launch_cancellation_and_picker_tokens(browser, url)
                test_coherent_launch_snapshot_and_per_game_scopes(browser, url)
                test_per_player_firmware_and_option_isolation(browser, url)
                test_cross_tab_saves_and_kickstart_mutations(browser, url)
                test_stale_modal_completion(browser, url)
                test_missing_damaged_and_hdf_delivery(browser, url)
                browser.close()
            finally:
                server.terminate()


if __name__ == "__main__":
    main()