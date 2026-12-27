#!/usr/bin/env bash
# Run the real workflow's status boundary with local synthetic data, no API or credentials.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
python3 .github/scripts/studio-status.test.py
