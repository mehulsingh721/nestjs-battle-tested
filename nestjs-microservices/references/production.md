# Production hardening

This is the list that a production-readiness review of a real NestJS monorepo produced: the parts that were missing when "it works locally" was true. Treat each item as a default for a new project, and use the list as a review checklist for an existing one. Each item has a **Done when** you can test.

## P0: before anything is reachable

**Writes that can't be lost or repeated** (`reliability.md`)
- Every write that must cause a job, event or message uses the transactional outbox (`@nestjs/outbox`): `outbox.add(tx, …)` in the same transaction, delivered to BullMQ with the message id as the job id.
- Every route that creates, charges or starts paid work has `@Idempotent({ required: true })` (`@nestjs/idempotency`). The key travels in the RPC request, and the owner enforces it with a unique constraint.
- The outbox and idempotency stores are durable, never in memory. Outbox migrations run at deploy, and `npx @nestjs/outbox status` runs in CI.
- *Done when:* killing the worker between commit and enqueue still delivers the job exactly once, and a client retrying `POST /orders` with the same key gets one order and a replayed response.

**Graceful shutdown**
- `enableShutdownHooks()` on HTTP apps, and `closeOnSignal` on workers (`transports.md` §9).
- Workers drain on `onApplicationShutdown`: they stop taking jobs and let in-flight ones finish.
- The stop grace period is longer than the slowest job.
- *Done when:* `docker compose stop <worker>` mid-job lets the job finish and logs a clean shutdown.

**CI**
- GitHub Actions runs a format check, lint (`--max-warnings 0`), `tsc --noEmit` and tests, with Postgres and Redis as service containers.
- It builds every app's image, so a broken Dockerfile is caught before deploy.
- `main` is protected and needs CI to pass.
- *Done when:* a PR with a type error can't merge.

**HTTP edge** (the gateway's `main.ts`; the code for each item is in `gateway.md`)
- `app.use(helmet())`
- `app.enableCors({ origin: [FRONTEND_URL], credentials: true })`, configured explicitly in code
- `app.set('trust proxy', …)` scoped to your real proxies, so rate limits and logs see the client's IP
- Explicit body limits, and raw-body routes (uploads, webhook signatures) mounted *before* `json()`
- `@nestjs/throttler` with **Redis storage** (in-memory limits are wrong past one replica), registered with `APP_GUARD`, with tighter limits on routes that cost money
- A CSRF strategy for cookie-authenticated routes (an origin check, or confirmed `SameSite`)
- Swagger off in production
- *Done when:* helmet's headers are present, an unknown origin is refused, and the request over the limit gets a 429.

**Authorization fails closed**
- The roles guard denies when a route has no metadata. Every route declares `@Roles`, `@AnyRole` or `@Public`.
- A test boots the gateway, walks every registered route, and fails on any route with no role metadata.
- The session guard does a real DB check. Middleware-only auth is not enough (CVE-2025-29927).

**Health**
- The gateway has `@nestjs/terminus`, with `/health/live` and `/health/ready` (DB, Redis, workers).
- Workers serve `grpc.health.v1`. Add a Docker `HEALTHCHECK` or compose `healthcheck:` for the apps, not only the infra.
- *Done when:* stopping Postgres turns `/ready` into a 503 while `/live` stays 200.

**Cost abuse** (if the project calls paid providers)
- One metering seam with a daily cap per environment, plus a per-account ceiling.
- A hard spend limit at each provider (prepaid, auto top-up off). The daily cap can't see a leaked key.
- Provider keys go only to the apps that call them.
- Per-route rate limits on anything that spends.

**Secrets**
- Keys that encrypt user tokens come from a secret manager, never from app env vars.
- User tokens are encrypted at rest, redacted in the pino serializer, and never returned by any API.

## P1: use the framework properly

- **API contract:** OpenAPI generated from the nestjs-zod DTOs (`cleanupOpenApiDoc`), with responses described as well as requests. Commit `openapi.json` and fail CI when it drifts. Generate the frontend client from it.
- **Versioning:** `app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' })`.
- **One pagination convention** (a cursor plus a limit with a max) and **one error body** (RFC 9457 problem details, carrying the request ID), both defined once in contracts.
- **Config is injectable:** `ConfigService<Env, true>` everywhere except `main.ts` and transport factories, so tests use `overrideProvider` rather than mutating `process.env`.
- **Dynamic modules:** shared libs use `forRootAsync` or `ConfigurableModuleBuilder`. Use one Bull root and one shared Redis client provider.
- **BullMQ:** `defaultJobOptions` set once, *with* `removeOnComplete` and `removeOnFail` by age and count (without them, Redis fills until it refuses every write). A boot-time `QueueMaintenanceService` cleans the backlog from before retention was set. `@OnWorkerEvent('failed')` acts on the final attempt only. `lockDuration` is reviewed for long jobs, and Bull Board sits behind an owner-only guard (`transports.md` §8).
- **Request context:** one `AsyncLocalStorage` context (or `nestjs-cls`) carried through HTTP, RPC and jobs.

## P2: running at scale

- **Observability:** a request ID (`genReqId` from `x-request-id`, echoed in the response and the error body). An OpenTelemetry SDK preloaded *before* Nest (`node --require ./instrumentation`), with HTTP, pg, ioredis, Nest and BullMQ instrumentation, and trace context carried in job payloads and gRPC metadata. Trace IDs in pino logs. Metrics for route latency and error rate, queue depth, job failures, DB pool and spend. Error tracking tagged with the release. *Don't claim tracing in a spec until it exists.*
- **Resilience:** a circuit breaker around flaky vendors, and retries with jitter on idempotent calls only. (The outbox and idempotency keys are P0, above.)
- **Security:** an SSRF guard on user-supplied URLs (block private and link-local ranges *after* DNS resolution). Dependency and image scanning in CI. Postgres RLS as a second layer for raw SQL that the ORM extension can't scope. Block the cloud metadata endpoint (IMDS) for container users.
- **Code size:** split any service past about 400 lines by responsibility. Use a nest-commander entry point for backfills, so they reuse DI and config validation.

## P3: tooling

- The SWC builder (`"builder": "swc"`), or Rspack in Nest 12.
- Testcontainers for DB-backed specs, so tests don't need a running stack.
- Coverage thresholds, with generated code excluded.
- ESLint: `no-floating-promises` and `no-misused-promises` as errors, and `noImplicitOverride` in tsconfig.
- husky, lint-staged and commitlint.
