"""Synthetic-only tests of production release decision and payload scripts."""
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile

SCRIPTS = Path(__file__).resolve().parent
RANGE = SCRIPTS / "release-range.py"
PAYLOAD = SCRIPTS / "release-payload.py"
PREPARE = SCRIPTS / "prepare-deploy.py"


def call(script, *args, cwd=None, env=None):
    return subprocess.run([sys.executable, script, *map(str, args)], cwd=cwd, env=env,
                          text=True, capture_output=True, timeout=15)


class Fixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="release-boundary-")
        self.root = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.com")
        self.git("config", "commit.gpgsign", "false")

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def write(self, path, data="fixture\n"):
        p = self.root / path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(data)

    def commit(self, label):
        self.git("add", "-A")
        self.git("commit", "-qm", label)
        return self.git("rev-parse", "HEAD")

    def ok(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def refused(self, result):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertEqual(result.stdout, "")


class RangeTests(Fixture):
    def setUp(self):
        super().setUp()
        self.write("apps/web/src/main.ts")
        self.initial = self.commit("initial known deployment")
        self.bin = self.root / "fake-bin"
        self.bin.mkdir()
        # Controlled read-only GitHub replies, never real credentials/API calls.
        gh = self.bin / "gh"
        gh.write_text("""#!/usr/bin/env python3
import json,os,sys
with open(os.environ['FIXTURE_REPLIES']) as f: replies=json.load(f)
with open(os.environ['FIXTURE_CALLS'],'a') as f:f.write(sys.argv[-1]+'\\n')
value=replies.get(sys.argv[-1])
if value is None:sys.exit(3)
print(json.dumps(value))
""")
        gh.chmod(0o700)
        self.replies = self.root / ".git/replies"
        self.calls = self.root / ".git/calls"
        self.repo = "fixture/example"
        self.env = {**os.environ, "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
                    "FIXTURE_REPLIES": str(self.replies), "FIXTURE_CALLS": str(self.calls),
                    "EVENT": "push", "REF": "refs/heads/main", "REPO": self.repo}
        # Do not commit the synthetic executable.
        shutil.move(self.bin, self.root / ".git/fake-bin")
        self.bin = self.root / ".git/fake-bin"
        self.env["PATH"] = str(self.bin) + os.pathsep + os.environ["PATH"]

    def history(self, entries, manual=()):
        data = {}
        for wf, items, name in (("release.yml", entries, "Deploy / Deploy to Cloudflare"),
                                ("deploy.yml", manual, "Deploy to Cloudflare")):
            history = []
            for ident, sha, conclusion, time in items:
                at = f"2026-01-01T00:00:{time:02d}Z"
                history.append({"id": ident, "head_branch": "main", "head_sha": sha,
                                "status": "completed", "updated_at": at})
                jobs = [] if conclusion == "no-job" else [{"name": name, "conclusion": conclusion,
                                                            "status": "completed", "completed_at": at}]
                data[f"repos/{self.repo}/actions/runs/{ident}/jobs?filter=all&per_page=100"] = {
                    "total_count": len(jobs), "jobs": jobs}
            data[f"repos/{self.repo}/actions/workflows/{wf}/runs?branch=main&status=completed&per_page=30"] = {
                "workflow_runs": history}
        self.replies.write_text(json.dumps(data))

    def decide(self, before, head, script=RANGE, **overrides):
        return call(script, cwd=self.root, env={**self.env, "BEFORE": before, "SHA": head, **overrides})

    def test_docs_test_workflow_skip_and_failed_runtime_catchup(self):
        self.write("apps/web/src/main.ts", "changed")
        failed = self.commit("runtime failed")
        self.write("apps/web/src/__tests__/fixtures/test.json")
        self.write("apps/web/e2e/app.spec.ts")
        self.write("apps/worker/test/fixture.ts")
        self.write("packages/assets/test/verify.test.mjs")
        self.write("apps/web/src/app/example.test.ts")
        self.write("apps/web/playwright.catch.config.ts")
        self.write("docs/README.md")
        self.write(".github/deploy-toolchain/package.json")
        self.write(".github/actions/setup-workspace/action.yml")
        self.write("scripts/check.sh")
        skipped = self.commit("docs/test/security workflow only")
        # No history request at all, even with earlier unsuccessful runtime.
        self.assertEqual(self.ok(self.decide(failed, skipped)), "runtime=false\nsince=\n")
        self.assertFalse(self.calls.exists())
        self.write("apps/web/vite.config.ts")
        latest = self.commit("next runtime")
        self.history([(3, skipped, "no-job", 30), (2, failed, "failure", 20),
                      (1, self.initial, "success", 10)])
        self.assertEqual(self.ok(self.decide(skipped, latest)), f"runtime=true\nsince={self.initial}\n")
        # Deliberately broken immediate classifier must be caught by same skip expectation.
        mutant = self.root / ".git/range-mutant.py"
        mutant.write_text(RANGE.read_text().replace("return any(flags)", "return True"))
        self.assertNotEqual(self.decide(failed, skipped, mutant).stdout, "runtime=false\nsince=\n")

    def test_runtime_paths_deletion_rename_and_direct_manual_anchor(self):
        prior = self.initial
        for index, path in enumerate(("apps/web/src/testSail.ts", "apps/web/cloudflare.config.ts",
                                      "apps/worker/migrations/0001_fixture.sql", "packages/assets/model.glb",
                                      "apps/web/public/readme.md", "apps/web/package.json",
                                      "pnpm-lock.yaml", ".npmrc"), 1):
            self.write(path)
            head = self.commit(f"runtime {index}")
            self.history([], [(1, prior, "success", 10)])
            self.assertEqual(self.ok(self.decide(prior, head)), f"runtime=true\nsince={prior}\n")
            prior = head
        (self.root / "docs").mkdir()
        self.git("mv", "apps/web/src/main.ts", "docs/main.ts")
        head = self.commit("rename runtime to docs")
        self.history([(1, prior, "success", 10)])
        self.assertEqual(self.ok(self.decide(prior, head)), f"runtime=true\nsince={prior}\n")
        self.git("rm", "apps/web/public/readme.md")
        deleted = self.commit("delete runtime")
        self.history([(1, head, "success", 10)])
        self.assertEqual(self.ok(self.decide(head, deleted)), f"runtime=true\nsince={head}\n")

    def test_unknown_range_history_api_nonmain_fail_closed(self):
        self.write("apps/web/src/main.ts", "changed")
        head = self.commit("runtime")
        self.history([(1, self.initial, "skipped", 10)])
        self.refused(self.decide(self.initial, head))
        self.history([])
        self.refused(self.decide(self.initial, head))
        self.replies.write_text("{}")
        self.refused(self.decide(self.initial, head))
        self.refused(self.decide("0" * 40, head))
        self.refused(self.decide(self.initial, self.initial))
        self.refused(self.decide(self.initial, head, REF="refs/heads/fixture"))
        self.write("scripts/new-build-helper.sh")
        new = self.commit("unclassified")
        self.refused(self.decide(head, new))
        self.assertEqual(self.ok(self.decide("", new, EVENT="workflow_dispatch")), "runtime=true\nsince=\n")
        self.refused(self.decide("", new, EVENT="workflow_dispatch", REF="refs/heads/fixture"))


class PayloadTests(Fixture):
    def zip(self, entries, name="payload.zip"):
        p = self.root / name
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(p, "w") as out:
                for k, v in entries:
                    out.writestr(k, v)
        return p

    def unpack(self, entries, label, script=PAYLOAD):
        return call(script, "unpack", self.zip(entries, label + ".zip"), self.root / label)

    def valid(self):
        return [("bundle/index.js", b"export default {};"), ("assets/index.html", b"<html></html>")]

    def test_roundtrip_only_data_no_build_config(self):
        source = self.root / "source"
        for name, data in self.valid():
            p = source / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        (source / "worker.config.json").write_text('{"fixture":true}')
        (source / "bundle/index.js.map").write_text("{}")
        archive = self.root / "pack.zip"
        self.ok(call(PAYLOAD, "pack", source, archive))
        out = self.root / "out"
        self.ok(call(PAYLOAD, "unpack", archive, out))
        self.assertEqual({p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file()},
                         {name for name, _ in self.valid()})
        for name, data in self.valid():
            self.assertEqual((out / name).read_bytes(), data)
            self.assertFalse((out / name).stat().st_mode & 0o111)

    def test_unexpected_archive_paths_metadata_and_mutation(self):
        for label, extra in (("config", "worker.config.json"), ("migration", "0001_fixture.sql"),
                             ("tool", "cf-entry.txt"), ("hidden", "assets/.fixture"),
                             ("unsafe", "assets/../fixture.txt"), ("map", "bundle/index.js.map"),
                             ("extra_bundle", "bundle/other.js"), ("dup", "assets/index.html")):
            with self.subTest(label=label):
                self.refused(self.unpack(self.valid() + [(extra, b"x")], label))
        info = zipfile.ZipInfo("assets/fixture.txt")
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        self.refused(self.unpack(self.valid() + [(info, b"fixture")], "symlink"))
        self.refused(self.unpack([("bundle/index.js", b"x")], "missing"))
        self.refused(self.unpack([("bundle/index.js", b"x"), ("assets/Index.html", b"x")], "required-case"))
        self.refused(self.unpack(self.valid() + [("assets/Index.html", b"x")], "folded-duplicate"))
        self.refused(self.unpack(self.valid() + [(f"assets/{i}.txt", b"x") for i in range(512)], "count"))
        self.refused(self.unpack([("bundle/index.js", b"export default {};\n//# sourceMappingURL=fixture.map"),
                                  ("assets/index.html", b"x")], "source-map-reference"))
        # Benign negative control: restore acceptance of unexpected config and prove
        # the exact rejection expectation notices the changed behavior.
        mutant = self.root / "payload-mutant.py"
        mutant.write_text(PAYLOAD.read_text().replace('if name == "bundle/index.js":',
                                                       'if name in ("bundle/index.js", "worker.config.json"):'))
        bad = self.unpack(self.valid() + [("worker.config.json", b"{}")], "mutant", mutant)
        with self.assertRaises(AssertionError):
            self.refused(bad)
        self.assertTrue((self.root / "mutant/worker.config.json").exists())


class ReviewedInputsTests(Fixture):
    def test_exact_git_objects_not_worktree_or_candidate(self):
        paths = [".github/deploy-toolchain/package.json", ".github/deploy-toolchain/pnpm-lock.yaml",
                 ".github/deploy-toolchain/prepare-output.mjs", ".github/scripts/service-clients.sh",
                 "apps/web/cloudflare.config.ts", "apps/worker/migrations/0001_fixture.sql"]
        for path in paths:
            self.write(path, "reviewed")
        self.write("apps/web/package.json", "not a deploy input")
        sha = self.commit("reviewed inputs")
        for path in paths:
            self.write(path, "changed working tree")
        out = self.root / "isolated"
        self.ok(call(PREPARE, out, sha, cwd=self.root))
        for path in paths:
            self.assertEqual((out / path).read_text(), "reviewed")
        self.assertEqual(json.loads((out / "apps/web/package.json").read_text()),
                         {"type": "module", "private": True})
        self.refused(call(PREPARE, self.root / "wrong", "0" * 40, cwd=self.root))
        (self.root / paths[-1]).unlink()
        (self.root / paths[-1]).symlink_to("fixture")
        bad_sha = self.commit("nonregular migration")
        self.refused(call(PREPARE, self.root / "bad", bad_sha, cwd=self.root))


class WorkflowWiringTests(unittest.TestCase):
    def test_protected_boundary_wiring(self):
        import yaml
        deploy = yaml.safe_load((SCRIPTS.parent / "workflows/deploy.yml").read_text())["jobs"]
        release = yaml.safe_load((SCRIPTS.parent / "workflows/release.yml").read_text())["jobs"]
        self.assertEqual(release["changes"]["outputs"]["runtime"], "${{ steps.range.outputs.runtime }}")
        self.assertIn("release-range.py", release["changes"]["steps"][-1]["run"])
        self.assertIn("needs.changes.outputs.runtime == 'true'", release["deploy"]["if"])
        def verify(job):
            self.assertEqual(job["environment"], "production")
            self.assertNotIn("env", job)
            steps = job["steps"]
            download = next(i for i, step in enumerate(steps) if "download-artifact@" in step.get("uses", ""))
            self.assertTrue(steps[download]["with"]["skip-decompress"])
            self.assertEqual(steps[download]["with"]["name"], "release-payload.zip")
            self.assertNotEqual(steps[download]["with"]["path"], ".")
            install = next(i for i, step in enumerate(steps) if "pnpm install" in step.get("run", ""))
            validate = next(i for i, step in enumerate(steps) if "release-payload.py unpack" in step.get("run", ""))
            first_secret = next(i for i, step in enumerate(steps) if "secrets." in json.dumps(step))
            self.assertLess(install, download)
            self.assertLess(download, validate)
            self.assertLess(validate, first_secret)
            self.assertIn("--ignore-scripts", steps[install]["run"])
            self.assertIn("prepare-deploy.py", steps[install]["run"])
            self.assertIn("prepare-output.mjs", steps[validate]["run"])
            self.assertIn("cf deploy --prebuilt --dry-run", steps[validate]["run"])
        verify(deploy["deploy"])
        upload = next(step for step in deploy["build"]["steps"] if "upload-artifact@" in step.get("uses", ""))
        self.assertFalse(upload["with"]["archive"])
        self.assertTrue(upload["with"]["path"].endswith("/release-payload.zip"))
        # If the actual workflow were rewired to its worktree, the wiring test fails.
        bad = json.loads(json.dumps(deploy["deploy"]))
        next(step for step in bad["steps"] if "download-artifact@" in step.get("uses", ""))["with"]["path"] = "."
        with self.assertRaises(AssertionError):
            verify(bad)


if __name__ == "__main__":
    unittest.main(verbosity=2)
