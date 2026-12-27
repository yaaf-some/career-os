#!/usr/bin/env python3
"""Prepare pinned, credentialless rules tools in private scratch; never install globally."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import posixpath
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
import zipfile

LOCK = Path(__file__).resolve().parents[1] / "rules-toolchain.lock.json"
TOOLS = {"python", "pyyaml", "node", "shellcheck"}
ORIGINS = {"github.com", "nodejs.org", "files.pythonhosted.org"}
REDIRECTS = ORIGINS | {"release-assets.githubusercontent.com"}
MAX_EXPANDED = 350_000_000
MAX_MEMBERS = 20_000


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_url(url, hosts):
    p = urlsplit(url)
    require(p.scheme == "https" and p.hostname in hosts and p.port in (None, 443)
            and p.username is None and p.password is None and not p.fragment, "unapproved artifact URL")


def unique_pairs(items):
    result = {}
    for k, v in items:
        require(k not in result, "duplicate lock key")
        result[k] = v
    return result


def load_lock(file):
    require(file.stat().st_size <= 100_000, "lock too large")
    lock = json.loads(file.read_bytes(), object_pairs_hook=unique_pairs)
    require(set(lock) == {"schema", "versions", "profiles"} and lock["schema"] == 1, "lock schema")
    require(set(lock["versions"]) == TOOLS, "tool version inventory")
    for version in lock["versions"].values():
        require(re.fullmatch(r"\d+\.\d+\.\d+", version), "version must be exact")
    require(set(lock["profiles"]) == {"Darwin-arm64", "Linux-x86_64"}, "host inventory")
    for profile in lock["profiles"].values():
        require(set(profile) == TOOLS, "incomplete artifact profile")
        for artifact in profile.values():
            require(set(artifact) == {"url", "sha256", "max_bytes"}, "artifact schema")
            require(re.fullmatch(r"[a-f0-9]{64}", artifact["sha256"]), "artifact digest")
            require(type(artifact["max_bytes"]) is int and 0 < artifact["max_bytes"] <= 50_000_000,
                    "artifact size cap")
            validate_url(artifact["url"], ORIGINS)
    return lock


class ApprovedRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_url(newurl, REDIRECTS)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def private_dir(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    st = path.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == os.getuid() and not st.st_mode & 0o022,
            "cache directory must be owned, not symlinked or group/world writable")


def verified(file, artifact):
    st = file.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and not st.st_mode & 0o022,
            "cache artifact must be privately writable only")
    require(0 < st.st_size <= artifact["max_bytes"] and digest(file) == artifact["sha256"],
            "cached artifact hash/size mismatch")
    return file


def cached_artifact(cache, artifact, fetch):
    file = cache / artifact["sha256"]
    if file.exists() or file.is_symlink():
        return verified(file, artifact)
    require(fetch, "missing verified cache artifact; use explicit --fetch after review")
    # No auth handlers, cookies, inherited authorization header or credential fetch.
    opener = build_opener(ApprovedRedirect())
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as out:
        temp = Path(out.name)
        try:
            count = 0
            deadline = time.monotonic() + 180
            with opener.open(artifact["url"], timeout=30) as response:
                validate_url(response.geturl(), REDIRECTS)
                while block := response.read(1024 * 1024):
                    require(time.monotonic() < deadline, "artifact download deadline exceeded")
                    count += len(block)
                    require(count <= artifact["max_bytes"], "artifact download exceeded cap")
                    out.write(block)
            out.flush()
            verified(temp, artifact)
            os.replace(temp, file)
        finally:
            if temp.exists():
                temp.unlink()
    return verified(file, artifact)


def safe_name(name):
    p = PurePosixPath(name)
    require(name and p.parts and not p.is_absolute() and ".." not in p.parts and "\\" not in name and
            not any(ord(c) < 32 for c in name), "unsafe archive member")
    return p


def checked_tar(archive):
    seen = set()
    size = 0
    members = []
    for entry in archive:
        name = safe_name(entry.name)
        require(name not in seen and len(seen) < MAX_MEMBERS, "duplicate/excessive archive members")
        seen.add(name)
        require(entry.isfile() or entry.isdir() or entry.issym() or entry.islnk(), "special archive member")
        if entry.issym() or entry.islnk():
            target = PurePosixPath(entry.linkname)
            require(not target.is_absolute() and "\\" not in entry.linkname, "absolute archive link")
            parent = name.parent if entry.issym() else PurePosixPath(".")
            relative = posixpath.normpath(str(parent / target))
            resolved = safe_name(relative)
            require(resolved.parts and resolved.parts[0] == name.parts[0], "archive link escapes root")
        size += entry.size
        require(size <= MAX_EXPANDED, "archive expanded size cap")
        members.append(entry)
    return members


def extract_python(file, work):
    with tarfile.open(file) as archive:
        members = checked_tar(archive)
        require(all(PurePosixPath(m.name).parts[0] == "python" for m in members), "unexpected Python archive root")
        archive.extractall(work, members=members, filter="data")
    return work / "python" / "bin" / "python3"


def extract_binary(file, member, destination):
    with tarfile.open(file) as archive:
        members = checked_tar(archive)
        matches = [m for m in members if str(PurePosixPath(m.name)) == member]
        require(len(matches) == 1 and matches[0].isfile(), "locked archive binary missing")
        with archive.extractfile(matches[0]) as src, destination.open("xb") as out:
            shutil.copyfileobj(src, out)
        destination.chmod(0o700)


def extract_wheel(file, site_packages, version):
    with zipfile.ZipFile(file) as wheel:
        entries = wheel.infolist()
        require(len(entries) <= MAX_MEMBERS and sum(e.file_size for e in entries) <= 20_000_000, "wheel size cap")
        seen = set()
        for entry in entries:
            path = safe_name(entry.filename)
            require(path not in seen and path.parts[0] in ("yaml", "_yaml", f"pyyaml-{version}.dist-info"),
                    "unexpected or duplicate wheel member")
            seen.add(path)
            mode = stat.S_IFMT(entry.external_attr >> 16)
            require(mode in (0, stat.S_IFREG, stat.S_IFDIR), "wheel special file/link")
            require(not path.name.endswith(".pth"), "wheel startup hook not permitted")
        wheel.extractall(site_packages)


def run(args, *, cwd, env, capture=False):
    return subprocess.run([str(x) for x in args], cwd=cwd, env=env, check=True, text=True, timeout=300,
                          stdout=subprocess.PIPE if capture else None)


def probe(args, cwd, env):
    return run(args, cwd=cwd, env=env, capture=True).stdout.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--fetch", action="store_true", help="explicitly allow retrieving the locked public artifacts")
    ap.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[2])
    ap.add_argument("--base", default="", help="exact checked base; otherwise resolve origin/main merge base")
    args = ap.parse_args()
    require(sys.version_info >= (3, 12), "trusted bootstrap Python >=3.12 required")
    lock = load_lock(LOCK)
    profile_id = platform.system() + "-" + platform.machine()
    require(profile_id in lock["profiles"], "unsupported rules host")
    profile = lock["profiles"][profile_id]
    require(args.cache.is_absolute(), "absolute cache path required")
    repo = args.repo.resolve()
    require(not args.cache.resolve().is_relative_to(repo), "artifact cache must be outside checkout")
    private_dir(args.cache)
    cache = args.cache / "sha256"
    private_dir(cache)
    files = {name: cached_artifact(cache, artifact, args.fetch) for name, artifact in profile.items()}
    versions = lock["versions"]
    with tempfile.TemporaryDirectory(prefix="career-rules-") as tmp:
        work = Path(tmp).resolve()
        home = work / "home"
        home.mkdir()
        bin_dir = work / "bin"
        bin_dir.mkdir()
        python = extract_python(files["python"], work)
        python_abi = ".".join(versions["python"].split(".")[:2])
        extract_wheel(files["pyyaml"], work / "python" / "lib" / ("python" + python_abi) / "site-packages",
                      versions["pyyaml"])
        node_member = f"node-v{versions['node']}-{'darwin-arm64' if profile_id == 'Darwin-arm64' else 'linux-x64'}/bin/node"
        extract_binary(files["node"], node_member, bin_dir / "node")
        extract_binary(files["shellcheck"], f"shellcheck-v{versions['shellcheck']}/shellcheck", bin_dir / "shellcheck")
        env = {"PATH": f"{bin_dir}:{python.parent}:/usr/bin:/bin", "HOME": str(home), "TMPDIR": tmp,
               "LC_ALL": "C", "LANG": "C", "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1",
               "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null"}
        expected_python = versions["python"]
        info = json.loads(probe([python, "-I", "-c",
            "import json,platform,yaml;print(json.dumps([platform.python_version(),yaml.__version__,yaml.__file__,yaml.__with_libyaml__]))"],
            repo, env))
        require(info[:2] == [expected_python, versions["pyyaml"]] and info[3] is True and
                Path(info[2]).resolve().is_relative_to(work / "python"), "Python/PyYAML identity mismatch")
        require(probe([bin_dir / "node", "--version"], repo, env) == "v" + versions["node"], "Node identity mismatch")
        require(f"version: {versions['shellcheck']}" in
                probe([bin_dir / "shellcheck", "--version"], repo, env).splitlines(), "ShellCheck identity mismatch")
        head = probe(["git", "rev-parse", "HEAD"], repo, env)
        base = args.base or probe(["git", "merge-base", head, "origin/main"], repo, env)
        require(re.fullmatch(r"[a-f0-9]{40}", base), "invalid base")
        run(["git", "merge-base", "--is-ancestor", base, head], cwd=repo, env=env)
        require(probe(["git", "rev-parse", "--show-toplevel"], repo, env) == str(repo), "repo root required")
        env["CHECK_BASE"] = base
        receipt = {"schema": 1, "base": base, "head": head, "dirty": bool(probe(["git", "status", "--porcelain"], repo, env)),
                   "host": profile_id, "lock_sha256": digest(LOCK), "runner_sha256": digest(Path(__file__)),
                   "versions": versions, "artifacts": {k: v["sha256"] for k, v in profile.items()},
                   "executables": {"python": digest(python.resolve()), "node": digest(bin_dir / "node"),
                                   "shellcheck": digest(bin_dir / "shellcheck"), "pyyaml": digest(Path(info[2]))},
                   "base_os": {"bash": probe(["bash", "--version"], repo, env).splitlines()[0],
                               "git": probe(["git", "--version"], repo, env), "jq": probe(["jq", "--version"], repo, env)}}
        print("RULES_TOOLCHAIN " + json.dumps(receipt, sort_keys=True), flush=True)
        # This exact checked-in gate remains authoritative. No skip or fallback path.
        run(["bash", "scripts/check.sh", "--rules"], cwd=repo, env=env)
        print("RULES_TOOLCHAIN_RESULT pass", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError, tarfile.TarError,
            zipfile.BadZipFile) as error:
        # Avoid printing signed redirect URLs or other request diagnostics.
        print("RULES_TOOLCHAIN_RESULT blocked: " + (str(error) if isinstance(error, ValueError) else type(error).__name__),
              file=sys.stderr)
        sys.exit(1)
