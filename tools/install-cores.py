# /// script
# requires-python = ">=3.10"
# dependencies = ["py7zr==1.1.4"]
# ///
"""Install the optional pinned EmulatorJS pack, without fetching any games or BIOS."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen

import py7zr

HERE = Path(__file__).resolve().parent
DEST = HERE.parent / "vendor/ejs/extra"
CDN = "https://cdn.emulatorjs.org/nightly/data/cores/"
# Some EmulatorJS packages ship no licence file. Point to the actual upstream
# repository, without declaring any permission to redistribute these downloads.
NOTICES = {
    "handy": "Zlib", "opera": "LGPL / non-commercial",
    "yabause": "GPL-2.0-or-later", "virtualjaguar": "GPLv3",
    "desmume": "GPLv2", "desmume2015": "GPLv2", "parallel_n64": "GPLv2",
    "smsplus": "GPLv2", "fbalpha2012_cps1": "Non-commercial",
    "fbalpha2012_cps2": "Non-commercial",
}


def unpack(archive, folder):
    core = folder.name
    with py7zr.SevenZipFile(archive) as data:
        expected = {core + "_libretro.js", core + "_libretro.wasm", "build.json", "core.json"}
        if core not in NOTICES:
            expected.add("license.txt")
        if set(data.getnames()) != expected:
            raise ValueError(f"Unexpected files in {archive.name}")
        data.extractall(folder)
    meta = json.loads((folder / "core.json").read_text())
    if meta["name"] != core:
        raise ValueError(f"Wrong core in {archive.name}")
    if core in NOTICES:
        (folder / "license.txt").write_text(
            f"{core} — {meta['repo']}\nThe upstream archive omits its licence text.\n"
            f"Libretro metadata lists {NOTICES[core]}. Review upstream terms before redistribution.\n"
            f"https://github.com/libretro/libretro-core-info/blob/master/{core}_libretro.info\n")
    (folder / (core + "_libretro.js")).rename(folder / "core.js")
    wasm = folder / (core + "_libretro.wasm")
    (folder / "core.wasm.gz").write_bytes(gzip.compress(wasm.read_bytes(), compresslevel=6, mtime=0))
    wasm.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-dir", type=Path, help="Read cached archives instead of downloading")
    args = parser.parse_args()
    DEST.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=DEST) as staging:
        temp = Path(staging)
        for line in (HERE / "extra.sha256").read_text().splitlines():
            digest, filename = line.split()
            print("Verifying", filename, flush=True)
            if args.from_dir:
                payload = (args.from_dir / filename).read_bytes()
            else:
                request = Request(CDN + filename, headers={"User-Agent": "RasterPlay/1.0 (optional core installer)"})
                with urlopen(request, timeout=90) as response:
                    payload = response.read(32 * 1024 * 1024)
            if hashlib.sha256(payload).hexdigest() != digest:
                raise SystemExit(f"{filename} has changed. No cores installed. Check upstream or use --from-dir.")
            archive = temp / filename
            archive.write_bytes(payload)
            if filename.endswith(".data"):
                unpack(archive, temp / filename.split("-")[0])
                archive.unlink()
        for path in temp.iterdir():
            if path.is_dir():
                shutil.copytree(path, DEST / path.name, dirs_exist_ok=True)
            else:
                path.replace(DEST / path.name)
    print("Installed the extra pack. Restart RasterPlay to pick it up.")


if __name__ == "__main__":
    main()
