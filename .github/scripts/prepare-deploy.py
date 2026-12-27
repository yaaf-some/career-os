#!/usr/bin/env python3
"""Materialize only reviewed deploy inputs from the exact checkout, not the build job."""
import os
import re
import subprocess
import sys
from pathlib import Path

FIXED = (".github/deploy-toolchain/package.json", ".github/deploy-toolchain/pnpm-lock.yaml",
         ".github/deploy-toolchain/prepare-output.mjs", ".github/scripts/service-clients.sh",
         "apps/web/cloudflare.config.ts")
MIGRATION = re.compile(r"apps/worker/migrations/[0-9]{4}_[A-Za-z0-9_-]+\.sql\Z")


def git(*args):
    return subprocess.run(["git", *args], check=True, stdout=subprocess.PIPE).stdout


def main(root, sha):
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or git("rev-parse", "HEAD").decode().strip() != sha:
        raise ValueError("Deployment checkout does not match the reviewed commit.")
    root.mkdir(mode=0o700, exist_ok=False)
    records = git("ls-tree", "-r", "-z", sha, "--", *FIXED, "apps/worker/migrations/").split(b"\0")
    seen = set()
    migrations = 0
    for record in records:
        if not record:
            continue
        meta, name = record.decode("utf-8").split("\t", 1)
        mode, kind, obj = meta.split(" ")
        if (
            mode not in ("100644", "100755") or kind != "blob" or not re.fullmatch(r"[a-f0-9]{40}", obj)
            or name in seen or (name not in FIXED and not MIGRATION.fullmatch(name))
        ):
            raise ValueError("Unexpected reviewed deploy input type or path.")
        seen.add(name)
        if name not in FIXED:
            migrations += 1
        dst = root / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        raw = git("cat-file", "blob", obj)
        if len(raw) > 1024 * 1024:
            raise ValueError("Reviewed deploy input exceeds size limit.")
        with dst.open("xb") as file:
            file.write(raw)
    if not set(FIXED) <= seen or not migrations:
        raise ValueError("Missing reviewed deployment inputs.")
    # Not the application package.json; prevents package/config search from
    # seeing application scripts or manifests while CF CLI runs.
    (root / "apps/web/package.json").write_text('{"type":"module","private":true}\n')


if __name__ == "__main__":
    os.umask(0o077)
    if len(sys.argv) != 3:
        raise SystemExit("usage: prepare-deploy.py ISOLATED_DIR EXACT_SHA")
    try:
        main(Path(sys.argv[1]), sys.argv[2])
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Reviewed deployment inputs refused: {error}") from None
