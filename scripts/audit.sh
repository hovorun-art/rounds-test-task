#!/usr/bin/env bash
# Known vulnerabilities: any in the npm packages fails. The images are only reported: their base
# packages get the fixes their distribution has (apk upgrade in each Dockerfile), and what is left
# waits for the distribution (decisions.md of foundation).
set -euo pipefail
cd "$(dirname "$0")/.."

npm audit --audit-level=low

docker compose --env-file /dev/null build --quiet
for image in competitor-pulse-server competitor-pulse-web competitor-pulse-listing-source competitor-pulse-mock-llm; do
  echo "== docker scout: $image"
  docker scout cves --only-severity critical,high "$image"
done
