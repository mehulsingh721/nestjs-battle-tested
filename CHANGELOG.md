# Changelog

All notable changes to the `nestjs-battle-tested` skill. Versions match `metadata.version` in `skills/nestjs-battle-tested/SKILL.md`, `version` in `.claude-plugin/plugin.json`, and the GitHub releases.

## Unreleased

**Caching: a warm hit makes zero database queries** (from a real agent mistake: a parent lookup queried the database ahead of the cache on every child read)
- `caching.md` §1a, new: every query a cached read needs, including its not-found check, lives inside the `getOrSet` fetch; parent, existence and ownership checks use the parent's cached getter; access decisions are computed per request from cached facts and never cached. Wrong and right versions side by side.
- §2 separates authorization *decisions* and revocation state (never cached) from the facts a decision reads (owner, status, visibility), which the owner's cache may serve.
- §5: bulk updates, guarded status updates and cascading deletes collect every affected id and invalidate after commit.
- §7: every cache client (the store and any raw Redis client) shares one cache-connection config.
- `SKILL.md`: the zero-query rule in the caching summary and the review checklist.
- New eval `cached-child-read`: a regression test for this mistake.

**Evals** (repo only; not part of the installed skill)
- Two new cases: `follows-existing-conventions` (an existing class-validator + TypeORM app must keep its style; no zod, Prisma or monorepo rewrite) and `review-gateway-and-queues` (helmet, CORS, trust proxy, in-memory throttling, 408 vs 504 and an ignored `@SetTimeout`, fail-open roles, job retention, final-attempt failure handling).
- Deterministic graders where a check is mechanical: `regex` on file contents, `file_exists`, and `tool_used` (no docker commands, no zod or Prisma installs, the skill was invoked). 11 of 45 graders are now deterministic.
- Answer-style cases run with read-only tools and `max_turns: 10`, so a run can't spend its budget scaffolding a project nobody asked for.

## 1.2.1 (2026-12-06)

- `reliability.md`: `@nestjs/idempotency` ships no Redis or Postgres store, only the `IdempotencyStore` contract, so you write the store; a Redis store needs its own key prefix and `noeviction`. The outbox example injects `ConfigService` like the other modules, and `db:deploy` runs the outbox migration too.
- `config.example.yaml` declares the outbox relay; the compose `migrate` step notes the outbox migration.
- `SKILL.md`: `@nestjs/outbox` and `@nestjs/idempotency` join the "what does Nest already ship?" list; about 150 words of repetition trimmed.
- `layout.md`: a note on when to move a service onto its own database. The README adds a copy command for the shared `.agents/skills/` folder.

## 1.2.0 (2026-12-06)

Fixes from a public-share audit of v1.1.0.

**Install it in any agent.** The skill lives at `skills/nestjs-battle-tested/`, the standard location the [`skills` CLI](https://github.com/vercel-labs/skills) discovers, so `npx skills add mehulsingh721/nestjs-battle-tested` installs it into any supported agent. New `INSTALL.md` covers every method, plus the project and global skills folder of each supported agent. The repo is also a Claude Code plugin marketplace (`.claude-plugin/`).

**Agent-neutral.** The project instructions template is now `assets/AGENTS.template.md` (an `AGENTS.md`), with a note on pointing tool-specific files such as `CLAUDE.md` or `GEMINI.md` at it. The skill's wording no longer assumes one agent.

**Renamed** from `nestjs-microservices` to **`nestjs-battle-tested`**. The skill name, its folder, the `/nestjs-battle-tested` command and the repo (now `github.com/mehulsingh721/nestjs-battle-tested`) all change. The old repo URL redirects.

**Packaging**
- The skill's folder matches its `name`, as the Agent Skills spec requires. Repo files (README, LICENSE, this changelog) stay at the root. **Install paths changed:** see the README.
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
