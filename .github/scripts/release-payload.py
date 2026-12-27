#!/usr/bin/env python3
"""One bounded release payload: opaque Worker module and static assets, never deploy config."""
import os
import re
import stat
import struct
import sys
import zipfile
from pathlib import Path

MAX_FILES = 512
MAX_FILE = 32 * 1024 * 1024
MAX_TOTAL = 64 * 1024 * 1024
MAX_ARCHIVE = MAX_TOTAL + 1024 * 1024
PART = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")
ASSET_EXTENSIONS = {".js", ".css", ".html", ".png", ".webp", ".svg", ".glb", ".woff2",
                    ".ttf", ".txt", ".webmanifest", ".ico", ".jpg", ".jpeg", ".avif"}
REQUIRED = {"bundle/index.js", "assets/index.html"}


def check_name(name):
    parts = name.split("/")
    if len(name) > 240 or not all(PART.fullmatch(p) for p in parts):
        raise ValueError("invalid payload path")
    if name == "bundle/index.js":
        return
    if len(parts) < 2 or parts[0] != "assets" or Path(name).suffix not in ASSET_EXTENSIONS:
        raise ValueError("unexpected payload file")


def regular(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("payload is not a single regular file")
    return info.st_size


def limits(names_sizes):
    names = set()
    exact_names = set()
    total = 0
    for name, size in names_sizes:
        check_name(name)
        # Case-fold duplicates and file/directory collisions are never accepted.
        folded = name.casefold()
        if folded in names or not 0 < size <= MAX_FILE:
            raise ValueError("duplicate or invalid payload size")
        names.add(folded)
        exact_names.add(name)
        total += size
        if len(names) > MAX_FILES or total > MAX_TOTAL:
            raise ValueError("payload exceeds aggregate budget")
    if not REQUIRED <= exact_names:
        raise ValueError("required payload files missing")
    if any("/".join(name.split("/")[:i]) in names for name in names
           for i in range(1, len(name.split("/")))):
        raise ValueError("payload path collision")


def pack(source, archive):
    files = []
    for sub in ("bundle", "assets"):
        directory = source / sub
        if not stat.S_ISDIR(directory.lstat().st_mode):
            raise ValueError("payload directory invalid")
        for root, dirs, paths in os.walk(directory, followlinks=False):
            for name in dirs:
                if not stat.S_ISDIR((Path(root) / name).lstat().st_mode):
                    raise ValueError("payload directory invalid")
            for name in paths:
                path = Path(root) / name
                relative = path.relative_to(source).as_posix()
                if relative == "bundle/index.js.map":
                    continue  # no artifact-authored source-map metadata in the privileged CLI
                files.append((relative, regular(path)))
    limits(files)
    # Only these paths, not .cloudflare config/metadata or migrations.
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as output:
        for name, _ in sorted(files):
            output.write(source / name, name)


def unpack(archive, target):
    size = regular(archive)
    if not 22 <= size <= MAX_ARCHIVE:
        raise ValueError("payload archive exceeds budget")
    # Our own packer writes a small, single-disk non-ZIP64 archive without a
    # comment. Check the central directory count/size BEFORE ZipFile parses it.
    with archive.open("rb") as raw:
        raw.seek(-22, os.SEEK_END)
        magic, disk, start_disk, disk_count, count, central_size, offset, comment = struct.unpack(
            "<4s4H2LH", raw.read(22))
    if (magic != b"PK\x05\x06" or disk or start_disk or comment or disk_count != count
            or not 0 < count <= MAX_FILES or central_size > MAX_FILES * 512
            or offset + central_size != size - 22):
        raise ValueError("invalid payload archive directory")

    with zipfile.ZipFile(archive) as source:
        entries = source.infolist()
        if len(entries) != count:
            raise ValueError("archive entry count mismatch")
        for entry in entries:
            # ZIP unix mode metadata cannot nominate a symlink/device/directory, encrypted
            # data, or other codecs. No archive extraction API or permission restoration.
            mode = entry.external_attr >> 16
            if (entry.orig_filename != entry.filename or entry.is_dir()
                    or stat.S_IFMT(mode) not in (0, stat.S_IFREG)
                    or entry.flag_bits & 1 or entry.compress_type not in
                    (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                raise ValueError("unsupported payload entry")
        limits((e.filename, e.file_size) for e in entries)
        target.mkdir(mode=0o700, parents=False, exist_ok=False)
        for entry in entries:
            dst = target / entry.filename
            dst.parent.mkdir(parents=True, exist_ok=True)
            remaining = entry.file_size
            with source.open(entry) as reader, dst.open("xb") as writer:
                while remaining:
                    chunk = reader.read(min(65536, remaining))
                    if not chunk:
                        raise ValueError("truncated payload")
                    writer.write(chunk)
                    remaining -= len(chunk)
                if reader.read(1):
                    raise ValueError("payload exceeds declared size")
            if regular(dst) != entry.file_size:
                raise ValueError("payload size mismatch")
        # CF's diagnostics may read the sourceMappingURL in the main module.
        # Permit only the known build trailer (map intentionally not shipped),
        # never an artifact-nominated local file/URL or embedded map.
        worker = (target / "bundle/index.js").read_bytes()
        marker = b"# sourceMappingURL="
        if marker in worker and (worker.count(marker) != 1 or
                                 not worker.rstrip(b"\r\n").endswith(b"//# sourceMappingURL=index.js.map")):
            raise ValueError("unsupported Worker source map reference")


def main():
    if len(sys.argv) != 4 or sys.argv[1] not in ("pack", "unpack"):
        raise SystemExit("usage: release-payload.py pack SOURCE ZIP | unpack ZIP TARGET")
    os.umask(0o077)
    command, src, dst = sys.argv[1:]
    try:
        (pack if command == "pack" else unpack)(Path(src), Path(dst))
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as error:
        # Do not print attacker-controlled path/filename text into a workflow command.
        raise SystemExit(f"Release payload refused ({type(error).__name__}).") from None


if __name__ == "__main__":
    main()
