# nestjs-battle-tested

**Battle-tested rules for scalable NestJS microservices, as an Agent Skill.** Every rule here survived production: each one exists because something broke without it.

House rules from a production NestJS monorepo, packaged as an [Agent Skill](https://agentskills.io) for Claude Code, Cursor and other agents: typed gRPC contracts from one zod registry, owner-side Redis caching, BullMQ for anything that costs money or must survive a restart, a transactional outbox and idempotency keys for writes that must not be lost or repeated, and a gateway that fails closed. Your coding agent stops reinventing the backend in every project.

Write the rules down once, and stop repeating them in every project's prompt.

---

## Why

AI assistants write NestJS that *works* but drifts. Every project ends up with:
- a slightly different folder layout
- hand-rolled versions of things Nest already ships
- request/response calls where a durable job belonged
- jobs enqueued after a commit, and lost when the process dies in between
- services reading each other's tables
- caches nobody invalidates
- magic numbers scattered everywhere

These rules come from building and reviewing a production NestJS monorepo with a dozen services, including the reviews that corrected it. This isn't another Nest tutorial. It's the review checklist, turned into something your agent loads automatically whenever it touches a NestJS backend.

## What changes when your agent has it

| Without the skill | With the skill |
|---|---|
| Hand-writes modules, controllers and services | Generates them with the Nest CLI, then fills them in |
| A different layout per project | The app root *is* the domain; sub-domains are folders with the same trio; consumers sit beside their services |
| `ClientProxy.send('some.string', anything)` | A typed `MessageDef` with zod schemas, parsed at **both** ends, generated `.proto` files that refuse to boot when stale, and a deadline on every call |
| Paid or slow work done over RPC | "If it costs, it's a job": idempotent BullMQ jobs whose payloads are parsed at enqueue *and* at execution |
| `await commit(); await queue.add(job)` | The transactional outbox (`@nestjs/outbox`): the message commits with the row, and the job is enqueued with the message id as its job id |
| A retried `POST` creates a second order | `@Idempotent({ required: true })` at the gateway, and a unique key enforced by the owning service |
| Services query each other's tables | Request/response: callers ask the owning service, which answers from its cache |
| Ad-hoc caching, stale data | Four questions decide whether a read is cached; if it is, the owner caches it with coalescing, one key builder and one invalidation helper per entity, and a TTL on every key |
| Redis slowly fills with finished jobs | One Bull root with retention by age and count, plus boot-time queue cleanup, safe for high-frequency producers |
| `const MAX = 50` in random files | One constants lib: named, typed tunables, each with the reason for its value |
| A copy-pasted Dockerfile per app | One multi-stage Dockerfile with `ARG APP`, a non-root user, and a migration one-shot in compose |
| Rate limits counted in memory | A throttler with named tiers on Redis storage, a working `@SetTimeout()`, helmet, CORS from env, and websockets across replicas |

Every rule comes with its *reason*, so the agent can tell when a case falls outside it. Most rules list their legitimate exceptions (another transport, an uncached read, a reporting replica), each recorded as a decision rather than made silently.

## What's inside

```
nestjs-battle-tested/            ← the skill: this folder is what you install
  SKILL.md                       The rules in brief, working habits, review checklist
  references/
    layout.md                    Monorepo shape, scaffolding, adding apps and libs, file naming
    transports.md                gRPC contract registry (and its JsonMessage trade-off),
                                 request/response between services, Redis events, BullMQ
    reliability.md               Transactional outbox + idempotency keys (@nestjs/outbox,
                                 @nestjs/idempotency), consumers, operations
    caching.md                   Decide-first criteria, owner-side caching, keys, invalidation, TTLs
    config.md                    config.yaml + one zod env schema, fail at boot, production checks
    gateway.md                   main.ts order, helmet/CORS/proxy, timeouts, rate limits, websockets
    typescript.md                Constants, types, style, DRY, build-less rules, comments
    docker.md                    Dockerfile and compose rules
    production.md                Production-hardening checklist (P0–P3), each with "Done when"
    examples.md                  The full scaffold tree for a gateway + one worker, one request traced
  assets/                        Dockerfile, docker-compose.yml, dockerignore, gitignore,
                                 config.example.yaml, eslint.config.mjs, tsconfig.json, CLAUDE.template.md
  evals/                         Five eval cases (scaffold, cross-service read, outbox +
                                 idempotency, caching search, review)
CHANGELOG.md  CONTRIBUTING.md  LICENSE
```

The agent reads `SKILL.md` when the skill triggers, and opens a reference only when the task needs it, so the context stays small.

## Install

The skill is the `nestjs-battle-tested/` folder *inside* the repo. Copy that folder into your tool's skills directory; its name must stay `nestjs-battle-tested`. (After cloning, the path is `nestjs-battle-tested/nestjs-battle-tested`: the repo, then the skill inside it.)

```bash
git clone https://github.com/mehulsingh721/nestjs-battle-tested
```

**Claude Code: every project on this machine**
```bash
mkdir -p ~/.claude/skills && cp -R nestjs-battle-tested/nestjs-battle-tested ~/.claude/skills/
```

**Claude Code: one project, shared with your team** (commit it)
```bash
mkdir -p .claude/skills && cp -R /path/to/nestjs-battle-tested/nestjs-battle-tested .claude/skills/
```

**Cursor and other Agent Skills tools:** copy the same folder into that tool's skills directory, at the project or user level. For Cursor that's a `skills` folder under `.cursor/` in the project or in your home folder, and some tools share an `.agents/skills/` folder. Check your tool's docs for the exact path your version reads.

**Claude.ai / Claude desktop:** download `nestjs-battle-tested.skill` from the [latest release](https://github.com/mehulsingh721/nestjs-battle-tested/releases/latest), then upload it under *Settings → Capabilities → Skills*.

**Update:** run `git -C nestjs-battle-tested pull`, then copy the folder again. See [CHANGELOG.md](CHANGELOG.md) for what changed.

**Validate** (optional), with the [Agent Skills reference validator](https://github.com/agentskills/agentskills/tree/main/skills-ref):
```bash
skills-ref validate nestjs-battle-tested/nestjs-battle-tested
```

## Use

You don't need to invoke it. It triggers on NestJS work:

- "Set up a new NestJS backend with an API gateway and an orders service"
- "When an order is placed, send a confirmation email, and make sure retries don't double-order"
- "The orders app needs the customer's profile from the users service"
- "Cache the product lookups"
- "Dockerize the new notifications app"
- "Review this diff before I merge"

In Claude Code you can also call it directly with `/nestjs-battle-tested`.

**Starting a new project:** ask your agent to scaffold a gateway and one worker with this skill. It copies the assets, sets up the libs, and writes a `CLAUDE.md` from `assets/CLAUDE.template.md` that holds only what's specific to your project. `references/examples.md` shows the tree you should end up with.

## Opinions, and how to override them

This is an opinionated stack: NestJS, pnpm, Prisma, zod (not class-validator), BullMQ, Redis, gRPC, PostgreSQL, and Docker Compose for local development.

- **It's a Nest CLI monorepo with real service boundaries, on one shared database.** Each service owns its tables, and the others ask it over RPC and never query them, but they share one Postgres database and one Prisma schema. It's not textbook database-per-service. Ownership is enforced by the contracts and the review checklist, and optionally by per-app database roles or a lint rule.
- **Your project wins.** A project's own `CLAUDE.md` and specs take precedence, and an existing project's conventions are followed rather than refactored uninvited.
- **Exceptions are part of the rules.** gRPC is the default, not a law, and a read is cached only after it passes four questions. Each exception is written down with *what would make it wrong*.
- **Multi-tenancy is optional.** The tenant-isolation rules apply only when your app is multi-tenant.

## Evals

`nestjs-battle-tested/evals/` holds five test prompts with graded expectations, in the layout `claude plugin eval` reads:
- scaffolding a gateway and a worker
- reading another service's data
- an order write that must enqueue a job and survive retries
- caching a search endpoint
- reviewing a file seeded with violations

With Claude Code, run them from the skill folder:
```bash
cd nestjs-battle-tested && claude plugin eval . --allow-tools Write,Edit,Bash --scaffold
```
These are real, billed model runs.

## Notes

- The code in `references/` is a set of **reference implementations**, distilled from production code and trimmed to the mechanism. Check it against the versions you've installed. NestJS (including the new `@nestjs/outbox` and `@nestjs/idempotency`), BullMQ, Prisma, zod and cache-manager all move quickly, which is why the skill tells the agent to read the official docs first.
- The skill tells the agent **not to run your Docker stack** for you. It edits the files and tells you which command to run.
- Requirements: Node.js 20.12+ (24 LTS recommended), NestJS 11+, pnpm, PostgreSQL, Redis.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: one rule, its reason, and its exceptions. A rule without a reason doesn't belong here.

## License

[MIT](LICENSE)
