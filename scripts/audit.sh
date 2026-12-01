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

# PostgreSQL runs unchanged, so it is scanned in the registry.
POSTGRES_IMAGE=$(sed -n 's/^ *image: *\(postgres:.*\)$/\1/p' compose.yaml)
echo "== docker scout: $POSTGRES_IMAGE"
docker scout cves --only-severity critical,high "registry://$POSTGRES_IMAGE"
