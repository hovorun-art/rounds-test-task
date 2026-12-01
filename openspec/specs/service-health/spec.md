# service-health Specification

## Purpose
Lets the operator, Compose and the web app tell that the server process is up and serving requests.

## Requirements

### Requirement: Server reports its own health
The server SHALL answer `GET /api/health` with `200` and the body `{"status":"ok"}` while its process runs, without checking the database or any other service.

#### Scenario: Health answers ok
- **WHEN** a client sends `GET /api/health` to a running server
- **THEN** the response is `200` with the JSON body `{"status":"ok"}`

#### Scenario: Health does not depend on the listing source
- **WHEN** the configured listing source and LLM are unreachable and a client sends `GET /api/health`
- **THEN** the response is still `200` with `{"status":"ok"}`

### Requirement: Unknown routes return the uniform error body
The server SHALL answer a request to a route it does not have with `404` and the uniform error body (`code`, `message`, `details`).

#### Scenario: Unknown route
- **WHEN** a client sends `GET /api/does-not-exist`
- **THEN** the response is `404` with a body whose `code` is `NOT_FOUND`

### Requirement: Responses carry security headers
The server SHALL send the standard security headers on every response.

#### Scenario: Health response has security headers
- **WHEN** a client sends `GET /api/health`
- **THEN** the response has the `X-Content-Type-Options: nosniff` header
