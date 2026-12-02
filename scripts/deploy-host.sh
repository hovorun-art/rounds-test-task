#!/bin/sh
# Runs on the host over SSM, in the folder the deploy unpacked: pulls the pushed images and (re)starts the stack.
set -eu
cloud-init status --wait >/dev/null
set -a; . ./.env; set +a
POSTGRES_PASSWORD=$(aws ssm get-parameter --region "$AWS_REGION" --name "$PASSWORD_PARAMETER" --with-decryption \
  --query Parameter.Value --output text)
export POSTGRES_PASSWORD
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "${REGISTRY%%/*}"
compose() { docker compose -p competitor-pulse -f compose.yaml -f compose.aws.yaml "$@"; }
compose pull --quiet
compose up -d --no-build --remove-orphans --wait
docker image prune -af >/dev/null
compose ps
