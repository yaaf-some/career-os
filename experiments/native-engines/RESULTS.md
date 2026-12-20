# Native engine test: results (2026-12-20)

Scene: see `SCENE.md`. Hardware: M2 Mac, Xcode 27.3, iPhone 18 Pro simulator (iOS 27.3). Simulator numbers are not real-device numbers; the simulator runs on the Mac GPU.

| | Godot 4.8 (Mobile renderer, Metal) | Bevy 0.20.1 (Metal via wgpu) | Unity 6 (URP) |
|---|---|---|---|
| Scene built | Yes (adapted from the earlier test scene, real trawler) | Yes (new, ~320 lines Rust + 60 line WGSL) | **Not started** |
| Runs on Mac | Yes, ~1.4 ms GPU/frame in movie mode (not a vsync run) | Yes, locked 60 fps, p50 15.5 ms, p95 20.6 ms | n/a |
| iOS simulator | **Blocked**: official 4.8 iOS template ships an x86_64-only simulator slice; the arm64 simulator link fails (`_main` undefined) | Installs and launches, **renders black, no frames** (see below) | n/a |
| iOS device build | Compiles unsigned for arm64 (Release, 82 MB .app); signing needs his Apple ID | Not tried (same winit issue would apply) | n/a |
| Look vs reference | Good: dusk sky, cliffs, two towns, Bellwatch, trawler + smoke (`shots/godot-mac.png`) | Very good: sunset, tower on stilts, lamps, glitter, trawler (`shots/bevy-mac.png`) | n/a |
| Install size on disk | engine 127 MB + templates 2.0 GB (can prune to iOS+web ~0.3 GB) | Rust toolchain 750 MB + crates 200 MB + target dirs several GB | Hub + editor ~10+ GB expected |
| Mac binary / app size | iOS app 82 MB (Release, unstripped) | Mac binary 111 MB; iOS sim app 158 MB unstripped | n/a |
| Agent-friendliness | Excellent: text scenes, `--headless --export`, `--write-movie` for captures | Good: pure text + cargo; slow builds (first 6 min, then ~2 min), no hot reload; assets must be embedded or path-set | Poor: license sign-in, editor GUI, large GUI-centric project |
| Web export | Yes, but ~3.7 MB brotli (earlier PR #584 measurement) | Yes in principle (wasm + WebGPU/WebGL2), not tried; usually several MB | WebGL build ~10+ MB, unmeasured |

## Findings

- **Godot**: the repo's trawler GLB uses `EXT_meshopt_compression`, which Godot cannot import. Converting through Blender (`import` then `export` GLB, 54 KB to 124 KB) fixes it. Godot 4.8 official templates have no arm64 iOS simulator library, so the simulator test needs a custom template build (scons, long) or a real device.
- **Bevy**: iOS 27 refuses apps without the UIScene lifecycle. Adding a minimal scene manifest makes the app launch, but winit (Bevy's windowing) never gets a window up (`processing non RedrawRequested event after the main event loop` logged repeatedly, no frames). Likely needs a newer winit with scene support; not tried.
- **Unity**: not attempted. Unity Hub needs a Unity ID sign-in and license activation for Personal, which only the owner can do. Nothing was installed or created.
- Real-device frame time, memory on device, and thermal behaviour are all still unmeasured.

## Ranked verdict (provisional)

1. **Godot 4**: closest to a shippable iOS path (device build compiles; only the simulator slice and signing are missing), agent-friendly, look achievable.
2. **Bevy**: best-looking and fastest on the Mac, but the iOS launch path is broken on iOS 27 today and builds are slow.
3. **Unity**: untested; the sign-in requirement and GUI-centric workflow make it the weakest fit for agent-driven work.

## Reproduce

- Godot: `godot --headless --path godot --export-debug iOS ../build/ios/WaterLine.xcodeproj` (set a team id), then `xcodebuild -sdk iphoneos CODE_SIGNING_ALLOWED=NO`. Mac capture: `godot --path godot --rendering-method mobile --write-movie out.png --quit-after 240`.
- Bevy: `cargo build --release --bin bellwatch-desktop`; screenshot with `BELLWATCH_SHOT=/path/prefix`. iOS: `cargo build --release --lib --target aarch64-apple-ios-sim`, then `bevy/ios/build-sim.sh`.
