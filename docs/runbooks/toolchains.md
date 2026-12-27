# Optional language-toolchain preflight

## When

Before using a native Rust or Blood experiment. The doctor is an optional, offline developer tool; it does not change the TypeScript baseline, required CI, or release path. A reset cloud worker must requalify its toolchain rather than rely on an old receipt.

## Preconditions

- Trusted Python 3.10+, an isolated credential-free workspace, and independently reviewed lock/source digests. No dependency installation is performed.
- The shipped lock describes **specific evaluated builds**, not all machines with the same version. Mac official Rust 1.100.1 (LLVM 23.1.5), its matching native/Wasm std components, observed Xcode linker/SDK fingerprint and Node 26.14.0 are distinct from Homebrew Rust 1.100.1 (LLVM 23.1.7). The latter is native-only. Changing any component requires review of a new profile.
- Current source SHA-256: `8dbb86109fb3c64286c947a3cb80bdc8bab22b230677c5ca822a5cbd40e5a027`. Reviewed lock SHA-256: `21a8165192df292e15e7bdd5b234215c9b484aebcc2d405e03ca51f94f3a9eb7`. Pin these independently of the mutable checkout; recomputing an unreviewed manifest's digest defeats pinning.

## Steps

From the repository root, run the hermetic policy tests (no compiler execution):

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s experiments/toolchains -v
```

Set the doctor lock digest to the reviewed value above:

```sh
LOCK_SHA=21a8165192df292e15e7bdd5b234215c9b484aebcc2d405e03ca51f94f3a9eb7
python3 experiments/toolchains/doctor.py --lock experiments/toolchains/toolchains.lock.json \
  --digest "$LOCK_SHA" --profile linux-x86_64-cloud \
  --require rust-native --require rust-wasm-std --require blood-vm
```

That exact cloud profile currently returns exit 1 by design. Neither Rust nor Blood is enrolled, even if a binary happens to be on PATH. Discovery is informational only.

For the reviewed official Mac profile, set `RUST_ROOT` to the isolated matched sysroot and `NODE_ROOT` to the reviewed Node package directory:

```sh
python3 experiments/toolchains/doctor.py --lock experiments/toolchains/toolchains.lock.json \
  --digest "$LOCK_SHA" --profile macos-arm64-rust-official \
  --root rust="$RUST_ROOT" --root node="$NODE_ROOT" \
  --root linker="$(dirname "$(xcrun --find clang)")" \
  --root sdk="$(xcrun --sdk macosx --show-sdk-path)" \
  --require rust-native --require rust-wasm --require rust-wasm-std
```

The native, freestanding no_std Wasm and std-using Wasm capabilities are separate. For Homebrew native, use `--profile macos-arm64-rust-homebrew-native`, replace the Rust/Node roots with `--root rust="$HOMEBREW_RUST_ROOT" --root llvm="$HOMEBREW_LLVM_ROOT"` and request only `--require rust-native`. The LLVM root must be the one actually resolved by the verified compiler's Mach-O dependency and dyld trace; specifying another root does not redirect the loader. A mismatch blocks the smoke instead of substituting another compiler.

Roots must be explicit absolute local paths. Multiple `--require` flags select the requested capabilities; omitting them requests every capability, including blocked ones. Optional `--target` filters one target. No silent fallback.

### Cache and provisioning plan

Maintain approved archives in a durable, private, content-addressed cache: `$TOOLCHAIN_CACHE/sha256/<archive-sha256>`. Do not store compiler binaries or archives in Git. Before reuse, verify the archive digest, inspect member paths/types, extract only reviewed files into a fresh isolated root, and inventory the actual bytes and tool identity against the reviewed lock. Do not modify default PATH/sysroot or run automatic installers. Obtain new archives only through separately approved setup.

The official matched Rust components were pinned from the [Rust 1.100.1 channel manifest](https://static.rust-lang.org/dist/channel-rust-1.100.1.toml):

| Component | SHA-256 |
|---|---|
| Channel manifest | `5b7037aed7436905b9c8ebc5af92554df9e045408a294a8f08f216ff7687d273` |
| rustc macOS arm64 | `48a4996564c1abca4cc127fb6c4a074fa3f30a5a4e28541352410507dd994201` |
| Native std macOS arm64 | `8095a1b29a4ea8cc9233515a47aacc7708c2ff79a5b9b914242ce4dff1627b84` |
| wasm32-unknown-unknown std | `8021de8ffd8f11cd1f745fc9ea3cb3f48f6f4de453684aea7fd6e6d75c37a1f1` |

These are archive identities, not proof of current installation. The exact local Xcode/SDK and Node dependencies are observed fingerprints; they are not interchangeable vendor releases or complete host attestations. Homebrew's matching LLVM dependency is checked on disk and in a real invocation; never paste official std into the Homebrew sysroot.

The prior [Blood 0.0.24 Linux release](https://github.com/anomalyco/blood/releases/tag/v0.0.24) archive SHA-256 `e17a873659d8efbc8b772a50fdfda5d4caa34918f03d69b7bbc519028aceda94` is historical provenance only. Its cloud installation disappeared on reset. Re-enrollment requires an independently verified durable archive, fresh extraction inventory, a reviewed lock and actual native/VM/Wasm evidence for requested capabilities. Native needs a verified compatible linker; Wasm needs a verified target/linker/engine. The Blood VM adapter is not currently enrolled on any profile. Linux Rust also needs its own matching, verified host components. No copied receipt or package-name guess makes an environment available.

## Verify

Exit 0 means all requested smoke checks pass. `verified-artifacts` means declared hashes/size and contained paths match; `verified-identity` adds version/build identity; `available` means smoke not selected. Only `verified` means actual compile/link/execute or VM smoke succeeded. Missing, mismatched or unsupported prerequisites fail closed. A receipt binds source version/hash to the validated lock schema/hash, not to a signature or freshness authority.

The official Mac evaluation compiled and executed native, both Wasm modes (zero imports, add(2,3)=5), and repeated the receipt exactly. The Homebrew native evaluation observed the locked LLVM load, and an equal-byte library at a different root failed. Actual Linux reported missing capabilities without installing or executing a compiler. The synthetic unit tests exercise policy and adapter fixtures, not actual platform support. Local run receipts remain private; paths, machine metadata and raw logs are not committed.

## Rollback

Stop using the optional tool; remove only its private scratch outputs/extracted cache if no longer needed. No default-toolchain or runtime changes to undo. Existing CI and TypeScript remain unchanged.

**Limits:** no external calls or inherited auth/token environment; fixed adapters, explicit locked bytes, bounded artifact size/timeout and private scratch. This is not a sandbox for hostile binaries/filesystems or an OS/SDK/loader-closure attestation. Same-UID mutation/TOCTOU remains out of scope; run only with trusted immutable artifacts in an isolated environment. Offline flags do not enforce network isolation.
