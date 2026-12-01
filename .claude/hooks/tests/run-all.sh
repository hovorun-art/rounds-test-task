#!/usr/bin/env bash
# Runs every hook test: the Python test files in parallel (one process each), then the shell script's test.
# Exits non-zero when one fails. Run: npm run test:hooks
set -euo pipefail
cd "$(dirname "$0")/.."

ls tests/test_*.py | sed 's|/|.|; s|\.py$||' | xargs -P 8 -n 1 python3 -W error::ResourceWarning -m unittest
bash tests/one-at-a-time.test.sh
