#!/bin/sh
# npm run deploy: the infrastructure, the images and the stack on the host (see docs/deploy.md).
set -eu
cd "$(dirname "$0")/.."
scripts/require-aws-login.sh

terraform -chdir=infra/aws init -input=false >/dev/null
terraform -chdir=infra/aws apply -input=false -auto-approve
output() { terraform -chdir=infra/aws output -raw "$1"; }
REGISTRY=$(output registry)
INSTANCE=$(output instance_id)
URL=$(output url)
AWS_REGION=$(output region)
TAG=$(git rev-parse --short HEAD)-$(date +%s)
export REGISTRY TAG AWS_REGION

echo "Building and pushing the images as $TAG"
aws ecr get-login-password | docker login --username AWS --password-stdin "${REGISTRY%%/*}"
DOCKER_DEFAULT_PLATFORM=linux/arm64 docker compose -f compose.yaml -f compose.aws.yaml build server web listing-source mock-llm
docker compose -f compose.yaml -f compose.aws.yaml push server web listing-source mock-llm

echo "Starting the stack on $INSTANCE"
bundle=$(mktemp -d)
cp compose.yaml compose.aws.yaml scripts/deploy-host.sh "$bundle/"
{
  echo "REGISTRY=$REGISTRY"
  echo "TAG=$TAG"
  echo "AWS_REGION=$AWS_REGION"
  echo "PASSWORD_PARAMETER=$(output password_parameter)"
  for name in LISTING_SOURCE_BASE_URL LLM_BASE_URL LLM_API_KEY LLM_MODEL; do
    value=$(printenv "$name" || true)
    if [ -n "$value" ]; then echo "$name=$value"; fi
  done
} > "$bundle/.env"
payload=$(tar -czf - -C "$bundle" . | base64 | tr -d '\n')
rm -rf "$bundle"

tries=0
until [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$INSTANCE" \
  --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ]; do
  tries=$((tries + 1))
  [ "$tries" -lt 120 ] || { echo "The host did not register with SSM in 10 minutes" >&2; exit 1; }
  sleep 5
done
command=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript \
  --parameters "commands=mkdir -p /opt/competitor-pulse && cd /opt/competitor-pulse && echo $payload | base64 -d | tar -xzf - && sh deploy-host.sh" \
  --timeout-seconds 900 --query Command.CommandId --output text)
while :; do
  status=$(aws ssm get-command-invocation --command-id "$command" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
  case $status in Pending|InProgress|Delayed) sleep 5 ;; *) break ;; esac
done
aws ssm get-command-invocation --command-id "$command" --instance-id "$INSTANCE" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text
[ "$status" = Success ] || { echo "The stack did not start on the host: $status" >&2; exit 1; }

echo "Waiting for $URL/api/health (a new CloudFront distribution takes a few minutes)"
curl -fsS --retry 90 --retry-delay 10 --retry-all-errors "$URL/api/health" >/dev/null
echo "Deployed: $URL"
