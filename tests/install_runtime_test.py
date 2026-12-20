"""Run with uv run --with py7zr==1.1.4 python tests/install_runtime_test.py."""

import contextlib
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import py7zr

TOOLS = Path(__file__).resolve().parents[1] / "tools"
SPEC = importlib.util.spec_from_file_location("install_runtime", TOOLS / "install-runtime.py")
runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime)


class InstallRuntimeTest(unittest.TestCase):
    def test_cached_install_layout_and_failed_rerun(self):
        with TemporaryDirectory() as directory:
            temp = Path(directory)
            cache = temp / "cache"
            cache.mkdir()
            tools = temp / "tools"
            tools.mkdir()
            root = temp / "checkout"
            (root / "vendor").mkdir(parents=True)
            (root / "vendor" / runtime.NOTICE).write_bytes(b"RVM licence\n")
            unrelated = root / "vendor/ejs/extra/keep"
            unrelated.parent.mkdir(parents=True)
            unrelated.write_bytes(b"optional runtime\n")

            for name in runtime.ASSETS:
                (cache / name).write_bytes(name.encode())
            for core, upstream_name in [
                ("puae", "puae"),
                ("beetle_vb", "mednafen_vb"),
                ("stella2014", "stella2014"),
            ]:
                with py7zr.SevenZipFile(cache / (core + runtime.CORE_SUFFIX), "w") as pack:
                    pack.writestr(b"core javascript", upstream_name + "_libretro.js")
                    pack.writestr(b"\x00asm", upstream_name + "_libretro.wasm")
                    pack.writestr(b"{}", "build.json")
                    pack.writestr(json.dumps({"name": core}), "core.json")
                    if core != "stella2014":
                        pack.writestr(b"core licence", "license.txt")

            # Put a direct download last so the whole pack is staged before it fails.
            last = cache / "prboom.wad"
            downloads = sorted(set(cache.iterdir()) - {last}) + [last]
            manifest = [
                f"{hashlib.sha256(path.read_bytes()).hexdigest()} https://example.invalid/{path.name}\n"
                for path in downloads
            ]
            (tools / "runtime.sha256").write_text("".join(manifest), encoding="utf-8")

            with patch.object(runtime, "HERE", tools), patch.object(runtime, "ROOT", root):
                with contextlib.redirect_stdout(io.StringIO()):
                    runtime.install(root, cache)
                    before = self.snapshot(root)
                    runtime.install(root, cache)
                    self.assertEqual(self.snapshot(root), before)
                    last.write_bytes(b"wrong WAD")
                    with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for prboom.wad"):
                        runtime.install(root, cache)
                    self.assertEqual(self.snapshot(root), before)

            for name, path in runtime.ASSETS.items():
                self.assertEqual(before[path], name.encode())
            for wasm in [
                "amiga/cores/puae_libretro.wasm.gz",
                "ejs/cores/beetle_vb/core.wasm.gz",
                "ejs/cores/stella2014/core.wasm.gz",
            ]:
                self.assertEqual(gzip.decompress(before[Path(wasm)]), b"\x00asm")
            self.assertEqual(before[Path("amiga/cores/puae_libretro.js")], b"core javascript")
            self.assertEqual(before[Path("ejs/cores/beetle_vb/core.js")], b"core javascript")
            self.assertIn(b"GNU General Public License", before[Path("ejs/cores/stella2014/license.txt")])
            self.assertEqual(before[Path("ejs/extra/keep")], b"optional runtime\n")
            self.assertEqual(before[Path(runtime.NOTICE)], b"RVM licence\n")

    @staticmethod
    def snapshot(root):
        vendor = root / "vendor"
        return {p.relative_to(vendor): p.read_bytes() for p in vendor.rglob("*") if p.is_file()}


if __name__ == "__main__":
    unittest.main()
