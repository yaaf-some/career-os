import gzip
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import subprocess
import unittest

spec = importlib.util.spec_from_file_location("portable_demo", Path(__file__).with_name("portable-demo.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PortableTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.archive = self.root/"demo.tar.gz"
        self.dest = self.root/"verified"
        self.source = {"head": "a"*40, "tree": "b"*40, "lock_sha256": "c"*64, "fixtures": {"f": "d"*64}}
        self.versions = {"node": "v24", "pnpm": "12.29.0", "vite": "8.4.5"}
        self.blobs = {"index.html": b"<html>hi</html>", "assets/main.js": b"console.log('hi')"}
        self.good = module.archive_bytes(self.blobs, self.source, self.versions)

    def check(self, data, expected=None, source=None):
        self.archive.write_bytes(data)
        return module.verify(self.archive, expected or module.sha(data), source or self.source, self.dest)

    def reject(self, data, reason, expected=None, source=None):
        with self.assertRaisesRegex(ValueError, reason):
            self.check(data, expected, source)
        self.assertFalse(self.dest.exists())

    def rewrite(self, mutation):
        with tarfile.open(fileobj=io.BytesIO(self.good), mode="r:gz") as t:
            rows = [(m, t.extractfile(m).read()) for m in t.getmembers()]
        rows = mutation(rows)
        dest = io.BytesIO()
        with gzip.GzipFile(fileobj=dest, mode="wb", mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w|", format=tarfile.USTAR_FORMAT) as t:
                for m, b in rows:
                    if m.isfile():
                        m.size = len(b)
                    t.addfile(m, io.BytesIO(b) if m.isfile() else None)
        return dest.getvalue()

    def test_deterministic_and_restore(self):
        self.assertEqual(self.good, module.archive_bytes(dict(reversed(list(self.blobs.items()))), self.source, self.versions))
        result = self.check(self.good)
        self.assertEqual(result["files"], 2)
        self.assertEqual((self.dest/"dist-demo/assets/main.js").read_bytes(), self.blobs["assets/main.js"])

    def test_corruption_before_extraction(self):
        data = bytearray(self.good)
        data[len(data)//2] ^= 1
        self.reject(bytes(data), "archive digest mismatch", module.sha(self.good))

    def test_wrong_tree(self):
        self.reject(self.good, "scope/source mismatch", source={**self.source, "tree": "e"*40})

    def test_wrong_valid_asset_inside_archive(self):
        bad = self.rewrite(lambda rows: [(m, b"altered!") if m.name.endswith("main.js") else (m,b) for m,b in rows])
        self.reject(bad, "asset digest mismatch")

    def test_traversal(self):
        def mutation(rows):
            rows[0][0].name = "../outside"
            return rows
        self.reject(self.rewrite(mutation), "unsafe archive path")

    def test_duplicate(self):
        self.reject(self.rewrite(lambda rows: rows + [rows[0]]), "duplicate/member limit")

    def test_symlink(self):
        def mutation(rows):
            rows[0][0].type = tarfile.SYMTYPE
            rows[0][0].linkname = "/tmp"
            rows[0][0].size = 0
            return rows
        self.reject(self.rewrite(mutation), "unsafe member type")

    def test_extra(self):
        def mutation(rows):
            m = tarfile.TarInfo("extra.txt")
            m.mode = 0o644
            return rows + [(m,b"x")]
        self.reject(self.rewrite(mutation), "member set mismatch")

    def test_missing_asset(self):
        self.reject(self.rewrite(lambda rows: [r for r in rows if not r[0].name.endswith("main.js")]), "member set mismatch")

    def test_real_git_identity_and_dirty_rejection(self):
        repo = self.root/"repo"
        repo.mkdir()
        subprocess.run(["git","init","-q",str(repo)],check=True)
        for name in (*module.FIXTURES, "pnpm-lock.yaml"):
            p=repo/name
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_text(name)
        subprocess.run(["git","-C",str(repo),"add","."],check=True)
        subprocess.run(["git","-C",str(repo),"-c","user.name=Fixture","-c","user.email=fixture@example.com","commit","-qm","fixture"],check=True)
        head=module.git(repo,"rev-parse","HEAD").decode().strip()
        source=module.identity(repo,head)
        self.assertEqual(source["lock_sha256"],module.sha(b"pnpm-lock.yaml"))
        with self.assertRaisesRegex(ValueError,"wrong source HEAD"):
            module.identity(repo,"a"*40)
        (repo/"pnpm-lock.yaml").write_text("mutated")
        with self.assertRaisesRegex(ValueError,"checkout is not clean"):
            module.identity(repo,head)

    def test_existing_destination(self):
        self.dest.mkdir()
        marker = self.dest/"marker"
        marker.write_bytes(b"keep")
        self.archive.write_bytes(self.good)
        with self.assertRaisesRegex(ValueError,"destination already exists"):
            module.verify(self.archive,module.sha(self.good),self.source,self.dest)
        self.assertEqual(marker.read_bytes(),b"keep")


if __name__ == "__main__":
    unittest.main(verbosity=2)
