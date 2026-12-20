# RasterPlay

Find a game across your whole collection and play it in your browser. RasterPlay runs on your own computer or a private server. You can also open a single file and skip library setup entirely.

![The All games shelf with illustrations and system badges for a fictional collection](docs/screenshots/shelf.png)

Press **/** and start typing. Search handles small typos, groups regional releases, and keeps your place when you come back from a game. Pick **System** to narrow the results or **Versions** to choose a particular release.

## Quick start

Use [Node.js](https://nodejs.org/) 22.13 or newer, [uv](https://docs.astral.sh/uv/) and desktop Chrome with WebGL 2. The installers use Python 3.10 or newer. [Download the ZIP](https://github.com/Glenno-H/RasterPlay/archive/refs/heads/main.zip) and extract it, or clone the repository with Git.

```sh
git clone https://github.com/Glenno-H/RasterPlay.git
cd RasterPlay
```

From the project folder, install the players and start the server.

```sh
uv run tools/install-runtime.py
node serve.mjs
```

Open [RasterPlay on localhost](http://127.0.0.1:5173/). Select **All systems**, choose a machine and pick **Choose file**. The file stays in your browser. For a first game without a collection, run `python3 demo/make_disk.py` and open `demo/replay.dsk` on **Amstrad CPC**. Press Space to start and use the arrow keys to catch the falling stars.

The installer downloads the players from their upstream projects and verifies each file against [pinned hashes](tools/runtime.sha256). The CPC player includes firmware. Read the [third-party notes](THIRD_PARTY.md) before installing or sharing builds. Bring your own games and any additional firmware required by your system.

## Explore 47 catalogue entries

The base install includes Amstrad CPC, Amiga, NES, Super Nintendo, Nintendo 64, Game Boy, Mega Drive, Commodore 64, ZX Spectrum, Doom and more. For the full catalogue, stop the server with Ctrl+C and install the optional pack.

```sh
uv run tools/install-cores.py
node serve.mjs
```

The full installation has **50 player builds**, including alternate emulators for the same hardware. Try DOS, arcade, PlayStation, Saturn, Nintendo DS and more. PSP and 3DS support is experimental. Check the [system and format tables](docs/guide.md#other-systems) for supported media, firmware and limits.

![All systems with a search box, supported formats and player availability](docs/screenshots/systems.png)

Both installers stop if an upstream nightly changes. If you have a copy of the matching downloads, add `--from-dir /path/to/downloads` to the relevant installer command. Keep the hash checks in place.

## Add a library

On Linux, give RasterPlay read-only access to your games. For example, put your SNES games in `$HOME/Games/SNES`, stop the server and run the following commands in one shell.

```sh
export REPLAY_SNES_DIR="$HOME/Games/SNES"
export REPLAY_SNES_INDEX="$HOME/.local/state/rasterplay/snes.json"
mkdir -p "$(dirname "$REPLAY_SNES_INDEX")"
node scan.mjs snes
node serve.mjs
```

The scanner indexes filenames. It leaves the game files alone and skips artwork downloads. Repeat the scan when you add games. To connect another system, open **All systems → Library setup** for its folder and scan command.

![Choosing between four releases of a fictional Super Nintendo game](docs/screenshots/versions.png)

- **Artwork** starts with generated covers. [Enable downloads](docs/guide.md#download-artwork) to fetch missing images or [import a local cache](docs/guide.md#import-a-local-artwork-cache). Artwork hosts can see requested titles or IDs.
- **Profiles and saves** live in the current browser. Keep backups before clearing site data or switching browser profiles.
- **Private hosting** requires care. The server listens on loopback and has no login. Anyone you give access to can download indexed games. Use HTTPS with access controls if you run it on a private network. Keep it off the public internet.

## More information

Read the [user guide](docs/guide.md) for controls, settings, firmware, the offline CPC edition and [tests](docs/guide.md#verify). The screenshots use fictional titles and RasterPlay’s own cover designs. You can recreate them with [the screenshot script](tools/screenshots.py).

See [Contributing](CONTRIBUTING.md) for bug reports and development checks.

## Licence

RasterPlay's original code is available under the [MIT licence](LICENSE). Emulators, firmware and artwork have their own terms. See [third-party software and artwork](THIRD_PARTY.md) for upstream sources and distribution considerations.
