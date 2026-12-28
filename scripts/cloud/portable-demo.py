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
import stat
import subprocess
import sys
import tarfile
import tempfile

MAX_FILES = 256
MAX_FILE_BYTES = 16 * 1024 * 1024
MAX_TOTAL_BYTES = 32 * 1024 * 1024
MAX_TAR_BYTES = MAX_TOTAL_BYTES + MAX_FILE_BYTES + (MAX_FILES + 1) * 1024 + 10240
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
    # Restrict archive names to the actual static output alphabet. No hidden names,
    # normalization aliases, Windows separators, dot traversal or trailing dots.
    need(isinstance(name, str) and len(name) <= 255 and all(
        re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", part) and not part.endswith(".")
        for part in name.split("/")
    ), "unsafe archive path")
    p = PurePosixPath(name)
    need(not p.is_absolute() and str(p) == name, "unsafe archive path")
    return p


def validate_topology(names):
    """Reject file/dir conflicts and case aliases before any destination writes."""
    files = set()
    dirs = set()
    spelling = {}
    for name in names:
        path = safe_relative(name)
        parts = path.parts
        for i in range(1, len(parts) + 1):
            prefix = "/".join(parts[:i])
            folded = prefix.casefold()
            need(spelling.setdefault(folded, prefix) == prefix, "case-aliased archive path")
            if i == len(parts):
                need(folded not in dirs and folded not in files, "archive file/directory conflict")
                files.add(folded)
            else:
                need(folded not in files, "archive file/directory conflict")
                dirs.add(folded)


def tracked_inputs(repo, head):
    """Exact tracked input closure, apart from task-owned frozen dependency roots.

    Git status omits ignored inputs, assume-unchanged files, and can normalize text.
    Walk names first, never read an untracked/ignored file. Only the Git metadata
    root and explicit workspace dependency roots are skipped. A fresh checkout
    after install, before tests/builds, is required; generated outputs are denied.
    """
    tracked = {}
    for line in git(repo, "ls-tree", "-r", "-z", head).split(b"\0"):
        if not line:
            continue
        fields, path = line.split(b"\t", 1)
        mode, kind, blob = fields.decode("ascii").split()
        name = os.fsdecode(path)
        basename = PurePosixPath(name).name
        need(not basename.startswith(".env") or basename == ".env.example", "tracked runtime environment input denied")
        need(kind == "blob" and mode in ("100644", "100755", "120000"), "unsupported tracked entry")
        tracked[name] = (mode, blob)
    dependency_roots = {"node_modules"}
    for name in tracked:
        if re.fullmatch(r"(?:apps|packages)/[^/]+/package\.json", name):
            dependency_roots.add(name.removesuffix("package.json") + "node_modules")
    allowed_dirs = {str(parent) for name in tracked for parent in PurePosixPath(name).parents if str(parent) != "."}
    seen = set()

    def inspect(directory):
        with os.scandir(directory) as entries:
            for entry in entries:
                rel = Path(entry.path).relative_to(repo).as_posix()
                if rel == ".git":
                    need(not entry.is_symlink(), "Git metadata must not be symlinked")
                    continue
                if rel in dependency_roots:
                    need(entry.is_dir(follow_symlinks=False), "borrowed dependency tree")
                    continue
                if rel in tracked:
                    seen.add(rel)
                elif rel in allowed_dirs and entry.is_dir(follow_symlinks=False):
                    inspect(entry.path)
                else:
                    raise ValueError("unexpected source input (including ignored files): " + rel)

    inspect(repo)
    need(seen == set(tracked), "missing tracked source input")
    # Hash raw bytes against Git blob IDs, not Git's index stat cache.
    for name, (mode, expected) in tracked.items():
        path = repo / name
        st = path.lstat()
        if mode == "120000":
            need(stat.S_ISLNK(st.st_mode) and name.startswith(".claude/skills/"),
                 "unexpected tracked symlink")
            content = os.fsencode(os.readlink(path))
            need(path.resolve().is_relative_to(repo), "tracked symlink escapes source")
            digest = hashlib.sha1(b"blob %d\0" % len(content) + content, usedforsecurity=False).hexdigest()
        else:
            need(stat.S_ISREG(st.st_mode) and bool(st.st_mode & stat.S_IXUSR) == (mode == "100755"),
                 "tracked source type/mode differs")
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
            with os.fdopen(fd, "rb") as f:
                current = os.fstat(f.fileno())
                need(stat.S_ISREG(current.st_mode) and current.st_size == st.st_size, "source changed during validation")
                h = hashlib.sha1(b"blob %d\0" % current.st_size, usedforsecurity=False)
                for block in iter(lambda: f.read(1024 * 1024), b""):
                    h.update(block)
                need(f.tell() == current.st_size, "source changed during validation")
                digest = h.hexdigest()
        need(digest == expected, "tracked source bytes differ: " + name)
    return sorted(dependency_roots)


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
    validate_topology(blobs)
    return blobs


def archive_bytes(blobs, source, versions):
    validate_topology(blobs)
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
    # Bound decompression before tarfile can consume extension metadata or padding.
    with gzip.GzipFile(fileobj=io.BytesIO(data), mode="rb") as gz:
        raw = gz.read(MAX_TAR_BYTES + 1)
    need(len(raw) <= MAX_TAR_BYTES, "decompressed archive byte limit")
    end = 0
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as t:
        for m in t:
            safe_relative(m.name)
            need(m.type in (tarfile.REGTYPE, tarfile.AREGTYPE) and not m.issparse() and m.mode == 0o644 and not m.pax_headers and m.offset_data == m.offset + 512,
                 "unsafe member type/mode")
            need(m.name not in blobs and len(blobs) < MAX_FILES + 1, "duplicate/member limit")
            need(0 <= m.size <= MAX_FILE_BYTES, "member byte limit")
            total += m.size
            need(total <= MAX_TOTAL_BYTES + MAX_FILE_BYTES, "archive byte limit")
            blob = t.extractfile(m).read()
            need(len(blob) == m.size, "truncated member")
            blobs[m.name] = blob
            end = m.offset_data + ((m.size + 511) // 512) * 512
    need(len(raw) % 512 == 0 and len(raw) - end >= 1024 and not any(raw[end:]),
         "unexpected trailing tar content")
    validate_topology(blobs)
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
    validate_topology(expected)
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
    dependency_roots = tracked_inputs(repo, args.head)
    need((repo/"node_modules").is_dir() and not (repo/"node_modules").is_symlink(),
         "provision exact standalone frozen closure first")
    for closure in (repo / name for name in dependency_roots):
        need(closure.is_dir() and not closure.is_symlink(), "borrowed dependency tree")
        for directory, dirs, files in os.walk(closure, followlinks=False):
            for name in dirs + files:
                q = Path(directory, name)
                if q.is_symlink():
                    actual = q.resolve()
                    need(actual.is_relative_to(repo) and actual.exists(), "dependency link escapes or is broken")
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "SYSTEMROOT", "COREPACK_HOME")}
    env.update(VITE_DEMO_MODE="true", COREPACK_ENABLE_NETWORK="0", npm_config_offline="true")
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
    need(tracked_inputs(repo, args.head) == dependency_roots, "source closure changed during build")
    packed = archive_bytes(inventory(dest), source, versions)
    with archive.open("xb") as f:
        f.write(packed)
    print(json.dumps({"archive_sha256": sha(packed), "archive_bytes": len(packed),
                      "source": source, "versions": versions}, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, EOFError, tarfile.TarError, subprocess.CalledProcessError, KeyError, TypeError) as exc:
        print("portable-demo:", exc, file=sys.stderr)
        sys.exit(1)
