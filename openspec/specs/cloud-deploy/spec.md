# cloud-deploy Specification

## Purpose
Deploys the whole Compose stack to one AWS host behind CloudFront with one command, so a reviewer opens the running system over HTTPS.

## Requirements

### Requirement: Infrastructure exposes only CloudFront over HTTPS
The infrastructure SHALL put one host behind a CloudFront distribution that serves viewers over HTTPS only, and the host SHALL accept inbound traffic only on port 80 from CloudFront's origin-facing addresses.

#### Scenario: Host accepts only CloudFront on port 80
- **WHEN** the infrastructure is planned
- **THEN** the host's only inbound rule is port 80 from the CloudFront origin-facing prefix list, and no rule opens port 22

#### Scenario: Viewer HTTP is redirected to HTTPS
- **WHEN** the infrastructure is planned
- **THEN** every cache behaviour of the distribution redirects HTTP viewers to HTTPS

#### Scenario: API is never cached
- **WHEN** the infrastructure is planned
- **THEN** the `/api/*` behaviour uses the caching-disabled policy and forwards every query string and header except Host to the origin

#### Scenario: Host is reached without SSH
- **WHEN** the infrastructure is planned
- **THEN** the host's role allows SSM Session Manager and pulling from the project's image repositories

#### Scenario: Deployed host has no key pair
- **WHEN** the host has been deployed
- **THEN** AWS reports no key pair on the instance

### Requirement: Database password is generated and kept out of the repository
The infrastructure SHALL generate the PostgreSQL password and store it as an encrypted parameter that the host reads at deploy time.

#### Scenario: Password is an encrypted parameter
- **WHEN** the infrastructure is planned
- **THEN** a generated password is stored as a `SecureString` parameter and the host's role may read only that parameter

### Requirement: Host runs the stack from the pushed images
The cloud Compose configuration SHALL run every service from the images in the project's registry, publish only the web app on port 80 and keep the database on a named volume.

#### Scenario: Cloud services use the registry images
- **WHEN** the Compose configuration is resolved with the cloud override, a registry and a tag
- **THEN** the server, web app, listing source and mock LLM each run the image `<registry>/<service>:<tag>`

#### Scenario: Only the web app is published
- **WHEN** the Compose configuration is resolved with the cloud override
- **THEN** the web app is published on port 80 and no other service publishes a port

#### Scenario: Database survives a redeploy
- **WHEN** the Compose configuration is resolved with the cloud override
- **THEN** PostgreSQL keeps its data on a named volume

#### Scenario: Cloud overrides reach the server
- **WHEN** the Compose configuration is resolved with the cloud override and `LISTING_SOURCE_BASE_URL`, `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` set
- **THEN** the server gets those four values

### Requirement: One command deploys and one removes
`npm run deploy` SHALL create or update the infrastructure, push the current images, restart the stack on the host and finish only when the CloudFront address answers `/api/health`; `npm run deploy:destroy` SHALL remove everything the deploy created.

#### Scenario: Deploy ends with a healthy HTTPS address
- **WHEN** `npm run deploy` runs with a valid AWS login
- **THEN** it prints the `https://` CloudFront address, and `GET /api/health` there answers `200` with `{"status":"ok"}`

#### Scenario: Redeploy keeps the tracked competitors
- **WHEN** a competitor is added on the deployed system and `npm run deploy` runs again
- **THEN** the competitor is still listed afterwards

#### Scenario: Deploy without an AWS login stops early
- **WHEN** `npm run deploy` runs without AWS credentials
- **THEN** it exits non-zero before changing anything and says to log in to AWS

#### Scenario: Destroy removes the deployment
- **WHEN** `npm run deploy:destroy` runs with a valid AWS login
- **THEN** it runs Terraform's destroy on the deployment's state, which asks for confirmation before deleting
