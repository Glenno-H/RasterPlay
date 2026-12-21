# /// script
# requires-python = ">=3.10"
# dependencies = ["py7zr==1.1.4"]
# ///
"""Install RasterPlay's pinned base runtime from its public upstream sources."""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import py7zr

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
NOTICE = "RVMPlayer-LICENSE.txt"
AMIGA = Path("amiga")
CORES = Path("ejs/cores")
CORE_SUFFIX = "-legacy-wasm.data"
ASSETS = {
    "LICENSE": AMIGA / "LICENSE.txt",
    "emulator.min.js": AMIGA / "src/emulator.js",
    "emulator.css": AMIGA / "emulator.css",
    "prboom.wad": CORES / "prboom/prboom.wad",
    "rvmplayer.cpc6128.0.1.1.min.js": Path("rvmplayer.cpc6128.0.1.1.min.js"),
}
STELLA_NOTICE = """Stella 2014 libretro core (EmulatorJS build).
The EmulatorJS package ships no licence file for this core.
Stella is distributed under the GNU General Public License, version 2.
Source: https://github.com/EmulatorJS/stella2014-libretro
Full licence text: https://www.gnu.org/licenses/old-licenses/gpl-2.0.txt
"""


def fetch(url, digest, target, cache):
    with target.open("wb") as output:
        if cache is None:
            request = Request(url, headers={"User-Agent": "RasterPlay/1.0 (runtime installer)"})
            with urlopen(request, timeout=90) as response:
                shutil.copyfileobj(response, output)
        else:
            with (cache / target.name).open("rb") as source:
                shutil.copyfileobj(source, output)
    with target.open("rb") as source:
        checksum = hashlib.sha256()
        for block in iter(lambda: source.read(1024 * 1024), b""):
            checksum.update(block)
    if checksum.hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch for {target.name}; use the pinned archive with --from-dir")


def unpack_core(archive, output):
    core = archive.name.removesuffix(CORE_SUFFIX)
    basename = "mednafen_vb" if core == "beetle_vb" else core
    js = f"{basename}_libretro.js"
    wasm = f"{basename}_libretro.wasm"
    expected = {js, wasm, "build.json", "core.json"}
    if core != "stella2014":
        expected.add("license.txt")

    folder = output / (AMIGA / "cores" if core == "puae" else CORES / core)
    folder.mkdir(parents=True, exist_ok=True)
    with py7zr.SevenZipFile(archive) as package:
        if sorted(package.getnames()) != sorted(expected):
            raise ValueError(f"Unexpected contents in {archive.name}")
        package.extractall(folder)

    if json.loads((folder / "core.json").read_text(encoding="utf-8"))["name"] != core:
        raise ValueError(f"Wrong core metadata in {archive.name}")
    if core == "stella2014":
        (folder / "license.txt").write_text(STELLA_NOTICE, encoding="utf-8")

    if core != "puae":
        (folder / js).rename(folder / "core.js")
        gzip_name = "core.wasm.gz"
    else:
        gzip_name = wasm + ".gz"
    raw = folder / wasm
    (folder / gzip_name).write_bytes(gzip.compress(raw.read_bytes(), compresslevel=6, mtime=0))
    raw.unlink()


def install(root, cache, vendor=None):
    vendor = vendor or root / "vendor"
    vendor.mkdir(parents=True, exist_ok=True)
    # Stage and verify the complete runtime before publishing files. Keep the
    # staging directory on the same filesystem so each replacement is atomic.
    with TemporaryDirectory(prefix=".raster-runtime-", dir=vendor) as temporary:
        staging = Path(temporary)
        output = staging / "vendor"
        downloads = staging / "downloads"
        downloads.mkdir()
        for line in (HERE / "runtime.sha256").read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            digest, url = line.split()
            name = Path(urlsplit(url).path).name
            download = downloads / name
            print("Verifying", name, flush=True)
            fetch(url, digest, download, cache)
            if name.endswith(CORE_SUFFIX):
                unpack_core(download, output)
            else:
                target = output / ASSETS[name]
                target.parent.mkdir(parents=True, exist_ok=True)
                download.replace(target)
        shutil.copyfile(ROOT / "vendor" / NOTICE, output / NOTICE)
        for path in sorted(output.rglob("*")):
            if path.is_file():
                target = vendor / path.relative_to(output)
                target.parent.mkdir(parents=True, exist_ok=True)
                path.replace(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="Install in this directory")
    parser.add_argument("--vendor-dir", type=Path, help="Install assets directly into this directory")
    parser.add_argument("--from-dir", type=Path, help="Read cached downloads by URL filename")
    args = parser.parse_args()
    args.root.mkdir(parents=True, exist_ok=True)
    try:
        install(args.root, args.from_dir, args.vendor_dir)
    except (OSError, ValueError, py7zr.Bad7zFile) as error:
        parser.exit(1, f"Runtime installation failed: {error}\n")
    print("Installed the base runtime. Restart RasterPlay to pick it up.")


if __name__ == "__main__":
    main()
