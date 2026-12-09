# nestjs-battle-tested

**Battle-tested rules for scalable NestJS microservices, as an Agent Skill for any coding agent.** Every rule here survived production: each one exists because something broke without it.

House rules from a production NestJS monorepo, packaged as an [Agent Skill](https://agentskills.io), the open format that dozens of coding agents load (Amp, Claude Code, Cline, Codex, Continue, Cursor, Gemini CLI, GitHub Copilot, Goose, OpenCode, OpenHands, Roo Code, Windsurf, Zed and [many more](INSTALL.md#4-where-each-agent-looks-for-skills)): typed gRPC contracts from one zod registry, owner-side Redis caching, BullMQ for anything that costs money or must survive a restart, a transactional outbox and idempotency keys for writes that must not be lost or repeated, and a gateway that fails closed. Your coding agent stops reinventing the backend in every project.

Write the rules down once, and stop repeating them in every project's prompt.

## Install

It works in any agent that supports Agent Skills. Choose one:

**One command, any agent.** The open-source [`skills` CLI](https://github.com/vercel-labs/skills) installs straight from this repo (nothing is published to npm):

```bash
npx skills add mehulsingh721/nestjs-battle-tested        # this project
npx skills add mehulsingh721/nestjs-battle-tested -g     # every project on this machine
```

It detects your agents and asks which to install into. Add `-a <agent>` to choose up front (for example `-a opencode -a cursor`), or `-y` to skip prompts.

**By hand, any agent.** Copy the `skills/nestjs-battle-tested` folder into your agent's skills folder, keeping its name:

```bash
git clone https://github.com/mehulsingh721/nestjs-battle-tested
cp -R nestjs-battle-tested/skills/nestjs-battle-tested <your-agent's-skills-folder>/
```

Many agents read the shared project folder `.agents/skills/`, including Amp, Cline, Codex, Cursor, Gemini CLI, GitHub Copilot, Kilo Code, OpenCode and Zed. For those, one copy in your project serves them all:

```bash
mkdir -p .agents/skills
cp -R /path/to/nestjs-battle-tested/skills/nestjs-battle-tested .agents/skills/
```

**[INSTALL.md](INSTALL.md) lists the project and global folder for every supported agent**, from AdaL to Zed, plus native installers (the Claude Code plugin marketplace, and uploading to the Claude apps), how to update and remove it, and how to check it's loaded.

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
skills/nestjs-battle-tested/      ← the skill: this folder is what gets installed
  SKILL.md                        The rules in brief, working habits, review checklist
  references/
    layout.md                     Monorepo shape, scaffolding, adding apps and libs, file naming
    transports.md                 gRPC contract registry (and its JsonMessage trade-off),
                                  request/response between services, Redis events, BullMQ
    reliability.md                Transactional outbox + idempotency keys (@nestjs/outbox,
                                  @nestjs/idempotency), consumers, operations
    caching.md                    Decide-first criteria, owner-side caching, keys, invalidation, TTLs
    config.md                     config.yaml + one zod env schema, fail at boot, production checks
    gateway.md                    main.ts order, helmet/CORS/proxy, timeouts, rate limits, websockets
    typescript.md                 Constants, types, style, DRY, build-less rules, comments
    docker.md                     Dockerfile and compose rules
    production.md                 Production-hardening checklist (P0–P3), each with "Done when"
    examples.md                   The scaffold tree for a gateway + one worker, one request traced
  assets/                         Dockerfile, docker-compose.yml, dockerignore, gitignore,
                                  config.example.yaml, eslint.config.mjs, tsconfig.json,
                                  AGENTS.template.md
  evals/                          Eight eval cases (scaffold, existing-app precedence, cross-service
                                  read, outbox + idempotency, caching search, cached child read,
                                  two seeded reviews)
.claude-plugin/                   Manifests for installing from the Claude Code plugin marketplace
INSTALL.md                        Every install method, and the skills folder of each agent
CHANGELOG.md  CONTRIBUTING.md  LICENSE
```

When the skill triggers, the agent reads `SKILL.md`, and it opens a reference only when the task needs it, so the context stays small.

## Use

You don't need to invoke it. It triggers on NestJS work:

- "Set up a new NestJS backend with an API gateway and an orders service"
- "When an order is placed, send a confirmation email, and make sure retries don't double-order"
- "The orders app needs the customer's profile from the users service"
- "Cache the product lookups"
- "Dockerize the new notifications app"
- "Review this diff before I merge"

Agents that let you call a skill by name (often as `/nestjs-battle-tested`) can invoke it directly.

**Starting a new project:** ask your agent to scaffold a gateway and one worker with this skill. It copies the assets, sets up the libs, and writes an `AGENTS.md` from `assets/AGENTS.template.md` that holds only what's specific to your project. If your agent reads a different file (`CLAUDE.md`, `GEMINI.md`, `.cursor/rules`), point it at `AGENTS.md`. `references/examples.md` shows the tree you should end up with.

## Opinions, and how to override them

This is an opinionated stack: NestJS, pnpm, Prisma, zod (not class-validator), BullMQ, Redis, gRPC, PostgreSQL, and Docker Compose for local development.

- **It's a Nest CLI monorepo with real service boundaries, on one shared database.** Each service owns its tables, and the others ask it over RPC and never query them, but they share one Postgres database and one Prisma schema. It's not textbook database-per-service. Ownership is enforced by the contracts and the review checklist, and optionally by per-app database roles or a lint rule.
- **Your project wins.** A project's own instructions file (`AGENTS.md` or its agent's equivalent) and specs take precedence, and an existing project's conventions are followed rather than refactored uninvited.
- **Exceptions are part of the rules.** gRPC is the default, not a law, and a read is cached only after it passes four questions. Each exception is written down with *what would make it wrong*.
- **Multi-tenancy is optional.** The tenant-isolation rules apply only when your app is multi-tenant.

## Evals

`skills/nestjs-battle-tested/evals/` holds eight test prompts with graded expectations:
- scaffolding a gateway and a worker
- **adding a feature to an existing app** (class-validator + TypeORM) without hijacking it: it must follow the app's style, not migrate it to the skill's defaults
- reading another service's data
- an order write that must enqueue a job and survive retries
- caching a search endpoint
- a cached child read with an ownership check, which must make zero database queries on a warm cache
- reviewing a file seeded with violations
- reviewing a gateway and a queue setup seeded with production gaps (headers, CORS, rate limits, timeouts, roles, job retention, failure handling)

Where a result can be checked mechanically, the grader is deterministic: a regex over a file, a file that must or mustn't exist, or a tool that must never be called (for example, no `docker compose up`). The rest are judged by a model against a written rubric.

Each case is a folder with `prompt.md` (the task), `case.yaml` (what success looks like) and `graders/` (one checkable statement per file). To run one in any agent, install the skill, give the agent the prompt, and check the result against the graders. The layout is also the one `claude plugin eval` reads, if you use Claude Code: `cd skills/nestjs-battle-tested && claude plugin eval . --allow-tools Write,Edit,Bash --scaffold` (these are real, billed model runs).

## Notes

- The code in `references/` is a set of **reference implementations**, distilled from production code and trimmed to the mechanism. Check it against the versions you've installed. NestJS (including the new `@nestjs/outbox` and `@nestjs/idempotency`), BullMQ, Prisma, zod and cache-manager all move quickly, which is why the skill tells the agent to read the official docs first.
- The skill tells the agent **not to run your Docker stack** for you. It edits the files and tells you which command to run.
- Requirements: Node.js 20.12+ (24 LTS recommended), NestJS 11+, pnpm, PostgreSQL, Redis.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: one rule, its reason, and its exceptions. A rule without a reason doesn't belong here.

## License

[MIT](LICENSE)
