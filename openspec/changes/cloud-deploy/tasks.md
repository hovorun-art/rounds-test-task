# Tasks

## 1. Compose: database password and the cloud override

Owns: compose.yaml, compose.aws.yaml, tests/system-e2e/compose-config.int.test.ts, tests/system-e2e/turbo.json · Depends on: none · Done when: npm run check

- [x] 1.1 Test "Database password is overridden" (tests/system-e2e/compose-config.int.test.ts)
- [x] 1.2 Test "Local password stays the default" (tests/system-e2e/compose-config.int.test.ts)
- [x] 1.3 `POSTGRES_PASSWORD` with the default `competitor_pulse` for postgres and the server's `DATABASE_URL` in compose.yaml
- [x] 1.4 Test "Cloud services use the registry images" (tests/system-e2e/compose-config.int.test.ts)
- [x] 1.5 Test "Only the web app is published" (tests/system-e2e/compose-config.int.test.ts)
- [x] 1.6 Test "Database survives a redeploy" (tests/system-e2e/compose-config.int.test.ts)
- [x] 1.7 Test "Cloud overrides reach the server" (tests/system-e2e/compose-config.int.test.ts)
- [x] 1.8 compose.aws.yaml: `image: ${REGISTRY}/<service>:${TAG}` per built service, ports reset (`!reset`) except web `80:8080`, postgres on a named volume; compose.aws.yaml added to the inputs in tests/system-e2e/turbo.json

## 2. Web app security and cache headers

Owns: apps/web/nginx.conf, tests/system-e2e/web-image.int.test.ts · Depends on: none · Done when: npm run check

- [x] 2.1 Test "Page carries the security headers" (tests/system-e2e/web-image.int.test.ts)
- [x] 2.2 Test "Web server version is hidden" (tests/system-e2e/web-image.int.test.ts)
- [x] 2.3 Test "API headers are not duplicated" (tests/system-e2e/web-image.int.test.ts)
- [x] 2.4 Test "Hashed assets are cached" (tests/system-e2e/web-image.int.test.ts)
- [x] 2.5 Test "Page is revalidated" (tests/system-e2e/web-image.int.test.ts)
- [x] 2.6 apps/web/nginx.conf: `server_tokens off`, the security headers on the static locations only, `/assets/` immutable for a year, `index.html` `no-cache`, `X-Forwarded-*` headers on the `/api/` proxy
- [x] 2.7 Check "Page renders under its policy": `docker compose up --build -d`, open http://localhost:8080 in the built-in browser, read the console

## 3. Terraform infrastructure

Owns: infra/aws/**, .gitignore · Depends on: none · Done when: cd infra/aws && terraform fmt -check && terraform init -backend=false && terraform test

- [x] 3.1 Test "Host accepts only CloudFront on port 80" (infra/aws/tests/infra.tftest.hcl, `mock_provider "aws"`, `command = plan`)
- [x] 3.2 Test "Viewer HTTP is redirected to HTTPS" (infra/aws/tests/infra.tftest.hcl)
- [x] 3.3 Test "API is never cached" (infra/aws/tests/infra.tftest.hcl)
- [x] 3.4 Test "Host is reached without SSH" (infra/aws/tests/infra.tftest.hcl)
- [x] 3.5 Test "Password is an encrypted parameter" (infra/aws/tests/infra.tftest.hcl)
- [x] 3.6 infra/aws/{versions,variables,outputs}.tf: aws and random providers pinned, region `eu-central-1`, instance type `t4g.small`; outputs: CloudFront address, instance id, registry, password parameter name
- [x] 3.7 infra/aws/host.tf: Amazon Linux 2023 arm64 AMI, security group, Elastic IP, instance role (SSM core, ECR read, read of the one parameter), user data installing Docker and the Compose plugin
- [x] 3.8 infra/aws/{registry,secrets,cdn}.tf: one ECR repository per image, generated password as `SecureString`, CloudFront distribution with the `/api/*` behaviour
- [x] 3.9 .gitignore: Terraform state, `.terraform/` and plan files under infra/aws/

## 4. Deploy commands and docs

Owns: scripts/deploy.sh, scripts/deploy-destroy.sh, package.json, package-lock.json, infra/aws/package.json, tests/system-e2e/deploy-script.int.test.ts, docs/deploy.md · Depends on: 1, 2, 3 · Done when: npm run check

- [x] 4.1 infra/aws/package.json as workspace `@competitor-pulse/infra-aws` with `test:integration` running the Terraform checks of group 3; `infra/*` added to the root workspaces
- [x] 4.2 Test "Deploy without an AWS login stops early" (tests/system-e2e/deploy-script.int.test.ts)
- [x] 4.3 scripts/deploy.sh: login check, `terraform apply`, ECR login, `docker buildx build --platform linux/arm64 --push` of the four images, SSM command on the host (compose files, `.env` with registry, tag, password and the shell's overrides, `compose pull` and `up -d --no-build`), wait for `/api/health` on the CloudFront address and print it
- [x] 4.4 scripts/deploy-destroy.sh and the root scripts `deploy` and `deploy:destroy` in package.json
- [x] 4.5 docs/deploy.md: prerequisites (AWS login, Docker, Terraform), deploy, address, overrides, cost, `capacity:check` over an SSM port forward, destroy
- [x] 4.6 Check "Deploy ends with a healthy HTTPS address": `npm run deploy` with the user's AWS login; then check "Deployed host has no key pair" with `aws ec2 describe-instances`
- [x] 4.7 Check "Redeploy keeps the tracked competitors": add a competitor at the CloudFront address, `npm run deploy` again, the competitor is listed
- [ ] 4.8 (Deferred by the user, see decisions.md: the deployment stays up.) Check "Destroy removes the deployment": only after the user agrees, `npm run deploy:destroy`, then `terraform state list` is empty
