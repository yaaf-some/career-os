#!/bin/sh
# Builds Bellwatch.app for the iOS simulator without an Xcode project (CLI only).
# Usage: ios/build-sim.sh <cargo-target-dir> <out-dir>
set -eu
T="$1"; OUT="$2"; HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$OUT/Bellwatch.app"
mkdir -p "$APP"
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun clang -target arm64-apple-ios16.0-simulator -isysroot "$SDK" -O2 \
  "$HERE/main.m" "$T/aarch64-apple-ios-sim/release/libbellwatch.a" \
  -framework UIKit -framework Foundation -framework Metal -framework QuartzCore \
  -framework CoreGraphics -framework CoreFoundation -framework AudioToolbox \
  -framework CoreAudio -framework AVFoundation -framework CoreMedia -framework CoreVideo \
  -framework Security -framework CoreText -framework IOKit -framework GameController \
  -framework CoreHaptics -framework CoreMotion -framework MetalKit -framework SystemConfiguration \
  -lc++ -lresolv -o "$APP/Bellwatch"
cp "$HERE/Info.plist" "$APP/Info.plist"
codesign --force --sign - "$APP"
echo "$APP"
