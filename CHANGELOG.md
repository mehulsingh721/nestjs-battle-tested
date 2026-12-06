# Changelog

All notable changes to the `nestjs-battle-tested` skill. Versions match `metadata.version` in `nestjs-battle-tested/SKILL.md` and the GitHub releases.

## 1.2.0 (unreleased)

Fixes from a public-share audit of v1.1.0.

**Renamed** from `nestjs-microservices` to **`nestjs-battle-tested`**. The skill name, its folder, the `/nestjs-battle-tested` command and the repo (now `github.com/mehulsingh721/nestjs-battle-tested`) all change. The old repo URL redirects.

**Packaging**
- The skill now lives in `nestjs-battle-tested/`, so its folder matches its `name`, as the Agent Skills spec requires. Repo files (README, LICENSE, this changelog) stay at the root. **Install paths changed:** see the README.
- `SKILL.md` frontmatter gains `license`, `compatibility` (Node.js 20.12+, NestJS 11+) and `metadata.version`.

**New guidance**
- `references/reliability.md`: the transactional outbox (`@nestjs/outbox`) for writes that must trigger a job or event, and idempotency keys (`@nestjs/idempotency`, plus owner-side unique constraints) for creates and charges. Both move from P2 to P0 in `production.md`.
- `references/caching.md` opens with four questions to answer before caching a read, and a list of anti-patterns.
- `references/transports.md` explains the `JsonMessage`-over-gRPC trade-off and when to switch a service to typed `.proto` messages.
- `references/examples.md`: the full scaffold tree for a gateway and one worker, and one request traced end to end.

**Quality**
- `evals/`: five eval cases (scaffold, cross-service read, outbox + idempotency, caching search, review), in the layout `claude plugin eval` reads.
- `typescript.md` section numbering fixed.

## 1.1.0

- `references/config.md`: `config.yaml` merged under real env vars, one zod schema, fail at boot, production checks.
- `assets/config.example.yaml`, `assets/gitignore`; ESLint bans `process.env` outside `env.ts`.

## 1.0.0

- First release: layout, gRPC contract registry, request/response between services, owner-side Redis caching, BullMQ with retention, constants and strict TypeScript, DRY, Docker, and gateway hardening.
