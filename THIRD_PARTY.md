# Third-party software and artwork

This repository contains RasterPlay source, test programs, screenshots and a copy of the RVMPlayer notice. It excludes downloaded runtimes, the generated portable page, commercial games, BIOS images and downloaded artwork. The installers fetch files directly from their upstream hosts.

## Before you share a build

Each player, core, firmware image and artwork collection has its own terms. For example, [Snes9x restricts commercial use](https://github.com/snes9xgit/snes9x/blob/master/LICENSE). The RasterPlay adapter imports and extends [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS), which is [licensed under GPLv3](https://github.com/EmulatorJS/EmulatorJS/blob/main/LICENSE). Review the terms of the combined software, including notices and corresponding source obligations, before distributing builds or serving player files to others. The checksums identify downloads. They do not establish rights to redistribute them or identify exact source revisions.

- [RVMPlayer](https://retrovirtualmachine.org/rvmplayer/) by Juan Carlos González Amestoy powers the CPC player. See the [BSD notice](vendor/RVMPlayer-LICENSE.txt). Its browser bundle embeds CPC firmware and compression code. The generated offline HTML embeds that bundle too. Check the rights to all components, including firmware and [Pako](https://github.com/nodeca/pako/blob/master/LICENSE), before sharing either file.
- [EmulatorJS nightly](https://cdn.emulatorjs.org/nightly/data/) supplies the frontend, PUAE and the other cores. The base [download manifest](tools/runtime.sha256) pins full URLs and hashes. The [extra manifest](tools/extra.sha256) lists files from the [cores directory](https://cdn.emulatorjs.org/nightly/data/cores/), including the PPSSPP assets. The local frontend licence is in `vendor/amiga/LICENSE.txt`.
- The [PrBoom resource WAD](https://github.com/libretro/libretro-prboom/tree/ab781e69a8bdb1e8b086df960b09a786f69850f1) is engine data. Supply your own playable WAD.
- Both installers use [py7zr](https://github.com/miurahr/py7zr) to extract verified archives. The browser tests use [Playwright](https://github.com/microsoft/playwright-python) and [Pillow](https://github.com/python-pillow/Pillow).
- Optional artwork comes from [Libretro Thumbnails](https://github.com/libretro-thumbnails), the [LaunchBox Games Database](https://gamesdb.launchbox-app.com/), the [Internet Archive](https://archive.org/details/softwarelibrary_cpc), [progetto-SNAPS](https://github.com/AntoPISA/MAME_SnapTitles) and [Slot Art](https://github.com/felipecpaiva/slot-nes-snes-art), which credits ScreenScraper. Game artwork belongs to its respective rights holders. Check the provider terms before downloading or sharing artwork.

## Core inventory

These links come from the installed packages’ `core.json` files. Look for `license.txt` alongside each file under `vendor/amiga/cores`, `vendor/ejs/cores/<id>` or `vendor/ejs/extra/<id>`. Where the upstream archive omits a licence, the installer writes a reference to the source project. Check those terms directly.

| Core and upstream repository | Install | Licence information |
| --- | --- | --- |
| [`puae`](https://github.com/EmulatorJS/libretro-uae) | Base | Upstream text |
| [`beetle_vb`](https://github.com/EmulatorJS/beetle-vb-libretro) | Base | Upstream text |
| [`fceumm`](https://github.com/EmulatorJS/libretro-fceumm) | Base | Upstream text |
| [`fuse`](https://github.com/EmulatorJS/fuse-libretro) | Base | Upstream text |
| [`gambatte`](https://github.com/EmulatorJS/gambatte-libretro) | Base | Upstream text |
| [`genesis_plus_gx`](https://github.com/EmulatorJS/Genesis-Plus-GX) | Base | Upstream text |
| [`mednafen_ngp`](https://github.com/EmulatorJS/beetle-ngp-libretro) | Base | Upstream text |
| [`mednafen_pce`](https://github.com/EmulatorJS/beetle-pce-libretro) | Base | Upstream text |
| [`mednafen_wswan`](https://github.com/EmulatorJS/beetle-wswan-libretro) | Base | Upstream text |
| [`mgba`](https://github.com/EmulatorJS/mgba) | Base | Upstream text |
| [`mupen64plus_next`](https://github.com/EmulatorJS/mupen64plus-libretro-nx) | Base | Upstream text |
| [`picodrive`](https://github.com/EmulatorJS/picodrive) | Base | Upstream text |
| [`prboom`](https://github.com/EmulatorJS/libretro-prboom) | Base | Upstream text |
| [`prosystem`](https://github.com/EmulatorJS/prosystem-libretro) | Base | Upstream text |
| [`snes9x`](https://github.com/EmulatorJS/snes9x) | Base | Upstream text |
| [`stella2014`](https://github.com/EmulatorJS/stella2014-libretro) | Base | Source reference only |
| [`vice_x64sc`](https://github.com/EmulatorJS/vice-libretro) | Base | Upstream text |
| [`81`](https://github.com/EmulatorJS/81-libretro) | Extra | Upstream text |
| [`a5200`](https://github.com/EmulatorJS/a5200) | Extra | Upstream text |
| [`azahar`](https://github.com/EmulatorJS/azahar) | Extra | Upstream text |
| [`bsnes`](https://github.com/EmulatorJS/bsnes-libretro) | Extra | Upstream text |
| [`crocods`](https://github.com/EmulatorJS/libretro-crocods) | Extra | Upstream text |
| [`desmume`](https://github.com/EmulatorJS/desmume) | Extra | Source reference only |
| [`desmume2015`](https://github.com/EmulatorJS/desmume2015) | Extra | Source reference only |
| [`dosbox_pure`](https://github.com/EmulatorJS/dosbox-pure) | Extra | Upstream text |
| [`fbalpha2012_cps1`](https://github.com/EmulatorJS/fbalpha2012_cps1) | Extra | Source reference only |
| [`fbalpha2012_cps2`](https://github.com/EmulatorJS/fbalpha2012_cps2) | Extra | Source reference only |
| [`fbneo`](https://github.com/EmulatorJS/FBNeo) | Extra | Upstream text |
| [`freeintv`](https://github.com/EmulatorJS/FreeIntv) | Extra | Upstream text |
| [`gearcoleco`](https://github.com/EmulatorJS/Gearcoleco) | Extra | Upstream text |
| [`genesis_plus_gx_wide`](https://github.com/EmulatorJS/Genesis-Plus-GX-Wide) | Extra | Upstream text |
| [`handy`](https://github.com/EmulatorJS/libretro-handy) | Extra | Source reference only |
| [`mame2003`](https://github.com/EmulatorJS/mame2003-libretro) | Extra | Upstream text |
| [`mame2003_plus`](https://github.com/EmulatorJS/mame2003-plus-libretro) | Extra | Upstream text |
| [`mednafen_pcfx`](https://github.com/EmulatorJS/beetle-pcfx-libretro) | Extra | Upstream text |
| [`melonds`](https://github.com/EmulatorJS/melonDS) | Extra | Upstream text |
| [`nestopia`](https://github.com/EmulatorJS/nestopia) | Extra | Upstream text |
| [`opera`](https://github.com/EmulatorJS/opera-libretro) | Extra | Source reference only |
| [`parallel_n64`](https://github.com/EmulatorJS/parallel-n64) | Extra | Source reference only |
| [`pcsx_rearmed`](https://github.com/EmulatorJS/pcsx_rearmed) | Extra | Upstream text |
| [`ppsspp`](https://github.com/EmulatorJS/ppsspp) | Extra | Upstream text |
| [`smsplus`](https://github.com/EmulatorJS/smsplus-gx) | Extra | Source reference only |
| [`vice_x128`](https://github.com/EmulatorJS/vice-libretro) | Extra | Upstream text |
| [`vice_x64`](https://github.com/EmulatorJS/vice-libretro) | Extra | Upstream text |
| [`vice_xpet`](https://github.com/EmulatorJS/vice-libretro) | Extra | Upstream text |
| [`vice_xplus4`](https://github.com/EmulatorJS/vice-libretro) | Extra | Upstream text |
| [`vice_xvic`](https://github.com/EmulatorJS/vice-libretro) | Extra | Upstream text |
| [`virtualjaguar`](https://github.com/EmulatorJS/virtualjaguar-libretro) | Extra | Source reference only |
| [`yabause`](https://github.com/EmulatorJS/yabause) | Extra | Source reference only |
