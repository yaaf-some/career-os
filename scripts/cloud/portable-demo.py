#!/usr/bin/env python3
"""Pack an exact clean synthetic demo build; verify before promoting to a native capture.
No package install, public upload, deletion, deployment or production data.
"""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

MAX_FILES = 256
MAX_FILE_BYTES = 16 * 1024 * 1024
MAX_TOTAL_BYTES = 32 * 1024 * 1024
FIXTURES = (
    "apps/web/e2e/fixtures.ts",
    "apps/web/scripts/shots.mjs",
    "apps/web/scripts/portable-static.mjs",
    "scripts/cloud/portable-demo.py",
    "apps/worker/src/csp.ts",
    "apps/web/src/app/world/stage/engine/worldConfig.ts",
)


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args])


def identity(repo, head):
    need(re.fullmatch(r"[0-9a-f]{40}", head), "expected full Git SHA")
    need(git(repo, "rev-parse", "HEAD").decode().strip() == head, "wrong source HEAD")
    need(not git(repo, "status", "--porcelain", "--untracked-files=all"), "source checkout is not clean")
    files = {f: sha(git(repo, "show", f"{head}:{f}")) for f in FIXTURES}
    return {
        "head": head,
        "tree": git(repo, "rev-parse", "HEAD^{tree}").decode().strip(),
        "lock_sha256": sha(git(repo, "show", f"{head}:pnpm-lock.yaml")),
        "fixtures": files,
    }


def safe_relative(name):
    p = PurePosixPath(name)
    need(name and not p.is_absolute() and ".." not in p.parts and str(p) == name
         and "\\" not in name and all(part not in ("", ".") for part in p.parts),
         "unsafe archive path")
    return p


def inventory(root):
    need(root.is_dir() and not root.is_symlink(), "invalid build output")
    blobs = {}
    total = 0
    for p in sorted(root.rglob("*")):
        need(not p.is_symlink(), "symlink in build output")
        if p.is_dir():
            continue
        need(p.is_file(), "nonregular build output")
        name = p.relative_to(root).as_posix()
        safe_relative(name)
        size = p.stat().st_size
        total += size
        need(size <= MAX_FILE_BYTES and len(blobs) < MAX_FILES and total <= MAX_TOTAL_BYTES, "asset limits")
        blobs[name] = p.read_bytes()
    need("index.html" in blobs and 0 < len(blobs) <= MAX_FILES, "missing index or file limit")
    need(sum(map(len, blobs.values())) <= MAX_TOTAL_BYTES, "static byte limit")
    return blobs


def archive_bytes(blobs, source, versions):
    manifest = {
        "schema": 1, "scope": "synthetic-demo", "source": source, "versions": versions,
        "command": "VITE_DEMO_MODE=true pnpm exec vite build --outDir <fresh-scratch>",
        "files": [{"path": k, "size": len(v), "sha256": sha(v)} for k, v in sorted(blobs.items())],
    }
    members = {"manifest.json": (json.dumps(manifest, sort_keys=True, separators=(",", ":"))+"\n").encode()}
    members.update({"dist-demo/" + k: v for k, v in blobs.items()})
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", filename="", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w|", format=tarfile.USTAR_FORMAT) as t:
            for name, data in sorted(members.items()):
                entry = tarfile.TarInfo(name)
                entry.size, entry.mode, entry.mtime = len(data), 0o644, 0
                t.addfile(entry, io.BytesIO(data))
    return out.getvalue()


def verify(archive, expected_sha, source, dest):
    need(re.fullmatch(r"[0-9a-f]{64}", expected_sha), "expected SHA256")
    need(archive.is_file() and not archive.is_symlink() and archive.stat().st_size <= MAX_TOTAL_BYTES,
         "invalid archive")
    data = archive.read_bytes()
    need(sha(data) == expected_sha, "archive digest mismatch before extraction")
    need(not dest.exists() and not dest.is_symlink(), "destination already exists")
    need(dest.parent.is_dir() and dest.parent.resolve() == dest.parent, "destination parent must be canonical")
    blobs = {}
    total = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode="r|gz") as t:
        for m in t:
            safe_relative(m.name)
            need(m.type in (tarfile.REGTYPE, tarfile.AREGTYPE) and not m.issparse() and m.mode == 0o644 and not m.pax_headers,
                 "unsafe member type/mode")
            need(m.name not in blobs and len(blobs) < MAX_FILES + 1, "duplicate/member limit")
            need(0 <= m.size <= MAX_FILE_BYTES, "member byte limit")
            total += m.size
            need(total <= MAX_TOTAL_BYTES + MAX_FILE_BYTES, "archive byte limit")
            blob = t.extractfile(m).read()
            need(len(blob) == m.size, "truncated member")
            blobs[m.name] = blob
    manifest = json.loads(blobs.get("manifest.json", b"null"))
    need(isinstance(manifest, dict) and manifest.get("schema") == 1
         and manifest.get("scope") == "synthetic-demo" and manifest.get("source") == source,
         "manifest scope/source mismatch")
    expected = {}
    for row in manifest["files"]:
        path = str(safe_relative(row["path"]))
        need(path not in expected, "duplicate manifest path")
        expected[path] = row
    need("index.html" in expected and set(blobs) == {"manifest.json"} | {"dist-demo/"+p for p in expected},
         "manifest member set mismatch")
    need(sum(r["size"] for r in expected.values()) <= MAX_TOTAL_BYTES, "manifest byte limit")
    for path, row in expected.items():
        b = blobs["dist-demo/"+path]
        need(len(b) == row["size"] and sha(b) == row["sha256"], "manifest asset digest mismatch")
    # No writes before all checks. Destination must be exclusive and absent.
    dest.mkdir(mode=0o700)
    for name, blob in blobs.items():
        p = dest / name
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("xb") as f:
            f.write(blob)
        p.chmod(0o644)
        need(sha(p.read_bytes()) == sha(blob), "destination readback mismatch")
    return {"archive_sha256": expected_sha, "manifest_sha256": sha(blobs["manifest.json"]), "files": len(expected),
            "static_bytes": sum(r["size"] for r in expected.values()), **source}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="mode", required=True)
    for mode in ("pack", "verify"):
        p = sub.add_parser(mode)
        p.add_argument("--repo", required=True, type=Path)
        p.add_argument("--head", required=True)
        p.add_argument("--archive", required=True, type=Path)
        if mode == "pack":
            p.add_argument("--scratch", required=True, type=Path)
        else:
            p.add_argument("--sha256", required=True)
            p.add_argument("--dest", required=True, type=Path)
    args = parser.parse_args()
    repo = args.repo.resolve()
    source = identity(repo, args.head)
    if args.mode == "verify":
        print(json.dumps(verify(args.archive, args.sha256, source, args.dest), sort_keys=True))
        return
    archive = args.archive.absolute()
    scratch = args.scratch.resolve()
    need(scratch.is_dir() and not scratch.is_relative_to(repo)
         and archive.parent.resolve() == archive.parent and not archive.is_relative_to(repo)
         and not archive.exists() and not archive.is_symlink(), "pack requires outside-repo fresh archive and scratch")
    need(shutil.disk_usage(scratch).free >= 2 * 1024**3, "scratch headroom below 2GiB")
    need((repo/"node_modules").is_dir() and not (repo/"node_modules").is_symlink(),
         "provision exact standalone frozen closure first")
    for closure in [repo/"node_modules", *repo.glob("apps/*/node_modules"), *repo.glob("packages/*/node_modules")]:
        need(closure.is_dir() and not closure.is_symlink(), "borrowed dependency tree")
        for directory, dirs, files in os.walk(closure, followlinks=False):
            for name in dirs + files:
                q = Path(directory, name)
                if q.is_symlink():
                    actual = q.resolve()
                    need(actual.is_relative_to(repo) and actual.exists(), "dependency link escapes or is broken")
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "SYSTEMROOT")}
    env["VITE_DEMO_MODE"] = "true"
    web = repo/"apps/web"
    def cmd(*argv):
        return subprocess.check_output(argv, cwd=web, env=env, text=True).strip()
    pnpm = cmd("pnpm", "--version")
    need(json.loads((repo/"package.json").read_text())["packageManager"] == "pnpm@"+pnpm,
         "pinned pnpm mismatch")
    versions = {"pnpm": pnpm, "node": cmd("node", "--version"),
                "vite": cmd("pnpm", "exec", "vite", "--version")}
    dest = Path(tempfile.mkdtemp(prefix="portable-demo-build-", dir=scratch))/"dist-demo"
    subprocess.run(["pnpm", "exec", "vite", "build", "--outDir", str(dest)], cwd=web,
                   env=env, check=True, stdout=sys.stderr)
    need(identity(repo, args.head) == source, "source changed during build")
    packed = archive_bytes(inventory(dest), source, versions)
    with archive.open("xb") as f:
        f.write(packed)
    print(json.dumps({"archive_sha256": sha(packed), "archive_bytes": len(packed),
                      "source": source, "versions": versions}, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, tarfile.TarError, subprocess.CalledProcessError, KeyError, TypeError) as exc:
        print("portable-demo:", exc, file=sys.stderr)
        sys.exit(1)
