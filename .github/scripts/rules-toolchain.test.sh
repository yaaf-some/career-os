#!/usr/bin/env bash
# Hermetic toolchain policy fixtures, with no network or compiler/tool execution.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python3 -B -I "$here/rules-toolchain.test.py"
