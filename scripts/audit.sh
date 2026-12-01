#!/usr/bin/env bash
# Known vulnerabilities: any in the npm packages, critical or high in the images, fails.
set -euo pipefail
cd "$(dirname "$0")/.."

npm audit --audit-level=low

docker compose --env-file /dev/null build --quiet
for image in competitor-pulse-server competitor-pulse-web competitor-pulse-listing-source competitor-pulse-mock-llm; do
  echo "== docker scout: $image"
  docker scout cves --only-severity critical,high --exit-code "$image"
done

# PostgreSQL runs unchanged, so it is scanned in the registry.
POSTGRES_IMAGE=$(sed -n 's/^ *image: *\(postgres:.*\)$/\1/p' compose.yaml)
echo "== docker scout: $POSTGRES_IMAGE"
docker scout cves --only-severity critical,high --exit-code "registry://$POSTGRES_IMAGE"
