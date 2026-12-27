#!/usr/bin/env bash
# The always-run rules lane exercises the real workflow step, without Playwright/install.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
python3 .github/scripts/stateful-receipt.test.py
