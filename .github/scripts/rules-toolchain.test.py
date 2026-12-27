"""Negative controls for trusted artifact selection, containment and cache behavior."""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location("rules_toolchain", Path(__file__).with_name("rules-toolchain.py"))
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)


class RuleToolchainTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.tmp = Path(scratch.name)
        self.artifact = {"url": "https://nodejs.org/dist/fixture", "sha256": hashlib.sha256(b"fixture").hexdigest(),
                         "max_bytes": 7}

    def test_reviewed_lock(self):
        self.assertEqual(set(rules.load_lock(rules.LOCK)["profiles"]), {"Darwin-arm64", "Linux-x86_64"})

    def test_bad_lock(self):
        lock = rules.load_lock(rules.LOCK)
        file = self.tmp / "lock.json"
        for field, value in (("url", "https://example.com/unknown"), ("sha256", "unknown"),
                             ("max_bytes", 90_000_000)):
            invalid = copy.deepcopy(lock)
            invalid["profiles"]["Linux-x86_64"]["node"][field] = value
            file.write_text(json.dumps(invalid))
            with self.assertRaises(ValueError):
                rules.load_lock(file)
        file.write_text('{"schema":1,"schema":1}')
        with self.assertRaisesRegex(ValueError, "duplicate"):
            rules.load_lock(file)

    def test_bad_redirect(self):
        for url in ("http://github.com/package", "https://wrong.example/package", "https://u:p@github.com/package"):
            with self.assertRaises(ValueError):
                rules.validate_url(url, rules.REDIRECTS)

    def test_missing_no_fetch(self):
        with patch.object(rules, "build_opener") as opener:
            with self.assertRaisesRegex(ValueError, "missing verified cache"):
                rules.cached_artifact(self.tmp, self.artifact, False)
        opener.assert_not_called()

    def test_cached_hash(self):
        file = self.tmp / self.artifact["sha256"]
        file.write_bytes(b"fixture")
        self.assertEqual(rules.cached_artifact(self.tmp, self.artifact, False), file)
        file.write_bytes(b"mutated")
        with patch.object(rules, "build_opener") as opener:
            with self.assertRaisesRegex(ValueError, "hash/size"):
                rules.cached_artifact(self.tmp, self.artifact, True)
        opener.assert_not_called()  # corrupt existing cache must not trigger automatic replacement

    def test_cache_symlink(self):
        real = self.tmp / "real"
        real.write_bytes(b"fixture")
        (self.tmp / self.artifact["sha256"]).symlink_to(real)
        with self.assertRaisesRegex(ValueError, "privately writable"):
            rules.cached_artifact(self.tmp, self.artifact, False)

    def archive(self, names):
        file = self.tmp / "fixture.tar"
        with tarfile.open(file, "w") as archive:
            for name, kind, link in names:
                entry = tarfile.TarInfo(name)
                entry.type = kind
                if link:
                    entry.linkname = link
                if kind == tarfile.REGTYPE:
                    entry.size = 7
                    archive.addfile(entry, io.BytesIO(b"fixture"))
                else:
                    archive.addfile(entry)
        return file

    def test_valid_binary(self):
        file = self.archive([("package/bin/tool", tarfile.REGTYPE, None)])
        result = self.tmp / "tool"
        rules.extract_binary(file, "package/bin/tool", result)
        self.assertEqual(result.read_bytes(), b"fixture")

    def test_tar_escape_and_special(self):
        for names in ([("../escape", tarfile.REGTYPE, None)], [("/absolute", tarfile.REGTYPE, None)],
                      [("root/link", tarfile.SYMTYPE, "../../escape")],
                      [("root/link", tarfile.LNKTYPE, "/absolute")], [("root/device", tarfile.FIFOTYPE, None)],
                      [("root/file", tarfile.REGTYPE, None)] * 2):
            with self.subTest(names=names):
                file = self.archive(names)
                with tarfile.open(file) as archive, self.assertRaises(ValueError):
                    rules.checked_tar(archive)

    def test_wheel_extraction_and_refusal(self):
        wheel = self.tmp / "wheel.zip"
        site = self.tmp / "site"
        with zipfile.ZipFile(wheel, "w") as archive:
            archive.writestr("yaml/__init__.py", "fixture")
        rules.extract_wheel(wheel, site, "6.0.5")
        self.assertEqual((site / "yaml/__init__.py").read_text(), "fixture")
        for member in ("../escape", "yaml/evil.pth", "unknown/setup.py"):
            with zipfile.ZipFile(wheel, "w") as archive:
                archive.writestr(member, "")
            with self.assertRaises(ValueError):
                rules.extract_wheel(wheel, site, "6.0.5")


if __name__ == "__main__":
    unittest.main()
