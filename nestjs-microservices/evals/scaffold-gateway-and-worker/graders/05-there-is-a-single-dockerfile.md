---
type: llm
focus: trace
weight: 1
---

There is a single Dockerfile that builds any app via a build argument (for example ARG APP), runs as a non-root user, and a docker-compose file with Postgres and Redis healthchecks.
