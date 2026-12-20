# Contributing to RasterPlay

For a playback report, include the system, selected core, browser version, format and the steps that reproduce the problem. Say whether you used **Choose file** or a scanned library. A small original test program makes a useful example. Keep ROMs, BIOS files, personal filenames, private server addresses and account details out of issues and pull requests.

## Check a change

1. Follow the [quick start](README.md#quick-start) and install the extra pack if your change affects additional systems.
2. Run the [Node tests](docs/guide.md#verify) and the browser test for the part you changed. The Python installer test runs with `uv run --with py7zr==1.1.4 python tests/install_runtime_test.py`.
3. Describe what you saw, including any testing limits. A core reaching startup establishes less than a game accepting input or restoring a save.
4. Check the staged file list before committing. Keep generated disks, portable HTML, downloaded players, media, artwork caches and local configuration out of Git.

## Adding a player

Start with the [system registry](app/systems.mjs). Document the accepted formats, size limits, firmware and test coverage. For a new download, record its upstream source, check its licence and archive contents, update the installer and checksum manifest together, and add it to the [core inventory](THIRD_PARTY.md#core-inventory). Test a clean install and an intentionally incorrect checksum. Avoid replacing an existing pin solely because a nightly file changed.
