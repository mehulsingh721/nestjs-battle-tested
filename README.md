# nestjs-microservices — a Claude skill for scalable NestJS backends

An [Agent Skill](https://docs.claude.com/en/docs/agents-and-tools/agent-skills/overview) that teaches Claude to build **scalable NestJS microservice backends** the same way every time: one monorepo layout, typed gRPC contracts, durable BullMQ jobs, owner-side Redis caching, strict TypeScript, DRY, Docker, and a hardened HTTP gateway.

Write the rules down once, and stop repeating them in every project's prompt.

---

## Why

AI assistants write NestJS that *works* but drifts. Every project ends up with a slightly different folder layout, hand-rolled versions of things Nest already ships, request/response calls where a durable job belonged, services reading each other's tables, caches nobody invalidates, and magic numbers scattered everywhere.

These rules come from building and reviewing a production NestJS monorepo with a dozen services, including the reviews that corrected it. The skill turns them into something Claude loads automatically whenever it touches a NestJS backend.

## What changes when Claude has it

| Without the skill | With the skill |
|---|---|
| Hand-writes modules, controllers and services | Generates them with the Nest CLI, then fills them in |
| A different layout per project | The app root *is* the domain; sub-domains are folders with the same trio; consumers sit beside their services |
| `ClientProxy.send('some.string', anything)` | A typed `MessageDef` with zod schemas, parsed at **both** ends, generated `.proto` files, and a deadline on every call |
| Paid or slow work done over RPC | "If it costs, it's a job": idempotent BullMQ jobs whose payloads are parsed at enqueue *and* at execution |
| Services query each other's tables | Request/response: callers ask the owning service, which answers from its cache |
| Ad-hoc caching, stale data | Every read is cached by default in the owner: cache-aside with request coalescing, one key builder and one invalidation helper per entity, a TTL on every key |
| Redis slowly fills with finished jobs | One Bull root with retention by age and count, plus boot-time queue cleanup, safe for high-frequency producers |
| `const MAX = 50` in random files | One constants lib: named, typed tunables, each with the reason for its value |
| A copy-pasted Dockerfile per app | One multi-stage Dockerfile with `ARG APP`, a non-root user, and a migration one-shot in compose |
| Rate limits counted in memory | A throttler with named tiers on Redis storage, a working `@SetTimeout()`, helmet, CORS from env, and websockets across replicas |

Every rule comes with its *reason*, so Claude can tell when a case falls outside it. Most rules list their legitimate exceptions (another transport, an uncached read, a reporting replica), each recorded as a decision rather than made silently.

## What's inside

```
SKILL.md                    The rules in brief, working habits, review checklist
references/
  layout.md                 Monorepo shape, scaffolding, adding apps and libs, file naming
  transports.md             gRPC contract registry, request/response between services,
                            Redis events, BullMQ jobs and retention, shutdown and health
  caching.md                Owner-side read caching: getOrSet, keys, invalidation, TTLs, exceptions
  config.md                 config.yaml + one zod env schema: real env vars win, fail at boot,
                            stricter production checks, secrets from a secret manager
  gateway.md                main.ts order, helmet/CORS/proxy, timeouts, rate limiting, websockets
  typescript.md             Constants, types, style, DRY, build-less rules, comments
  docker.md                 Dockerfile and compose rules
  production.md             Production-hardening checklist (P0–P3), each item with "Done when"
assets/
  Dockerfile                One file for every app (ARG APP)
  docker-compose.yml        Infra with healthchecks, migrate one-shot, loopback-only workers
  dockerignore              Keeps secrets and build output out of images
  gitignore                 Keeps config.yaml and .env out of git
  config.example.yaml       The committed template for your local config.yaml
  eslint.config.mjs         Strict typed rules, naming, vendor-SDK import bans
  tsconfig.json             strict + noUncheckedIndexedAccess + noImplicitOverride
  CLAUDE.template.md        A project CLAUDE.md that keeps only project-specific rules
```

Claude reads `SKILL.md` when the skill triggers, and opens a reference file only when the task needs it, so the context stays small.

## Install

**Claude Code (all your projects):**

```bash
git clone https://github.com/mehulsingh721/nestjs-microservices-skill ~/.claude/skills/nestjs-microservices
```

**Claude Code (one project, shared with your team):**

```bash
git clone https://github.com/mehulsingh721/nestjs-microservices-skill .claude/skills/nestjs-microservices
```

**Claude.ai / Claude desktop:** download `nestjs-microservices.skill` from the [latest release](https://github.com/mehulsingh721/nestjs-microservices-skill/releases/latest), then upload it under *Settings → Capabilities → Skills*.

To update later, run `git pull` inside the skill folder.

## Use

You don't need to invoke it. It triggers on NestJS work:

- "Set up a new NestJS backend with an API gateway and an orders service"
- "Add a refunds job to the orders service"
- "The orders app needs the customer's profile from the users service"
- "Cache the product lookups"
- "Dockerize the new notifications app"
- "Review this diff before I merge"

In Claude Code you can also call it directly with `/nestjs-microservices`.

**Starting a new project:** ask Claude to scaffold it with this skill. It will copy the assets, set up the libs, and write a `CLAUDE.md` from `assets/CLAUDE.template.md` that holds only what's specific to your project: your product's hard rules and your spec map. The engineering rules stay in the skill.

## Opinions, and how to override them

This is an opinionated stack: NestJS, pnpm, Prisma, zod (not class-validator), BullMQ, Redis, gRPC, and Docker Compose for local development.

- **Your project wins.** The skill tells Claude that a project's own `CLAUDE.md` and specs take precedence, and that an existing project's conventions are followed rather than refactored uninvited.
- **Exceptions are part of the rules.** gRPC is the default, not a law. Every read is cached unless there's a reason not to. Each exception is written down with *what would make it wrong*.
- **Multi-tenancy is optional.** The tenant-isolation rules apply only when your app is multi-tenant.

## Notes

- The code in `references/` is a set of **reference implementations**, distilled from production code and trimmed to the mechanism. Check it against the versions you've installed: NestJS, BullMQ, zod and cache-manager all move quickly, and the skill tells Claude to read the official docs first for exactly that reason.
- The skill tells Claude **not to run your Docker stack** for you. It edits the files and tells you which command to run.

## Contributing

Issues and PRs are welcome, especially:

- a rule you think is wrong, with the failure it caused
- a missing rule that a real review caught
- corrections where a library's current API has moved on

Keep the style: one rule, its reason, and its exceptions. A rule without a reason doesn't belong here.

## License

[MIT](LICENSE)
