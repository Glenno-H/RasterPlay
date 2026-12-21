# Self-host RasterPlay

RasterPlay serves the web app and reads the games you provide. Emulators are installed from the pinned upstream packages on your host. Provide any required game images and system firmware separately.

## Docker Compose

Run these commands from the RasterPlay checkout. Docker Compose uses port 5173 on loopback and expects the container user to have write access to `data` and `runtime`.

```sh
mkdir -p games data runtime
export RASTERPLAY_UID="$(id -u)" RASTERPLAY_GID="$(id -g)"
docker compose build
docker compose run --rm --no-deps rasterplay \
  /opt/rasterplay-python/bin/python tools/install-runtime.py --vendor-dir /runtime
docker compose up -d
```

Visit [Server setup](http://127.0.0.1:5173/setup). Pair your browser and run the approval command it displays. You can browse and index your existing collection or finish setup without a shared library.

For a Linux installation without Docker, run `uv run tools/install-runtime.py`, create a `games` directory and start `node serve.mjs`. To place the runtime elsewhere, pass `--vendor-dir /absolute/path` to the installers and set `REPLAY_RUNTIME_ROOT` to that directory when starting the server.

### Compose configuration

Set these as environment variables or in a local `.env` beside `compose.yaml`.

| Variable | Default | Purpose |
|---|---|---|
| `RASTERPLAY_GAMES_DIR` | `./games` | Existing host game directory, mounted read-only |
| `RASTERPLAY_DATA_DIR` | `./data` | Library indexes, administrator pairing state and artwork |
| `RASTERPLAY_RUNTIME_DIR` | `./runtime` | Host-installed emulator runtime |
| `RASTERPLAY_UID`, `RASTERPLAY_GID` | `1000`, `1000` | Numeric identity with access to these directories |
| `RASTERPLAY_LISTEN` | `127.0.0.1` | Host interface used by the Compose port |
| `RASTERPLAY_PORT` | `5173` | Host port |
| `RASTERPLAY_PUBLIC_ORIGIN` | unset | Set to your exact browser origin for HTTPS proxying, such as `https://games.example.net` |
| `RASTERPLAY_SETUP_INSTALL` | `0` | Permit paired administrators to install pinned runtimes through setup |
| `RASTERPLAY_SETUP_DEMO` | `0` | Enable the three original CPC games |
| `RASTERPLAY_APP_VERSION` | unset | Full public source commit SHA to display in setup |
| `RASTERPLAY_IMAGE` | `rasterplay:local` | Local image name and tag |

For remote play, put the loopback listener behind your HTTPS reverse proxy. Forward the origin host and preserve RasterPlay’s cross-origin isolation headers for threaded emulators. The installed web app and CPC audio use a secure context, which browsers provide on HTTPS and localhost.

### Reuse RomM game folders

Set `RASTERPLAY_GAMES_DIR` to the host path that contains your RomM platforms, or to the parent mount if it contains a `roms/` directory. Start RasterPlay or recreate its container to pick up the mount. In **Server setup → Game folders**, choose the relative folder containing the platforms. Review the proposed folder-to-system matches before scanning. An unrecognised folder name can be assigned a system manually. The scan uses the files in place and leaves RomM’s own database, metadata and storage alone.

### Emulator changes

To install one optional pinned core from the Compose host, run:

```sh
docker compose run --rm --no-deps rasterplay \
  /opt/rasterplay-python/bin/python tools/install-cores.py --vendor-dir /runtime --core pcsx_rearmed
docker compose restart rasterplay
```

Repeat `--core` to select multiple builds. Omitting `--core` installs the full optional pack. For a native install, use `uv run tools/install-cores.py --core pcsx_rearmed`. The installers accept `--from-dir` for a local cache of archives with their upstream filenames. If an upstream nightly has changed, use the exact cached archive or move to a reviewed release that pins the new build.

To manage runtime installs in the browser, set `RASTERPLAY_SETUP_INSTALL=1` before running `docker compose up -d`, or set `REPLAY_SETUP_INSTALL=1` before starting a native server. After pairing, select the base runtime or the optional builds to install or refresh. Wait for setup to report completion and restart the service before opening a game. You can disable web installation again after setup.

### Demo and app installation

To enable the three original CPC games, set `RASTERPLAY_SETUP_DEMO=1` and recreate the Compose service. On a native install, generate it with `python3 demo/make_disk.py` and start the server with `REPLAY_SETUP_DEMO=1`. Choose a game on the **Finish** page. Press Space to start and move with the arrow keys.

On HTTPS or localhost, select your browser’s **Install app** or **Add to Home Screen** option. The app needs a connection to your server to browse and launch games.

## Backup and restore

**Server setup → Backups** exports a portable JSON layout for system folders added through the Games library manager. The layout contains relative folder paths and scan settings. On the new server, mount the same game directory structure, pair the browser, then review and import the layout. RasterPlay builds fresh indexes and rejects a conflicting system mapping before altering any existing library. Recreate server environment variables separately for libraries set through environment variables.

Before a change to the managed Games folder layout, RasterPlay saves the previous layout in the server data directory. It keeps the five newest nonempty snapshots. An index-only rescan leaves the history alone. Paired administrators can download the snapshots under **Automatic layout backups**. They contain relative folder mappings and automatic-scan settings. For an in-place restore, remove conflicting system mappings in Settings before importing the saved layout. Export the current layout first if you may need to undo the restore.

For a full data backup, stop the source server first. The following example assumes the default bind-mount paths and an existing `.env`. Keep a separate backup of the game directory or NAS share.

```sh
umask 077
docker compose stop rasterplay
tar -czf rasterplay-data-backup.tar.gz data .env compose.yaml
docker compose start rasterplay
```

Store the archive privately because it contains server state and may contain secrets from `.env`. If you use a different data directory, include that bind-mounted directory instead. To restore, unpack into a fresh location, set the new bind paths and user permissions, and start the service with the original mount layout. A full state restore preserves indexes only when their in-server game paths still match. For native installations, back up the directory in `REPLAY_LIBRARY_STATE` (or `.rasterplay`), the directory in `REPLAY_ART_DIR` if configured, and your service environment. Keep your original firmware files and back up any client-side exports separately. A server archive cannot restore data held only in a browser.

## Update and rollback

In **Server setup → Finish**, pair as an administrator and select **Check public source** to look up the current commit on RasterPlay’s public GitHub main branch. Open the GitHub link to review the source and copy the full commit SHA. Set `REPLAY_APP_VERSION` to the full SHA of your installed source if you want setup to display the installed revision and link to a comparison. The check runs only when requested.

Prepare a separate checkout on the host as a regular user. Replace the revision placeholder below with the full SHA you reviewed.

```sh
mkdir -p "$HOME/rasterplay-releases"
node tools/update-app.mjs FULL_COMMIT_SHA "$HOME/rasterplay-releases"
```

The updater accepts a commit reachable from the fixed public main branch and prints the path to a new detached checkout. It fetches source without running project scripts. Your running installation and its files stay in their original locations until you switch the service yourself.

Before updating, save a copy of the data directory, record the current source revision, and tag the running image for rollback. Use a release you have reviewed and build it from source. If its emulator pins changed, install them into a separate runtime directory first so the prior version keeps its compatible files.

```sh
docker image tag rasterplay:local rasterplay:rollback
```

From the new release checkout, use the existing games and data bind paths. If you changed checkout locations, set absolute paths for the binds and use the original Compose project name to update the same service. Then build and start:

```sh
docker compose build
docker compose up -d
docker compose ps
```

Open the library and confirm a game launches. If you need to roll back, use the previous Compose configuration and runtime directory, restore a pre-update data snapshot if the release migrated data, then start the saved image:

```sh
RASTERPLAY_IMAGE=rasterplay:rollback docker compose up -d --no-build
```

For a native install, stop the service and point it at the new checkout. Configure absolute paths for `REPLAY_LIBRARY_ROOT`, `REPLAY_LIBRARY_STATE`, `REPLAY_ART_DIR` if used, and `REPLAY_RUNTIME_ROOT`, then start the service and test a game. For rollback, point the service back at the previous checkout and its corresponding runtime and data. Restore the saved data snapshot if the new version migrated data and the old version cannot read it.
