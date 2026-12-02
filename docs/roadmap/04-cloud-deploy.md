# Milestone 4: a reviewer opens the running system in the cloud

The system runs on a public host, and the README says how it was deployed and how to reach it.

## Changes

| Change | Intent | Depends on | Status |
| --- | --- | --- | --- |
| `cloud-deploy` | Deploy the Compose stack to a cloud host and document the deployment | `readme` | planned |

## Open questions

- [ ] How the provided source and mock LLM run there.
- [x] Which cloud host: AWS EC2 behind nginx, PostgreSQL on the same machine (user, 2026-12-02); `capacity:check` from `production-capacity` is run there after the deploy.
