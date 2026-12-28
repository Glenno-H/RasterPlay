# RasterPlay user guide

Start with the [installation instructions](../README.md#quick-start).

RasterPlay runs games in the browser. The full configuration has 47 library entries and 50 player builds, including alternate emulators for the same hardware. The 32-core [extra emulator pack](#extra-emulator-pack) is optional. The original Amstrad CPC player uses [RVMPlayer 0.1.1](https://retrovirtualmachine.org/rvmplayer/) and the Amiga player uses PUAE with built-in AROS firmware.

## Play

Run `node serve.mjs` with Node 22.13+ from this folder. Open [RasterPlay on localhost](http://127.0.0.1:5173/) in desktop Chrome on the same host. Set `PORT` to use another port. The server binds only to loopback and serves an explicit list of files. Stop it with Ctrl+C. The emulator needs WebGL 2 and AudioWorklet, so opening the HTML directly or using a plain HTTP LAN address is unsuitable.

RasterPlay opens **All games** across the connected libraries. Type a title or press **/** to focus search. The **System** filter narrows results without losing your search. Badges identify the machine for each result. Search ranks title matches first and tolerates a missing, extra, swapped or wrong letter in words of four or more characters. Short words and numbers stay literal.

Files of the same game share one card per system. RasterPlay looks past regions, languages, dump flags, publishers, disk and side labels, and spelling differences such as `Gauntlet II` and `Gauntlet 2`. On CPC, a cracker or magazine tag that appears on several different games counts as a release label. A tag found on one game only stays in the title. Demos, prototypes, compilations and magazine listings from different issues keep their own cards. Play prefers a clean first disk. **Versions** lists the full filenames and lets you launch or favourite a specific release. If the usual pick is a dud copy, select **Start this version by default** on a better one. The choice is saved on the server, so the main card starts that version on every device. Select it again to go back to the automatic pick. This needs library management storage, and anyone who can open the server can change it. **All files** shows every individual file, including unsupported media. Filenames are the only evidence, so unusual names can still make an extra card, and two different programs with the same title can share one. Nothing on disk is renamed, moved or deleted.

Amiga disks link into one set when every disk is present with the same crack and language. If an exact set is incomplete, an alternate copy of a missing disk can fill the gap.

Open **All systems** beside the System filter. Search the illustrated catalogue by machine, emulator or file extension. Each card shows which player is installed and whether a server library is available. Use **Choose file** on a card to launch a game from this device. **Browse library** opens indexed games on the server. **Library setup** opens the shared library wizard for that machine and includes manual server instructions.

For the original CPC player use **Choose file** to read a local, uncompressed .dsk in browser memory. No file upload or write-back takes place. RasterPlay automatically starts a single candidate, the only BASIC loader alongside binary files, or a `DISC` or `DISC.#` launcher alongside binary files. For the Le 5ème Axe releases containing only `AXE.BIN`, `JEU.BIN` and `SCROLL.BIN` as launch candidates, it selects `JEU.BIN`. For ambiguous disks select a file, or pick the catalogue or manual filename option. After a failed launch use Back to try a different program. The guess is based on the CP/M directory, not a guarantee that a program runs. RasterPlay reads standard (`MV - CPC…`) and extended (`EXTENDED…`) CPC DATA and SYSTEM disks, including the CPCE and CNGSOFT header spellings, with up to 84 tracks per side and nine or ten 512-byte sectors per formatted track, numbered in AMSDOS order. Extended disks may mix 512-byte and 1,024-byte sectors, including the system track used by Le 5ème Axe. Directory entries still require 512-byte sectors. Unformatted extended tracks may be omitted or represented by an empty track header. On two-sided images the launcher reads the directory from side A and sends the original image to the emulator. Copy-protected layouts stall in RVMPlayer, so a track with custom sector IDs, another sector count or weak (multiple-copy) sectors stops with a copy-protection message before emulation. Try a standard disk image you have permission to use. Tapes, archives and disk swapping are out of scope.

## Settings

Open the gear in the library or visit `/settings`. Use the same browser and site address to keep your data.

- **Setup** chooses a starting system, view and recent history preference. Older profiles saved CPC even when it was the default. These now start with all systems. To keep CPC as the starting system choose it again in **Settings → Library → Start with**. It is optional. **Library** also lets you start in Favourites, choose between grouped sets and individual disks, and clear recent games.
- **Players** creates and switches local profiles. Each has its own favourites, history, shortcuts and preferences. Anyone using this browser can switch players. There is no login or cross-device sync. Clearing site data removes profiles and preferences. Open games keep their original profile.
- **Appearance**, **Artwork** and **Controls** change the game view, density, filename display, image preference and library keyboard shortcuts.
- **CPC play controls**: RVMPlayer’s toolbar provides fullscreen and information plus the enabled picture, pause and volume controls; F11 also toggles fullscreen. Standard gamepad buttons work, but cannot be remapped. In-game controls stay with the emulator.
- **Emulators** sets CPC startup program, starting picture (Sharp HD or CRT/TV), starting volume, toolbar picture/pause/volume controls, and advanced loading timing. Command delay is the wait before typing the launch command; loading fast-forward runs frames quickly before normal play. Both are in 50 fps frames, default to 160 and 490, and apply on the next launch or Restart along with the other CPC defaults. Keep the defaults unless a disk needs different timing. It also sets the default Amiga model, Chip RAM, floppy speed, firmware and curated machine options. Search for an Amiga release to set its overrides for just that game. You can also use **Game settings** below the running Amiga, save in the new tab, then choose **Restart** in the player. Restart discards the current session. Select **Use system defaults** to remove an override.
- **Library**, **Artwork** and **Server** read existing indexes. Refresh reads the latest counts without scanning the media directories. File counts include editions and disk parts. A readable index does not confirm that the media is online. Folder mapping, scans and artwork imports remain server-side operations.

## Shared library setup

The browser shows folders that the server owner has made available. On Linux, mount your NAS share read-only or choose an existing directory. Set the following variables in the same environment that starts RasterPlay. Use an existing local directory for organised copies if you want to enable copying.

```sh
export REPLAY_LIBRARY_ROOT="$HOME/Games"
export REPLAY_LIBRARY_STATE="$HOME/.local/state/rasterplay"
export REPLAY_SORT_DIR="$HOME/Organised-Games"
mkdir -p -m 700 "$REPLAY_LIBRARY_STATE" "$REPLAY_SORT_DIR"
node serve.mjs
```

Only the first setting is needed for shared browsing. A `games` folder in the server's working directory also enables management. State defaults to `.rasterplay` there. Keep state on private, writable, persistent local storage outside every game folder. It contains the folder mappings, indexes and administrator sessions. Protect it from other users and keep it across upgrades. A host with no configured games root and no `games` folder still works with the single-file picker and existing command-line libraries.

### Pair a browser

1. Open **Settings → Library → Add library** or **Manage libraries**. On an empty installation there is also an **Add library** button on the home screen.
2. Choose **Pair this browser**. The displayed request expires in ten minutes.
3. On the host, as the service operator, run `node approve-library.mjs CODE` from the project directory with the same `REPLAY_LIBRARY_STATE`. Replace CODE with the code on the requesting device. Approve only requests you recognise. Return to the browser and leave the dialog open until it connects.

You can instead supply a long random secret using `REPLAY_LIBRARY_TOKEN` in your service's private environment. Use the admin key prompt in that case. Rotating the key and restarting invalidates previous key-based sessions. Never put keys in URLs, screenshots, issues or source files.

Administrator access belongs to the browser for up to 30 days. Switching player profiles leaves that access in place. Use **Sign out** in the library manager before handing over the device. To revoke all authorisations, stop the server, remove the `session-*`, `request-*` and `approved-*` files from the private state directory, then restart. Leave the registry and indexes in place.

Pairing protects folder management and the organiser. Everyone who can reach the server can still browse and download indexed files, and use enabled artwork controls. Use a trusted private network and HTTPS. The server validates the browser origin against its connection scheme and host. A proxy must preserve the host and provide HTTPS to the Node listener for HTTPS clients.

### Add, refresh or disconnect

Choose **Add folders** and select one folder per system. Review the suggestions and correct any ambiguous names. Each system takes one folder. Its contents can be arranged at multiple levels, for example `SNES/Europe/Racing/A`. Separate systems cannot share or nest their selected folders. A mixed folder needs organising first.

Select **Add and scan**. If any selected folder fails to scan or contains no matching files, RasterPlay keeps the prior configuration. Finish with **Done** to refresh the page. Other players can reload to see new systems. No server restart is needed for UI changes.

- **Scan these folders daily** enables a daily refresh while RasterPlay runs. The scheduler checks once an hour. You can also select **Rescan** at any time.
- **Download missing covers after scanning** appears if [artwork downloads](#download-artwork) are enabled. Only supported systems from this batch are queued. An existing artwork job takes priority.
- **Edit folder** changes a mapping or its scan schedule. **Remove folder** disconnects a library and leaves the game files alone. Libraries configured through environment variables stay under host control. Their manual scans use separate local indexes until a newer host scan takes over.
- Folder browsing and scanning skip symlinks, hidden folders, NAS housekeeping directories, `_bios` and `ARCHIVE`. The last two names are ignored regardless of case. Only share folders that are suitable for every player.

## Library organiser

Choose **Library organiser**, select a source folder, then choose the order of any extra levels under the system folder. For example, **Region → Genre → First letter** can produce `snes/Europe/Racing/A`. Preview the result, check uncertain assignments and edit or skip individual files. Name-based suggestions and file extensions are hints. Archive names and shared formats often need manual review. Recognised multi-file sets and firmware are skipped. Keep original sets together.

The preview checks for identical content within a system and highlights conflicting names. It never overwrites existing files. Unknown metadata becomes an **Unknown** folder. Overrides determine the proposed layout for that operation. They do not rewrite game files or add permanent catalogue metadata.

- With no destination configured, the organiser offers preview only. Enable **Copy files** using `REPLAY_SORT_DIR` as shown above. The destination must be a separate writable directory on a local filesystem supporting hard links and directory sync. The default quota is 2 GiB, adjustable with `REPLAY_SORT_MAX_BYTES` in bytes. Keep at least 1 GiB free beyond the planned copies.
- **Move files** requires an explicit `REPLAY_ALLOW_MOVE=1` and writable source. Use this only with an exclusively managed, backed-up staging area. Leave it off for shared NAS collections. Moving removes originals after copying. If an operation partly fails, read the per-file report before trying again.
- **Undo last operation** is available in the same tab for up to one hour, while the same server process and administrator session are active. Changed files are protected. The undo log is temporary. Keep your own backups.
- Use **Add folders → Organised copies** to connect newly sorted games, or rescan an existing mapping. The organiser handles up to 40,000 entries per inventory, 18 folder levels, 2 GiB per file and 32 GiB of duplicate checking per preview. Select a smaller source if you hit a limit. Previews expire after 15 minutes.

## Collections and filters

Use the folder-plus button on a game, or choose a specific release in **Versions**. Create a collection or tick several existing collections and save. **Manage collections** lets you rename or delete lists. A collection can hold 200 individual releases across systems. Switching to it shows the exact selected files.

Collections belong to the active player in this browser. They survive reloads and use no extra game storage. Removing a membership or deleting a collection never deletes files. Moving or renaming a game changes its path-based identifier and may break links to favourites, collections and saves.

Open **Filters** to narrow search by folder, region, genre or year. Selecting a folder includes descendants. **Library root** selects only files directly inside the system folder. RasterPlay reads recognised folder names and filename tags such as `(Japan)`, `(1994)`, `[genre=Racing]` and `[publisher=Example]`. It does not look up missing metadata online.

## Read-only libraries

On Linux with Node 22.13+ and `/proc/self/fd`, give the scanner a read-only view of each game directory. Keep the JSON index on local storage in a separate directory. The examples below assume both folders are accessible. Omit the variables and scan for any system you do not want. Use the actual absolute paths for your environment.

```sh
export REPLAY_CPC_DIR=/path/to/cpc
export REPLAY_CPC_INDEX="$HOME/.local/state/replay/cpc.json"
mkdir -p -m 700 "$(dirname "$REPLAY_CPC_INDEX")"
export REPLAY_AMIGA_DIR=/path/to/amiga
export REPLAY_AMIGA_INDEX="$HOME/.local/state/replay/amiga.json"
node scan.mjs && node scan.mjs amiga && node serve.mjs
```

The scanner reads directory entries and sorts recognised media by filename. It skips hidden folders, NAS metadata and symlinks. It does not scrape artwork, identify unique titles, or open every disk. An empty scan or a directory read error leaves the last successful index in place. Run `node scan.mjs` for CPC or `node scan.mjs amiga` for Amiga with the same environment to refresh it after changes. The server picks up the replacement on the next search. If the share goes offline, the last index may remain searchable and disk reads can fail.

On **Shelf**, the header fades to the next of six scenes every 30 seconds while visible. Use the arrows to switch immediately. **Pin scene** keeps the current scene animated without rotating. The arrows change which scene is pinned. Unpin to restart rotation. **Pause animation** stops both motion and rotation. RasterPlay remembers your manual choices for this player in this browser. If your device requests reduced motion, the header starts paused and skips fades.

Choose **Shelf** for covers, **List** for filenames or **Spotlight** for a larger preview. In Spotlight use the left and right arrows to select a game and Enter to play. Your browser remembers the view. **Recent** keeps the last 30 library launches per system in this browser, including games that failed during emulation.

The combined **Recent** view shows the latest 30 games across systems. Earlier versions kept separate lists without timestamps, so the combined view interleaves those older entries while preserving each system’s order. **Favourites** includes saved versions across all connected systems.

Scroll continuously or drag the scrollbar to any part of the results. RasterPlay keeps up to 90 entries mounted. Back restores your previous place. Press **/** to search, use **Favourites** to find saved files and **All files** to include other indexed formats. Favourites are stored by relative path in the current browser, up to 200 per system. Renaming or moving a file changes its ID. For CPC, **Play** fetches one indexed DSK and checks its layout on demand. Back returns to the results with the program picker available. A DSK extension alone cannot guarantee the game will run.

Playing games requires no login. Anyone with access can read indexed filenames and download indexed disk images. Keep the service private. The web process needs only read access to games, indexes and imported artwork. If you enable artwork downloads, give the process its own separate writable directory. Give the scanner write access to the local index directory and restrict directory access to the appropriate accounts.

## Download artwork

On a trusted private server with Node 22.13 or newer and built-in SQLite, choose a dedicated writable directory outside your games, indexes and served files. This is optional. The standalone CPC export stays offline.

```sh
export REPLAY_ART_DIR="$HOME/.local/share/rasterplay/artwork"
mkdir -p -m 700 "$REPLAY_ART_DIR"
node serve.mjs
```

1. Open **Settings → Artwork**. Choose one connected library or all supported libraries, a provider and the image types you want. Select **Download missing artwork**.
2. Leave the page or play a game while it runs. Return to pause, resume, cancel or see the latest counts. A restart leaves an interrupted download paused. After a library rescan you may need to start a new job. Already linked artwork is skipped.
3. To correct a match, open the game’s details and select **Change artwork**, or use **Find a game → Manage artwork** here. Pick an image type, search for a title and select **Use artwork**. You can also choose, drop or paste your own picture. **Change every version of this game** applies it to the whole stack. **Clear manual selection** restores the imported or automatic match. Changes to the queue and images are shared by everyone with access to this server.

The server compares local filenames with public catalogues. It requests the selected system lists and individual artwork URLs from GitHub, GitHub Pages, LaunchBox and the Internet Archive. Artwork hosts can see the titles or catalogue IDs in those requests. The downloader sends no ROM data, local paths or search queries. [Libretro Thumbnails](https://github.com/libretro-thumbnails) provides the main collection. [progetto-SNAPS](https://github.com/AntoPISA/MAME_SnapTitles) supplies additional arcade screenshots and title screens. [Slot Art](https://github.com/felipecpaiva/slot-nes-snes-art) supplies NES and SNES logos credited to ScreenScraper. The [LaunchBox Games Database](https://gamesdb.launchbox-app.com/) covers most systems with covers, screenshots, title screens and logos. Its list is one download of about 110 MB for all systems, refreshed weekly on demand. The first search may ask you to try again while it arrives. The [Internet Archive](https://archive.org/details/softwarelibrary_cpc) adds small CPC screenshots when you search for one game. It is left out of bulk downloads because many of its pictures show a BASIC prompt. Check each source’s terms before redistributing artwork. No artwork download is bundled into the player.

Coverage varies by system, region and release. For consoles, the matcher needs the right release and skips ambiguous ties. For CPC, Amiga and LaunchBox, any picture of the same title will do if there is no exact one. Release years more than four years apart are refused. Counts include separately indexed disks and variants. Only missing images are fetched. The cache reuses identical images, caps new image data at 2 GiB and skips images over 2 MiB. Set `REPLAY_ART_MAX_BYTES` to change the cap. Covers average about 350 KB, logos 400 KB, and screenshots and title screens 50 KB. It keeps up to 64 MiB of compressed catalogue metadata, refreshes lists after a day on demand and can reuse stale lists if the source is down. Allow extra space for SQLite indexes and temporary journal files. The download stops before free space drops below 512 MiB. Only one download job runs at a time. Rate limits may delay the first catalogue request for a system.

## Import a local artwork cache

RasterPlay draws original title cards for games without artwork. The optional importer runs separately from the game scans. Give it a read-only screenshot folder and, optionally, a cover folder, with a fresh local output directory. Use a dash for the screenshot directory to import only covers. The output directory must not exist yet. Keep the previous cache until the new one is verified.

```sh
node import-art.mjs "$REPLAY_CPC_INDEX" /var/lib/replay/cpc-art-v1 /path/to/screenshots /path/to/covers
export REPLAY_CPC_ART=/var/lib/replay/cpc-art-v1
```

For GameBase CPC v27, run `node import-art.mjs "$REPLAY_CPC_INDEX" /var/lib/replay/cpc-art-v1 /path/to/Pictures --gamebase` instead. Select the Pictures directory only. This mode pairs an unnumbered cover with the lowest numbered screenshot, treats unnumbered landscape PNGs as screenshots and skips conflicting or short title keys (under five characters). Limit import access to Pictures, the game index and the local output parent. The player only needs the finished cache.

Use `REPLAY_AMIGA_INDEX` and `REPLAY_AMIGA_ART` for the other system. Start the server with read-only access to the cache. Each cache links local disk IDs to matching image hashes. The importer matches normalised titles and shares an image across releases. A match by title cannot establish the exact edition. It ignores symlinks and skips images over 2 MiB. Only matched PNG, JPEG, WebP or GIF content with a matching hash can be served. The browser loads images on demand. No original artwork tree is required at runtime.

## Other systems

These systems run in a generic EmulatorJS frame. None needs console firmware.

| System | Library ID | Core | Files |
|---|---|---|---|
| NES | `nes` | fceumm | NES, UNF, UNIF |
| Super Nintendo | `snes` | snes9x | SFC, SMC, SWC, FIG, BS |
| Nintendo 64 | `n64` | mupen64plus_next | Z64, N64, V64 |
| Game Boy / Game Boy Color | `gb`, `gbc` | gambatte | GB, DMG / GBC, GB |
| Game Boy Advance | `gba` | mgba | GBA |
| Mega Drive, Master System, Game Gear, SG-1000 | `megadrive`, `mastersystem`, `gamegear`, `sg1000` | genesis_plus_gx | MD, GEN, SMD, BIN / SMS / GG / SG |
| 32X | `sega32x` | picodrive | 32X |
| PC Engine / TurboGrafx-16 (HuCard) | `pce` | mednafen_pce | PCE |
| Atari 2600 / 7800 | `atari2600`, `atari7800` | stella2014 / prosystem | A26, BIN / A78, BIN |
| Commodore 64 | `c64` | vice_x64sc | D64, G64, T64, PRG, CRT, TAP |
| ZX Spectrum | `zxspectrum` | fuse | TZX, TAP, Z80, RZX, SCL, TRD |
| WonderSwan / Color | `wonderswan` | mednafen_wswan | WS, WSC |
| Neo Geo Pocket / Color | `ngp` | mednafen_ngp | NGP, NGC |
| Virtual Boy | `vb` | beetle_vb | VB, VBOY |
| Doom engine | `doom` | prboom | WAD |

Every system in the table above except Doom also accepts a ZIP that holds exactly one game file. The server unzips it when the game is played; the browser does the same for local files. Encrypted, multi-game and oversized archives are refused. NES, N64 and WAD files are checked by signature, all files by size.

To give a system a library, point its variables at a folder and scan it, exactly as for CPC and Amiga: `REPLAY_<ID>_DIR` and `REPLAY_<ID>_INDEX` with the upper-case library ID, then `node scan.mjs <id>`. For example `REPLAY_N64_DIR=/path/to/n64`, `REPLAY_N64_INDEX=/var/lib/rasterplay/n64.json`, `node scan.mjs n64`. Artwork caches use `REPLAY_<ID>_ART`. Systems without a library still play from **Choose file** on the home page, which picks the system from the file extension (or the file inside a ZIP). A `.bin` goes to the library you are browsing if it accepts BIN, otherwise to the Atari 2600 up to 64 KiB and the Mega Drive up to 8 MiB. Select the machine explicitly for larger BIN files. With more than three libraries the system buttons become a menu.

Keys are shown below each game: usually arrows, Z and X, Enter for Start and V for Select. Gamepads work. The emulator's own menu below the screen remaps controls and saves or loads states; saves stay in this browser.

### Extra emulator pack

Install with [uv](https://docs.astral.sh/uv/) from the project folder, then start or restart the Node server.

```sh
uv run tools/install-cores.py
node serve.mjs
```

Alternatively, install `py7zr==1.1.4` in a Python 3.10+ virtual environment and run `python tools/install-cores.py`. The installer downloads 32 cores and the PPSSPP assets. It checks each archive against [the manifest](../tools/extra.sha256) before unpacking. For an offline install, pass `--from-dir /path/to/archives` with all the named archives. If the nightly CDN changes, the installer stops on a hash mismatch. Keep a copy of matching archives for repeat installs.

The extra files occupy about 80 MiB in `vendor/ejs/extra/`, outside Git. Once installed, browsers load only the selected emulator from your server. To revert, move that directory out of the project and restart. Reset alternative core choices to their defaults before removing the pack. The core list at `/api/cores` shows what is installed.

Choose the machine beside **Choose file** for ambiguous formats such as ISO, CHD, PBP and PRG. **Auto-detect** still prefers a matching open library and keeps historical cartridge defaults. **Settings → Emulators → Other systems** lets each local player choose a different emulator for supported machines. Choices take effect on next launch. Different cores may use incompatible saves or states. The NAS file and original library ID stay the same.

| Machine or player | Library ID | Default core | Single-file media |
|---|---|---|---|
| SuperGrafx | `sgx` | mednafen_pce | SGX |
| ZX81 | `zx81` | 81 | P, T81, TZX |
| Atari 5200 | `atari5200` | a5200 | A52, BIN |
| Atari Lynx | `lynx` | handy | LNX, LYX |
| Atari Jaguar | `jaguar` | virtualjaguar | J64, JAG |
| ColecoVision | `coleco` | gearcoleco | COL, CV, ROM, BIN |
| Intellivision | `intv` | freeintv | INT, ROM, BIN |
| Commodore 128, VIC-20, Plus/4, PET | `c128`, `vic20`, `plus4`, `pet` | VICE x128, xvic, xplus4, xpet | PRG, P00, D64, T64, TAP and machine-specific formats |
| Alternative Amstrad CPC player | `cpcalt` | crocods | SNA, DSK, KCR |
| Famicom Disk System | `fds` | nestopia | FDS |
| Nintendo DS | `nds` | melonds | NDS |
| PlayStation | `psx` | pcsx_rearmed | PBP, IMG, CHD, BIN, ISO |
| Sega Saturn | `saturn` | yabause | CHD, ISO |
| Mega-CD | `segacd` | genesis_plus_gx | CHD, ISO |
| PC Engine CD | `pcecd` | mednafen_pce | CHD |
| PC-FX | `pcfx` | mednafen_pcfx | CHD |
| 3DO | `3do` | opera | ISO, CHD |
| FinalBurn Neo, MAME | `arcade`, `mame` | fbneo, mame2003_plus | Original standalone set ZIP |
| MS-DOS | `dos` | dosbox_pure | DOSZ, standalone COM or DOS EXE |
| PSP | `psp` | ppsspp | CSO, PBP, ISO, ELF |
| Nintendo 3DS | `3ds` | azahar | 3DSX, CCI, CXI, 3DS |

SuperGrafx, Mega-CD and PC Engine CD reuse existing cores. The other new defaults and most alternatives need the pack. Alternatives include Nestopia, bsnes, ParaLLEl N64, Genesis Plus GX Wide, PicoDrive, SMS Plus, VICE x64, two DeSmuME builds, MAME 2003 and the FinalBurn Alpha CPS-1 and CPS-2 cores.

- **Firmware**. Add your own files in **Settings → BIOS files**. File names and sizes are checked there. This does not verify their contents. They stay in IndexedDB on this browser and site, shared by local profiles. Mega-CD needs a BIOS matching the game region. Amiga still uses its separate Kickstart library.
- **Media**. The entries through Famicom Disk System also accept single-game ZIPs. Use uncompressed NDS files, standalone disc images and supported unencrypted 3DS files. Multi-file CUE sheets, disc swapping outside Amiga and encrypted images are unsupported. Formats describe accepted input, not guaranteed game compatibility.
- **Arcade**. Keep the original short ZIP filename. Use a standalone set matching the selected core with flat ROM filenames. The browser checks ZIP headers, filenames and declared sizes and passes the set intact. Separate parent sets, external BIOS ZIPs and arcade CHDs are unsupported. For DOS games with multiple files use a DOSBox Pure ZIP with the extension `.dosz`.
- **Performance**. The server streams plain game files. In-browser emulation still needs the whole file plus emulator memory. Limits are 900 MiB for disc images, PSP and 3DS, 512 MiB for DS, and 256 MiB for DOS and arcade. Start with small files on desktop Chrome. PSP and 3DS are experimental. DOS, PSP and 3DS need cross-origin isolation. Use localhost or HTTPS and preserve the server's `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers through any proxy.
- **Distribution**. The installer downloads third-party builds directly. Some have non-commercial terms, and some archives omit licence text. The installer provides source references for those. Review licences, source distribution requirements, artwork and included assets before publishing a bundle. No optional game library or proprietary BIOS is supplied.

## Amiga playback

By default, **Games** groups complete sets of up to 20 floppies with matching `(Disk 1 of 2)` style names, keeping distinct releases and languages separate. The count includes variants. **All files** lists the original filenames. Playing a member of a matched set loads that set in disk order. The disk selector below the screen swaps media while the machine is running. Incomplete or ambiguously named sets remain individual files.

RasterPlay checks ADF sizes and extended image signatures, DMS signatures and HDF volume headers at launch. The size limits are 3 MiB for floppies and 16 MiB for hard disks. ADF, DMS and HDF are eligible for launch. An indexed image may still be damaged, unbootable or incompatible with AROS. AGA and A1200 filename tags select the matching machine checks. No Kickstart folder is mounted. For joystick games try the arrows and X. Each system has its own local index, and the original CPC IDs and saved favourites are preserved.

Click the player for mouse control. Press Esc to release the mouse. RasterPlay gives the 1992 Nemesis release of 1st Division Manager 2 MB of Chip RAM. This clears the memory prompt but AROS can still stall after the intro.

### Kickstart library and machine settings

AROS is built in and no Commodore firmware is supplied. In **Settings → Emulators → Amiga**, you can add your own Kickstart dumps. **Add Kickstart** takes one or more ROMs or ZIPs. **Add a folder** checks a whole folder and its subfolders, and adds every ROM it recognises. The browser may call this an upload. Files are checked in the browser, and only recognised ROMs are stored. Amiga Forever ROMs are decrypted when their `rom.key` is chosen with them or is in the same folder. The key is not stored. RasterPlay identifies each ROM by its size and SHA-1 content fingerprint, never by its filename, and accepts only these known dumps:

| PUAE filename | Kickstart | Machine |
|---|---|---|
| `kick33180.A500` | 1.2, revision 33.180 | Amiga 500 / 2000 |
| `kick34005.A500` | 1.3, revision 34.005 | Amiga 500 / 2000 |
| `kick37175.A500` | 2.04, revision 37.175 | Amiga 500+ |
| `kick37350.A600` | 2.05, revision 37.350 | Amiga 600 |
| `kick40063.A600` | 3.1, revision 40.063 | Amiga 600 / 2000 |
| `kick39106.A1200` | 3.0, revision 39.106 | Amiga 1200 |
| `kick40068.A1200` | 3.1, revision 40.068 | Amiga 1200 |
| `kick39106.A4000` | 3.0, revision 39.106 | Amiga 4000 |
| `kick40068.A4000` | 3.1, revision 40.068 | Amiga 4000 |

Archives other than ZIP, encrypted ROMs without their `rom.key`, unsupported revisions and modified dumps are rejected. A failed add, replacement or removal keeps the existing ROM. Replacing or removing a shared ROM updates every player that selected it.

ROMs are stored in this browser's IndexedDB by default and are never sent anywhere. Players in the same browser and site origin share them. Clearing site data removes them, so keep your own backups.

To share one library with every device, set `REPLAY_KICKSTART_DIR` to a writable directory and restart the server:

```sh
export REPLAY_KICKSTART_DIR="$HOME/.local/share/rasterplay/kickstarts"
```

New ROMs then go to the server, and **Share with all devices** copies any that were added to this browser earlier. With Docker Compose, set `RASTERPLAY_KICKSTART_DIR=/data/kickstarts` instead. The server checks each file itself and only accepts the dumps listed above. RasterPlay has no login, so anyone who can open the site can use, copy or remove these ROMs. Leave this off on a public server.

**Default firmware** starts as **Automatic**. Floppy games use the newest Kickstart 1.x you have, then later machines. AGA titles and hard disk images prefer Kickstart 3.x. If you chose a machine model, only a ROM for that model is used. AROS runs the game when nothing suits. Some floppy games need a different Kickstart. RasterPlay knows this from a `[KS1.2]` style tag in the file name, or from its own list of tested disks in `app/amiga-needs.mjs`, and picks that version if you have it. A default you pick yourself applies to every game except those and AGA titles it can't start. AROS as your default always stays. A game's own setting always comes first. Each player's default is stored separately. Checkpoints only load with the firmware they were made with. To load an older AROS checkpoint, open **Amiga compatibility** below the screen and choose **Restart with AROS**.

Each player can choose a default firmware, video standard, CPU model, CPU compatibility, blit timing and collision level. Search for an Amiga release to override those values, its model, Chip RAM and floppy speed for just that game. Firmware with an automatic model follows its own machine; an explicitly incompatible model fails before launch. AGA-tagged media requires an AGA-capable selection (Amiga 1200/4000 or AROS). Changing firmware or machine-affecting options gives the game a separate EmulatorJS settings namespace, and RasterPlay's managed options take precedence over stale saved core options.

If a game won't start, open **Amiga compatibility** below the screen and choose another **Kickstart for this game**. The game restarts with it and keeps it from then on, for this player in this browser. **Automatic** forgets the choice. A game opened from a file on your device can't be remembered.

The arrow keys, X and Z work the joystick. Every other key types on the Amiga's keyboard. **Type with every key**, below the screen, sends the arrows, X and Z to the keyboard as well. Use **Controller setup** to change the joystick keys.

The panel also keeps the original one-game picker for an A500 Kickstart 1.3 revision 34.005 ROM. That picker is session-only, forces the A500 model and is discarded on Back. Choosing AROS during play is also a session override and survives Restart even when a library default exists. Otherwise, launch and Restart use the selected library firmware and current settings.

Only curated settings are exposed; unsupported core options are not presented as working RasterPlay settings. HDF checks establish image validation and delivery to PUAE only. Real mounting and booting from a hard disk have not been verified.

## Verify

Install the [base runtime](../README.md#quick-start) first. From the project root, run the following commands to prepare the test fixtures and run the Node tests.

```sh
python3 demo/make_disk.py
node portable.mjs
node --test tests/*.test.mjs
```

The browser tests use desktop Google Chrome, Python 3.10+, Playwright and Pillow. Install the Python packages in a virtual environment. Use `python3 tests/browser.py --offline` to exercise the portable page with the network disabled. The full set of player tests also needs the extra emulator pack.

- Run `node --test tests/*.test.mjs` for DSK parsing, commands, rescans, search, file access, synthetic Kickstart validation and portable-artifact freshness tests.
- Run `python3 tests/catalogue_browser.py` for the supported systems, installed players, connected library counts and responsive layout.
- Run `python3 tests/art_manager_browser.py` for artwork downloads and manual selections against a simulated provider.
- Run `python3 tests/manage_browser.py` for pairing, folder assignment, editing, rescan, copy, move and undo using temporary files.
- Run `python3 tests/collections_browser.py` for player isolation, membership, version selection and filters.
- Run `python3 tests/settings_browser.py` for setup, profile isolation, shortcuts, per-game overrides, mobile layout and storage failure handling.
- Run `python3 tests/versions_browser.py` for choosing a default version on one device and seeing it on another.
- Run `python3 tests/universal_browser.py` for combined searches, grouped releases, version selection, multi-system launches, favourites and recent games.
- Run `python3 tests/views_browser.py` for Shelf, List, Spotlight, search, view persistence, scroll jumps, favourites and recent launches.
- Run `python3 tests/library_browser.py` to check continuous scrolling, search, favourites, a test-disk launch through the disk API with five unused tracks, Back and error handling in Chrome.
- Run `python3 tests/amiga_browser.py` to boot a generated Amiga two-disk test set, check its screen pixels, type on the Amiga keyboard in both modes, switch disks both ways, and check scroll restoration and per-system favourites.
- Run `python3 tests/kickstart_browser.py` to exercise the synthetic-ROM library, per-player scope, launch/Restart firmware selection, stale EmulatorJS option isolation, failure states and local-only requests in Chrome. This uses clearly marked synthetic fixtures and an EmulatorJS stub, not Commodore firmware.
- Run `python3 tests/kickstart_races_browser.py` for deterministic launch cancellation, cross-tab saves, Web Lock mutation ordering, all-player rollback, missing/damaged ROMs and synthetic HDF API/delivery boundaries. It does not mount or boot a real hard disk.
- Run `node --test tests/systems.test.mjs` (included above) for the system registry, ZIP extraction, signature and size checks, cartridge library scans and the core asset allowlist.
- Run `python3 tests/systems_browser.py` to boot an original synthetic test ROM on 22 systems with the pack installed through **Choose file** and check that it paints its known colour, then check that battery saves are kept per game and survive Back and relaunch. Add system IDs to run a subset. SNES, N64 and Doom have no synthetic ROM; they were checked by hand against real files (title screens, Doom menu, N64 Start), which the repository does not include.
- Run `python3 tests/extra_browser.py` after installing the pack. It runs test programs on Nestopia, DOS and SuperGrafx and checks 48 generic cores through WASM initialisation and file delivery before game execution. This stage uses synthetic firmware and media. It cannot establish commercial game compatibility.
- Run `python3 tests/firmware_browser.py` for local BIOS validation, persistence, regional selection and removal.
- Run `python3 tests/browser.py` with Playwright, Pillow and desktop Chrome installed. This starts its own loopback server. The test uses software WebGL in an isolated headless browser and checks actual screen pixels for the title, gameplay, score and movement. It also checks that saved CPC volume, toolbar visibility, advanced loading timing and Sharp/CRT-TV preferences reach RVMPlayer. Two renamed copies of the test disk exercise filenames seen in the CPC trial. They do not test the commercial games.

Leave the library variables unset to play local files only.

## Runtime

The unmodified [CPC 6128 browser bundle](https://cdn.rvmplayer.org/rvmplayer.cpc6128.0.1.1.min.js) is kept locally with its [licence](../vendor/RVMPlayer-LICENSE.txt). SHA-256 is `7fbbd9de86a9d58da28a5fee6b22c6d5c5697c7b9c7f1bd2d9e4cc1fdfbe1cf7`. The adapter depends on the specific build's diskLoaded event, start control, worker state and toolbar video/volume elements. Re-run browser tests before changing versions. A mounted disk or a moving frame alone does not establish gameplay.

The Amiga player uses a fixed local copy of [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) 4.3.0 and the [PUAE build](https://github.com/EmulatorJS/libretro-uae) 2.0.3. After installation, see `vendor/amiga/LICENSE.txt` and `vendor/amiga/cores/license.txt` for their licences. The assets came from the EmulatorJS nightly distribution. RasterPlay does not fetch updates. The core is unpacked in advance to avoid dynamic JavaScript evaluation in the 7z loader. Its WebAssembly file is served gzip-compressed with its original contents. The frontend adapter uses version-specific interfaces. Verify the boot and swap tests after updates.

| Source under [the distribution directory](https://cdn.emulatorjs.org/nightly/data/) | SHA-256 of original download |
|---|---|
| emulator.min.js | `6386797afc2ea5fc47ebe1a6efd374b8f039150e5ef0d4ab43f009b399863456` |
| emulator.css | `63b0be997fb3c94b5522fba91e87fbd4643a3cc84e240db4677a5fb0bf8f62d3` |
| cores/puae-legacy-wasm.data | `187d64087f5f57b25749ce6618436c38783643023dec1b2eb620be892715f92f` |

The other base systems use the same EmulatorJS frontend. The installer unpacks the [cores in the inventory](../THIRD_PARTY.md#core-inventory) from the nightly distribution into `vendor/ejs/cores/<core>/` (`core.js`, a gzip-compressed `core.wasm`, `core.json`, `build.json` and the licence). [The runtime manifest](../tools/runtime.sha256) records the SHA-256 of each original `<core>-legacy-wasm.data` download. The Doom core also needs `prboom.wad`, its GPL resource file, taken unchanged from [libretro-prboom](https://github.com/libretro/libretro-prboom). Supply your own game WAD. The Stella 2014 package has no licence file, so `vendor/ejs/cores/stella2014/license.txt` records its GPL-2.0 licence and source.

## Portable edition

After installing the base runtime, run `node portable.mjs` for personal use. The resulting file embeds RVMPlayer and its firmware. Review the [third-party terms](../THIRD_PARTY.md) before sharing any build. Copy `Replay-CPC.html` to your PC and open that file in desktop Chrome. The emulator and local disk picker work offline; there is no built-in game. Settings are only available in the served edition. The export uses keyboard controls and embeds the audio module to handle Chrome’s local file restrictions. It includes the RVMPlayer licence. It is separate from the HTTPS service.

Rebuild with `node portable.mjs`. After changing the app or vendor bundle, run `node --test tests/*.test.mjs` to catch a stale export, then `python3 tests/browser.py --offline` to check the export with browser networking disabled and assert that it makes no HTTP requests. For a running LAN instance use `python3 tests/browser.py --url https://your-replay-host/` with the actual trusted URL.
