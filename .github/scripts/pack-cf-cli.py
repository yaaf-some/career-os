#!/usr/bin/env python3
"""Pack the lockfile-installed `cf` CLI closure (without `workerd`) for the deploy job.

Run in the secretless `build` job after `pnpm install --frozen-lockfile`. The `deploy`
job extracts the tarball and executes the exact lockfile-pinned `cf` binary without
running `npm install`, `pnpm install`, or any workspace scripts.
"""
import os
import shutil
import sys
import tarfile
import tempfile


def pack_cf(repo_root: str, out_tgz: str) -> None:
    pnpm_dir = os.path.join(repo_root, "node_modules", ".pnpm")
    cf_pkg = os.path.realpath(os.path.join(repo_root, "apps", "web", "node_modules", "cf"))
    if not cf_pkg.startswith(pnpm_dir + os.sep):
        raise SystemExit(f"Expected cf under {pnpm_dir}, got {cf_pkg}")
    cf_entry = os.path.relpath(cf_pkg, pnpm_dir).split(os.sep)[0]

    seen: set[str] = set()
    queue = [cf_entry]
    while queue:
        cur = queue.pop()
        if cur in seen or cur.startswith("workerd@") or cur.startswith("@cloudflare+workerd"):
            continue
        seen.add(cur)
        nm = os.path.join(pnpm_dir, cur, "node_modules")
        if not os.path.isdir(nm):
            continue
        for entry in os.listdir(nm):
            p = os.path.join(nm, entry)
            if entry.startswith("@") and os.path.isdir(p) and not os.path.islink(p):
                for sub in os.listdir(p):
                    sp = os.path.join(p, sub)
                    if os.path.islink(sp):
                        tgt = os.path.realpath(sp)
                        if tgt.startswith(pnpm_dir + os.sep):
                            queue.append(os.path.relpath(tgt, pnpm_dir).split(os.sep)[0])
            elif os.path.islink(p):
                tgt = os.path.realpath(p)
                if tgt.startswith(pnpm_dir + os.sep):
                    queue.append(os.path.relpath(tgt, pnpm_dir).split(os.sep)[0])

    tmp = tempfile.mkdtemp(prefix="pack-cf-")
    try:
        dst_pnpm = os.path.join(tmp, "node_modules", ".pnpm")
        os.makedirs(dst_pnpm, exist_ok=True)
        for pkg in sorted(seen):
            shutil.copytree(os.path.join(pnpm_dir, pkg), os.path.join(dst_pnpm, pkg), symlinks=True)
        # Drop dangling symlinks left by excluded `workerd` packages.
        for dp, dns, fns in os.walk(dst_pnpm):
            for name in list(dns) + list(fns):
                p = os.path.join(dp, name)
                if os.path.islink(p) and not os.path.exists(p):
                    os.unlink(p)
        rel_bin = os.path.join("node_modules", ".pnpm", cf_entry, "node_modules", "cf", "bin", "cf")
        if not os.path.isfile(os.path.join(tmp, rel_bin)):
            raise SystemExit(f"Missing cf bin inside packed closure: {rel_bin}")
        with open(os.path.join(tmp, "cf-entry.txt"), "w", encoding="utf-8") as fh:
            fh.write(rel_bin + "\n")
        with tarfile.open(out_tgz, "w:gz") as tf:
            tf.add(os.path.join(tmp, "node_modules"), arcname="node_modules")
            tf.add(os.path.join(tmp, "cf-entry.txt"), arcname="cf-entry.txt")
        size_mb = os.path.getsize(out_tgz) / 1024 / 1024
        print(f"Packed {len(seen)} lockfile-pinned packages -> {out_tgz} ({size_mb:.2f} MiB)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: pack-cf-cli.py <output.tar.gz>")
    pack_cf(os.getcwd(), sys.argv[1])
