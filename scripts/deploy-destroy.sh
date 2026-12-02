#!/bin/sh
# npm run deploy:destroy: removes everything npm run deploy created; Terraform asks for a "yes" first.
set -eu
cd "$(dirname "$0")/.."
scripts/require-aws-login.sh
terraform -chdir=infra/aws init -input=false >/dev/null
terraform -chdir=infra/aws destroy
