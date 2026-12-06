---
name: nestjs-battle-tested
description: Opinionated house rules for scalable NestJS microservice backends — a Nest CLI monorepo (apps/ + libs/), typed gRPC contracts from one zod registry, services that ask the data owner instead of reading its tables, owner-side Redis caching, BullMQ for durable work, a transactional outbox and idempotency keys for writes that must not be lost or repeated, zod-validated config.yaml, strict TypeScript, DRY, one Dockerfile for every app, and a hardened gateway. Use this whenever you start, scaffold, extend or review a NestJS project — a new app, module, controller, service, consumer, queue, job, RPC, DTO, setting, Dockerfile or compose service — even if the request is just "add an endpoint", "new service", "set up the backend" or "dockerize it" and never mentions the rules. Also use it when writing a new project's AGENTS.md.
license: MIT
compatibility: Node.js 20.12+ (24 LTS recommended; process.loadEnvFile needs 20.12+), NestJS 11+, pnpm, PostgreSQL, Redis, and Docker Compose for the local stack. Works in any agent that supports Agent Skills.
metadata:
  version: "1.2.0"
  repository: "https://github.com/mehulsingh721/nestjs-battle-tested"
---

# Battle-tested NestJS microservices: house rules

These rules come from building a production NestJS monorepo with many apps, and from the code reviews that corrected it. They apply to any NestJS backend. They're written down once so nobody has to restate them per project, so apply them without being asked, and don't ask whether to.

**Precedence.** A project's own instructions file (`AGENTS.md`, or whatever its agent reads: `CLAUDE.md`, `GEMINI.md`, `.cursor/rules`) and specs win where they disagree with this skill. If an existing project already does something differently, follow the project and mention the difference once. Don't refactor toward these rules uninvited.

## Which reference to read

Read only what the task needs:

| Task | Read |
|---|---|
| New project, or a new app or lib in one | `references/layout.md`, then `assets/` |
| A route, RPC, event, queue or job | `references/transports.md` |
| The gateway: `main.ts`, CORS, helmet, timeouts, rate limits, websockets | `references/gateway.md` |
| A read method, a write that changes cached data, or anything in Redis | `references/caching.md` |
| A write that must trigger a job or event, a retry-safe create or charge | `references/reliability.md` |
| Constants, types, naming, lint, DRY, comments | `references/typescript.md` |
| Dockerfile, compose, images, migrations | `references/docker.md` |
| A setting, an env var, `config.yaml`, secrets | `references/config.md` |
| Going to production, or a hardening review | `references/production.md` |
| Checking a scaffold, or seeing where a rule lands as a file | `references/examples.md` |
| Writing the project's `AGENTS.md` | `assets/AGENTS.template.md` |

`assets/` holds files to copy and fill in: `Dockerfile`, `docker-compose.yml`, `dockerignore`, `gitignore`, `config.example.yaml`, `eslint.config.mjs`, `tsconfig.json`, `AGENTS.template.md`.

## Before you write code

1. **Read the official docs for the installed version.** Check `package.json` and `node_modules/<pkg>/package.json`, then follow the documented route (docs.nestjs.com, BullMQ, Prisma, zod). These libraries move faster than training data. A hand-rolled version of something the framework already ships is the most common defect these rules exist to prevent.
2. **Ask "what does Nest already ship for this?"** before writing any infrastructure: `ConfigModule`, `@nestjs/terminus`, `@nestjs/throttler`, `@nestjs/bullmq`, `@nestjs/microservices`, `ConfigurableModuleBuilder`, `enableShutdownHooks`, `ValidationPipe` (via nestjs-zod), `@nestjs/swagger`. Write your own only when the shipped one can't do it, and say why in one line.
3. **Generate building blocks with the Nest CLI**, never by hand: `nest g <schematic> <name> --project <app> --no-spec --dry-run`, then run it for real and fill it in. Create or rename the target module first, because the CLI imports the result into the nearest module. Move files with `git mv`.
4. **Name the thing that nearly does it.** Before you add a file, find what's already there that nearly does the job. Reuse it, or say in one line why it doesn't fit.

## The rules, in brief

Each rule has a reason. When a case falls outside the rule, the reason decides it.

**Layout** (`references/layout.md`)
- A Nest CLI monorepo: `apps/<app>` are deployables, `libs/<lib>` are shared code, imported as `@<scope>/<lib>` through tsconfig paths.
- The root of `apps/<app>/src` *is* the domain: `main.ts`, `<app>.module.ts`, `<app>.controller.ts`, `<app>.service.ts`. Sub-domains are folders holding the same trio. There's no `<app>-app.module.ts` with the domain in a subfolder.
- A class file holds only its class. Its module-level functions go in `<name>.helper.ts` beside it, and its error classes in `<name>.errors.ts`. A BullMQ worker is `<feature>.consumer.ts` beside the service it serves.
- One HTTP gateway (`api`) owns auth, sessions, DTO validation and webhooks. Worker apps have no HTTP server (a webhook receiver is the exception). `api` has one folder per app it forwards to.

**The gateway** (`references/gateway.md`)
- It mounts things in `main.ts` in a fixed order: `trust proxy` scoped to real proxies, `helmet`, CORS origins from validated env (never `'*'` with credentials), raw-body routes before `json()` with explicit limits, then the Redis socket.io adapter. Global guards, pipes, filters and interceptors are `APP_*` providers.
- A `TimeoutInterceptor` gives every route a default timeout, and `@SetTimeout(ms)` overrides it per controller or route. The interceptor must *read* that metadata, it answers 504, and the route timeout is at least as long as the RPC deadline it waits on.
- `@nestjs/throttler` has named tiers (short, medium, long) and **Redis storage**, because in-memory counts multiply by the replica count. Preset decorators (`AuthThrottle`, `WriteThrottle`, `ReadThrottle`) keep the numbers in constants. A trusted client skips limits only on routes that opt in, and only through an identity it can't forge.
- Websockets use the socket.io Redis adapter, so an emit on one replica reaches clients connected to the others.

**Transports** (`references/transports.md`)
- **gRPC** carries request/response between apps. Every call is a typed `MessageDef` in `libs/contracts`, with a zod request and a zod response. Both ends parse, because a service you wrote isn't a service you can trust to have deployed the same contract. The `.proto` files are generated from the registry and committed, and an app refuses to boot on a stale one. gRPC is the default, not a law. Another transport (Nest TCP for a small stack, NATS for queue groups) is fine when the circumstances call for it, recorded in `DECISIONS.md`, as long as the contract registry, parsing at both ends, deadlines and error mapping stay.
- **Request/response for another service's data** (`references/transports.md` §1a). Each service owns its tables and its cache. Others *ask the owner* through its `MessageDef` and never read or write its tables directly. A direct write leaves the owner's cache stale and skips its invariants. A direct read skips its cache. Batch lookups (`getMany({ ids })`) instead of making N calls. Every call has a deadline and a planned way to degrade. Fan out side effects with events or jobs, not chains of synchronous RPCs. Exceptions (a reporting replica, a read model fed by events, an operator's migration) are decided case by case and recorded.
- **Redis pub/sub** carries control-plane events only: fire and forget, reaching every replica.
- **BullMQ** carries anything that must survive a restart, retry, wait or be rate-limited, or that spends money at a provider. "If it costs, it's a job." An RPC times out and gets retried by someone who doesn't know the first call is still running and still billing.
- Use one queue per feature module, not per app, because two `@Processor`s on one queue receive each other's jobs. The consumer switches on `job.name`.
- One Bull root (`QueueModule`) sets the job defaults, *including retention*: `removeOnComplete` and `removeOnFail` by age and count. Without them, BullMQ keeps every finished job, Redis fills to `maxmemory`, and then it refuses every write, which takes down sessions, caches and rate limits along with the queues. A boot-time `QueueMaintenanceService` cleans the backlog from before retention existed. React to failures only on the final attempt.
- Jobs are idempotent, because retries are certain. Every job has a `defineJob` with a zod schema. The payload is parsed at enqueue (bad payloads never reach Redis) and again at execution (operators and old deploys enqueue too).
- Cost recording, auth, tenancy and entitlements are shared libs, never a network hop. A network hop can fail open.

**Reliability: the outbox and idempotency keys** (`references/reliability.md`)
- **A database write that must cause a job, event or message uses the transactional outbox** (`@nestjs/outbox`). Add the message with `outbox.add(tx, …)` in the same transaction, call `notify()` after commit, and let an `@OnOutboxMessage` handler enqueue the BullMQ job with the message id as the job id. Never `commit(); enqueue()`: a crash between the two loses the work. Delivery is at least once, so every consumer is idempotent (inbox, job id, or a unique key).
- **Every request that creates, charges or starts paid work carries an idempotency key.** At the gateway, use `@Idempotent({ required: true })` (`@nestjs/idempotency`): the first request runs, retries replay its response, a request still in flight gets 409, and a reused key with a different body gets 422. The key also travels in the RPC request, and the owner enforces it with a unique constraint, because a caller retrying after a deadline can't know whether the first call committed.
- Redis pub/sub is for signals that are fine to miss. Anything that must not be lost goes through the outbox to a queue or a durable broker. Exceptions (regenerable messages, reconciled work) are recorded.

**Caching** (`references/caching.md`)
- **Decide before caching; caching is the default only once you've decided.** Cache a read only if all four hold: staleness is acceptable, the same key will be asked for again, this service owns the data and every write to it can invalidate, and the source is slower than Redis. Otherwise, leave a `// No cache: <reason>` comment. That covers money and stock, reads inside a write transaction, authorization at the moment of decision, open-ended search, data that changes faster than any TTL, and one-off admin reads. Never cache *because* it's a getter, never cache another service's answer, and never put a cache in front of a missing index. Only the owner caches, because only the owner knows when its data changes.
- Use `CacheService.getOrSet(key, schema, fetch, ttl)`: cache-aside, with concurrent misses coalesced into one fetch, and the value parsed with the contract's zod schema on the way out (JSON turns dates into strings, and old deploys cache old shapes). A cache failure falls through to the source and never fails the read.
- Each entity gets one key builder, with the prefix and a version segment in constants, and one invalidation helper that deletes every key derived from it (by id, by other lookups, the lists it's in). Every write path calls that helper *after* commit, for both the old and the new key values.
- Every key has a TTL: a named constant chosen by how stale the read may be, with a default when none is passed. Keep cache keys apart from BullMQ's, and never use `KEYS`, `FLUSHDB` or pattern deletes.

**Contracts and validation**
- zod everywhere: DTOs (nestjs-zod), env config, LLM structured output, RPC, events and job payloads. Not class-validator.
- A zod schema is the source of its type: `export const fooView = z.object(…)` and `export type FooView = z.infer<typeof fooView>`.
- Boundaries return contract types, never ORM models. Over the wire a `Date` arrives as a string.
- Contracts change expand-then-contract. Add optional fields; never remove or retype in one deploy. Apps roll independently, and old jobs sit in Redis across a deploy.

**Constants and TypeScript** (`references/typescript.md`)
- Every constant lives in one `libs/constants` lib, one file per category. It is data only (no Nest, no zod). Tunables are an `interface` plus a typed object. Value lists use `as const`, and their unions derive from them. Names are camelCase, never SCREAMING_CASE.
- No unnamed tunables in code. A limit, timeout, threshold or zod `.max()` is a named field with a doc comment saying why it has that value. Durations come from `timeConstants`.
- Lists that enforce security or compliance (scopes, allowlists) are `Object.freeze`d and `readonly`.
- Wire strings (message patterns, queue and job names, Redis keys) are contracts. Rename the field freely, but never the string.
- `interface` by default, no TS `enum`, `unknown` and never `any`, function-property signatures, explicit return types on exports, and `noUncheckedIndexedAccess`. Never type-import a class Nest injects by class.

**DRY: one source of truth** (`references/typescript.md` § DRY)
- Every piece of *knowledge* has exactly one authoritative home: a number, a schema, a mapping, a guard, a business rule, a piece of reasoning. Everything else derives from it or reads it. If two places can disagree, eventually they will, and the copy nobody remembered is the one that's wrong.
- Generate, don't copy. Types come from zod (`z.infer`), protos from the contract registry, OpenAPI from the DTOs, and the derived constant from the base one (`keep: limit * 2`).
- Shared code across apps lives in a lib, never pasted into a second app. Infrastructure has one copy too: one Bull root, one config module, one Dockerfile with `ARG APP`, one transport factory, one ESLint ban helper.
- DRY is about knowledge, not text. Two blocks that look alike but change for different reasons aren't duplicates, and merging them couples things that should move separately. Extract when the shared *reason* is clear, usually by the third real copy, not at the first resemblance.

**Multi-tenant projects** (skip this if single-tenant)
- Tenant scope is enforced on every transport: an HTTP guard, an RPC envelope guard and a job-scope wrapper, all feeding one `AsyncLocalStorage` context that an ORM extension reads. Every job payload carries `organizationId`, and a payload without it fails at enqueue.
- `api` signs a short-lived envelope with the scope. Workers verify it and never trust a scope in the body.
- No default tenant, no fallback tenant and no unscoped query. A guard has exactly one copy, on the thing it guards.

**Configuration** (`references/config.md`)
- One zod schema in `libs/contracts/src/env.ts` is the only list of settings: each key's type, default and a doc comment. Nothing reads `process.env` outside it. Classes use `ConfigService<Env, true>`, and only `main.ts` and transport factories call `env()`.
- Locally, settings live in a gitignored `config.yaml`, with a committed `config.example.yaml` documenting every key. The YAML is merged into `process.env` before the parse. Nesting is only a prefix (`redis: {port: 6380}` sets `REDIS_PORT`), lists join with commas, and an empty value means unset. **Real env vars always win**, so containers and CI need no file.
- Fail at boot: a malformed file, or a missing or invalid key, stops startup with every problem listed. The result is parsed once and frozen.
- Production is stricter: the schema refuses dev-only values (fake providers, local storage, loopback URLs, empty CORS) and requires what production needs. Secrets that protect user data come from a secret manager and are refused as env vars in production.

**Lifecycle**
- `app.enableShutdownHooks()` on HTTP apps. Workers use a `closeOnSignal(app)` that closes the gRPC server first, so in-flight calls finish before the DB disconnects.
- Use `bufferLogs: true` plus `app.useLogger(app.get(Logger))` (nestjs-pino), or the first boot lines skip redaction.
- A container's stop grace period must be longer than its slowest job or call.

**Docker** (`references/docker.md`)
- One multi-stage Dockerfile on `node:<lts>-alpine`, built from the repo root with `ARG APP`. It has `deps`, `prod-deps`, `build` and `runtime` stages, a pnpm store cache mount, `--frozen-lockfile --ignore-scripts`, a non-root `USER node`, and `CMD ["node","dist/main.js"]`.
- Compose has a `migrate` one-shot that reuses the `build` stage, and every app `depends_on` it with `service_completed_successfully`. Infra has healthchecks. Worker ports bind to `127.0.0.1`, and only the gateway is public. Shared env goes in an `x-app-env` anchor. Image tags are pinned.
- Secrets are never baked into layers. `.dockerignore` excludes config files with real values.
- **The developer runs Docker.** Don't build, start, restart or tear down their compose stack or images. Say which command it needs (`docker compose up -d --build <svc>`) and let them run it.

**Build less** (`references/typescript.md` § Build less)
- An interface is exactly as wide as its callers. Don't build a layer nothing consumes, or a feature whose trigger has no caller.
- Provider interfaces wrap every vendor (payments, LLM, storage, search), so swapping one is a module registration change. The vendor SDK is imported only in its adapter, and an ESLint `no-restricted-imports` rule makes any other import an error.
- A known shortcut is labelled with a `// LIMIT:` comment naming its ceiling and the trigger that should lift it. An unlabelled shortcut looks exactly like a bug.
- Comments say why, never what, and stay at 8 lines or fewer. Longer reasoning goes in `DECISIONS.md`, with a one-line pointer in the code. (DRY applies to reasoning too: written in two places, it drifts.)

## Working habits

- **Spec first.** If the project has specs, read the relevant one before implementing. If the code proves the spec wrong, propose a change to the spec; don't silently diverge.
- **Decide, record, continue.** Make cheap-to-reverse calls (naming, layout, a library choice) yourself and log them in `DECISIONS.md`: the choice, the alternatives, and what would make it wrong. Stop and ask only for irreversible actions, vendor signups, real spend, or ambiguity that would cost more than a stage of rework.
- **Tests.** Add spec files when the task asks for tests. A load-bearing test (money, isolation, idempotency) must fail against the naive implementation; check that by writing the naive version and watching it fail. Prefer supertest against a real `INestApplication` over calling controller methods directly, which skips guards, pipes and filters.
- **A suggested library is a suggestion.** Weigh it against how the repo already works, and adopt only what's better.
- **Keep the API collection current.** If the project keeps one (Postman, Bruno, Insomnia), update it in the same change as the gateway routes.
- **Narrow checks.** Lint, type-check or test one file or package, not the whole repo, unless you're about to commit.

## Review checklist

Use this list when reviewing a diff or finishing a feature:

- [ ] Nothing hand-rolled that Nest or the installed library already ships
- [ ] Generated with the Nest CLI, placed by the layout rules, and helpers and errors in their own files
- [ ] Every new RPC is a `MessageDef`, the protos are re-synced, and the handler uses `@Handles` + `answer()`
- [ ] Another service's data is fetched from its owner over RPC (batched, with a deadline), never from its tables; any exception is recorded
- [ ] Each new read method passed the four caching questions: it's cached in the owner through `getOrSet`, or it carries `// No cache: <reason>`; writes call the entity's invalidation helper after commit; every key has a named TTL
- [ ] Anything that spends money or must survive a restart is a job: `defineJob`, idempotent, scope in the payload
- [ ] A write that triggers a job or event adds it with `outbox.add(tx, …)` in the same transaction; no `commit(); enqueue()`
- [ ] Create, charge and paid-work routes use `@Idempotent({ required: true })`; the key is in the RPC request and enforced by a unique constraint
- [ ] Queues get the shared retention defaults, the consuming app registers `queueMaintenance(...)`, and failure handling waits for the final attempt
- [ ] Gateway routes: a timeout set (`@SetTimeout` when the default is wrong), a throttle preset on auth and write routes, and any trusted-client exemption opted in per route
- [ ] DRY: no value, schema, mapping or guard written twice; derived values computed from their source; no logic pasted between apps
- [ ] No new module-level `const` outside the constants lib, and no unnamed numbers
- [ ] zod at every boundary, contract types returned, and lenient JSON parses use `.catch()` per field
- [ ] Contract changes are additive (expand, then contract)
- [ ] Multi-tenant: scope enforced on the new path, with no unscoped query
- [ ] Vendor SDK imported only in its adapter
- [ ] New settings are declared in the env schema and `config.example.yaml`; there are no `process.env` reads elsewhere and no defaults at the read site; production rules are added where needed
- [ ] Shutdown, logging and health are wired for any new app, and it has a Dockerfile target and a compose service
- [ ] Every shortcut has a `// LIMIT:` comment, and every comment is 8 lines or fewer and says why
