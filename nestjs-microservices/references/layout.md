# Layout: the monorepo, apps and libs

## Contents
1. Repo shape
2. Scaffolding a new project
3. Adding an app
4. Adding a lib
5. Inside an app
6. The gateway (`api`)
7. File naming
8. Data: a schema per service, then a database per service

**What this is.** A *modular monorepo with RPC boundaries.* The services live in one repo and share one toolchain, but each owns its data and talks to the others only through typed contracts. Each service has its own Postgres schema, role, Prisma schema and migrations from day one (§8). That way, splitting one onto its own database later is a connection-string change, not a rewrite.

## 1. Repo shape

```
<repo>/
├── apps/
│   ├── api/                 # HTTP gateway: auth, sessions, DTOs, webhooks; forwards over gRPC
│   │   ├── src/
│   │   ├── tsconfig.app.json
│   │   └── (no Dockerfile here: one root Dockerfile with ARG APP)
│   └── <worker>/            # one per bounded context; gRPC server + BullMQ consumers
│       ├── prisma/schema.prisma   # this service's models only, in its own Postgres schema (§8)
│       ├── prisma/migrations/     # this service's migrations only
│       └── src/generated/         # its generated Prisma client (gitignored)
├── infra/postgres/init.sql  # one role + one schema per service (§8)
├── libs/
│   ├── constants/           # every constant, one file per category; data only
│   ├── contracts/           # zod schemas, MessageDef/EventDef/JobDef registry, env, transport helpers
│   │   └── proto/           # generated .proto files, committed
│   ├── db/                  # shared Prisma plumbing only (PrismaService base, extensions); no models
│   ├── queue/               # QueueModule (one Bull root), QueueService.enqueue, withJobScope
│   ├── cache/               # CacheModule (Redis store), CacheService.getOrSet / invalidate
│   ├── observability/       # nestjs-pino config, health
│   └── tenancy/             # (multi-tenant only) context, guards, envelope, tenant Prisma
├── scripts/                 # proto:sync and other repo scripts (ts-node + tsconfig-paths)
├── config/                  # owner-edited config checked at boot (optional)
├── docs/                    # specs: 00-index.md is the map
├── Dockerfile               # ARG APP
├── docker-compose.yml
├── .dockerignore
├── eslint.config.mjs
├── nest-cli.json            # "monorepo": true, "webpack": true
├── tsconfig.json            # paths: @<scope>/<lib> → libs/<lib>/src
├── CLAUDE.md
├── DECISIONS.md
└── package.json             # pnpm, "packageManager" pinned, engines.node = Active LTS
```

Stack defaults: Node Active LTS, NestJS current major, TypeScript strict, pnpm, Prisma, BullMQ, zod + nestjs-zod, nestjs-pino, `@nestjs/microservices` (gRPC + Redis). Check the current versions at install time, not from memory.

## 2. Scaffolding a new project

1. `nest new <name> --package-manager pnpm --strict`, then convert it to a monorepo: `nest g app api` (this sets `"monorepo": true`) and remove the default app.
2. Copy `assets/tsconfig.json` (the strict flags plus `noUncheckedIndexedAccess`), `assets/eslint.config.mjs`, `assets/Dockerfile`, `assets/docker-compose.yml`, `assets/dockerignore` (as `.dockerignore`), `assets/gitignore` (as `.gitignore`) and `assets/config.example.yaml`. Then run `cp config.example.yaml config.yaml` and fill in your local values.
3. Create the libs with `nest g lib <name>`, choosing `@<scope>` as the prefix. Start with `constants`, `contracts`, `db`, `queue` and `observability`.
4. Write `libs/contracts/src/env.ts` as `config.md` describes: the `config.yaml` loader, plus one zod schema for every setting, parsed once, failing fast at boot. Expose it through `ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: () => ({ ...env() }) })`, wrapped in an `appConfigModule()` function so importing the lib doesn't parse the environment. Inject `ConfigService<Env, true>` in classes. Call `env()` directly only in `main.ts` and in transport factories.
5. Write the project's `CLAUDE.md` from `assets/CLAUDE.template.md`. Fill in only the parts that belong to this project: its prime directive, its never-build list and its spec map.
6. Add `"proto:sync"`, `"db:generate"`, `"db:migrate"`, `"db:deploy"`, `"infra"` (compose up of the infra services only) and `"stack"` scripts. The `db:*` scripts loop over every service's `prisma/schema.prisma` (§8). Copy `assets/postgres-init.sql` to `infra/postgres/init.sql`, with one block per service.
7. Start `DECISIONS.md` with the choices made while scaffolding.

## 3. Adding an app

1. `nest g app <app> --dry-run`, then run it for real. Rename the generated files so the root is the domain (`<app>.module.ts`, `<app>.controller.ts`, `<app>.service.ts`).
2. Add `<app>` to the server-app list in `libs/constants` (`messagingEnums.servers`), plus its port constant and its env vars (`GRPC_<APP>_HOST/PORT`).
3. Write `main.ts` as below, then define its first `MessageDef`s and run `pnpm proto:sync`.
4. In `nest-cli.json`, give the project an asset entry that copies `libs/contracts/proto/*.proto` into `dist/apps/<app>/proto`.
5. Add a compose service (see `docker.md`) and the app's name to the `build` and `dev` scripts.
6. In `api`, add `ClientsModule.register([{ name: serviceTokens.<app>, ...grpcClient('<app>') }])` and a folder `apps/api/src/<app>/`.
7. If it stores data, give it its own Postgres schema and role in `infra/postgres/init.sql`, plus `apps/<app>/prisma/schema.prisma`, its own `DATABASE_URL` in compose, and a `DATABASE_URL_<APP>` entry for the `migrate` one-shot (§8). Never add its models to another service's schema.

Worker `main.ts`:

```ts
async function bootstrap() {
  // bufferLogs + useLogger, or Nest keeps its own logger and pino's
  // redaction never applies to the boot lines.
  const app = await NestFactory.createMicroservice(OrdersModule, {
    ...grpcServer('orders'),
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  // Closes the gRPC server first, so in-flight calls finish before Prisma goes.
  closeOnSignal(app);
  await app.listen();
}
void bootstrap();
```

Worker root module imports: `appConfigModule()`, `ObservabilityModule`, `DbModule`, `QueueModule` (plus `TenancyModule` if multi-tenant), `BullModule.registerQueue({ name: queueConstants.names.<feature> })` for its own queue, `ClientsModule.register(...)` for any app it calls, then its sub-modules.

## 4. Adding a lib

- `nest g lib <name>`, then add the `@<scope>/<name>` and `@<scope>/<name>/*` paths.
- Its entry is `src/index.ts`. Export only what something imports.
- A lib that must stay portable (one you might extract) imports no `@<scope>/*` and no Nest outside its module file. Enforce that with `no-restricted-imports` in ESLint.
- An error class that a lightweight caller needs is importable on its own (`@<scope>/<lib>/<name>.errors`), so the caller doesn't load the lib's whole Nest module.

## 5. Inside an app

```
apps/orders/src/
├── main.ts
├── orders.module.ts
├── orders.controller.ts      # @Controller() — no route prefix on a microservice
├── orders.service.ts
├── orders.helper.ts          # module-level functions the service/controller use
├── orders.errors.ts          # error classes the service throws
├── orders.consumer.ts        # @Processor(queueConstants.names.orders), switch on job.name
└── refunds/                  # a sub-domain: same trio, own module, own queue
    ├── refunds.module.ts
    ├── refunds.controller.ts
    ├── refunds.service.ts
    └── refunds.consumer.ts
```

- One consumer per queue, registered in the same module as `BullModule.registerQueue` for that queue.
- Split a service when it holds several jobs, not when it passes a line count. Past about 400 lines, ask the question.
- A prompt, or a topic-named pure module (`settle.ts`, `prompt.ts`), is fine as its own file. The helper rule covers the functions *of a class*.

## 6. The gateway (`api`)

Its bootstrap, headers, timeouts, rate limits and websockets are in `gateway.md`. This section covers how it's organised.

- It owns auth (session guard with a real DB check, never middleware-only auth), roles, rate limits, Swagger, webhooks and body parsing.
- Each route validates its DTO with the global nestjs-zod `ValidationPipe`, then forwards with `sendScoped(client, def, payload)`, which parses again against the `MessageDef`.
- Scope comes from the session or a header, never from the body. Make request schemas `.strict()`, so a smuggled `organizationId` is a 400.
- Roles fail closed. Every route declares `@Roles(...)`, `@AnyRole()` or `@Public()`, and add a test that walks the registered routes to check it.
- Declare static routes before `:id` routes.
- One folder per worker app it forwards to (`apps/api/src/orders/`), holding a controller, `*.dto.ts` and a module.

## 7. File naming

| What | File |
|---|---|
| Class | `<name>.<kind>.ts` (`orders.service.ts`, `roles.guard.ts`) |
| Its functions | `<name>.helper.ts` |
| Its errors | `<name>.errors.ts` |
| BullMQ worker | `<feature>.consumer.ts` |
| gRPC contracts | `libs/contracts/src/messaging/patterns/<area>.patterns.ts` |
| Jobs | `libs/contracts/src/jobs.ts` (split by area when large) |
| Constants | `libs/constants/src/<category>.ts` |
| HTTP DTOs | `apps/api/src/<app>/<app>.dto.ts` |

## 8. Data: a schema per service, then a database per service

This is the *schema-per-service* option of the [Database per Service](https://microservices.io/patterns/data/database-per-service.html) pattern, which weighs it against a [shared database](https://microservices.io/patterns/data/shared-database.html). It's this skill's choice: the NestJS docs don't prescribe a data layout.

Each service owns its data, and the database enforces it, not just code review. This is what lets "ask the owner" (`transports.md` §1a) and owner-side caching (`caching.md`) hold up under pressure.

**The default, from the first commit: one Postgres server, one schema per service.**

| Per service | What it is |
|---|---|
| A Postgres **schema** (`orders`) | holds only that service's tables |
| A Postgres **role** (`orders`) | owns that schema, with `search_path` set to it and no grants on any other schema |
| `apps/<service>/prisma/schema.prisma` | that service's models only; the generator outputs to `apps/<service>/src/generated` |
| `apps/<service>/prisma/migrations/` | its own migrations; the migration history table sits in its own schema |
| Its own `DATABASE_URL` | that role's credentials; no app gets another app's URL |

One server keeps operations cheap: one backup, one connection endpoint, one thing to monitor. The schema and role boundary keeps the ownership real: if `orders` tries to `SELECT` from `users.user`, it gets a permission error, not a working shortcut.

```sql
-- infra/postgres/init.sql (template: assets/postgres-init.sql). Dev credentials only.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE ROLE orders LOGIN PASSWORD 'orders';
CREATE SCHEMA orders AUTHORIZATION orders;
ALTER ROLE orders SET search_path = orders;
```

```prisma
// apps/orders/prisma/schema.prisma: Orders' models only
generator client {
  provider = "prisma-client"            // check the generator name for your Prisma version
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"               // URL: this service's DATABASE_URL (prisma.config.ts or env)
}

model Order {
  id           String   @id @default(uuid())
  customerId   String                   // the users service's id: no foreign key across schemas
  customerName String                   // a snapshot taken when the order was placed
  status       String
  createdAt    DateTime @default(now())
}
```

```ts
// apps/orders/src/orders.prisma.ts: this service's client, on the shared plumbing
import { Injectable } from '@nestjs/common';
import { PrismaClient } from './generated/prisma/client';
import { createPrismaService } from '@scope/db';

/** Orders' database: its own schema, its own role, its own generated client. */
@Injectable()
export class OrdersPrisma extends createPrismaService(PrismaClient) {}
```

- **No foreign keys or joins across schemas.** Refer to another service's entity by id. When you need its data, ask the owner (batched, `transports.md` §1a), or store a **snapshot** of the fields you need at the time of the event, like `customerName` above. A snapshot is a deliberate copy, named as one, never written back, and not expected to stay current.
- **`libs/db` holds no models.** It holds the shared plumbing: a `createPrismaService(Client)` factory with connect, disconnect on shutdown, query logging and (if multi-tenant) the tenancy extension. Each service extends it with its own generated client.
- **The `db:*` scripts loop over the services.**
  - `db:generate` runs `prisma generate` for each schema file.
  - `db:migrate` creates a migration for one service: `pnpm db:migrate orders --name add_status`.
  - `db:deploy` runs `prisma migrate deploy` for each service, using that service's URL.

  Check your Prisma version's docs for how to point the CLI at a schema file (a per-service `prisma.config.ts`, or `--schema`).
- **Migrations run as the owning role.** The compose `migrate` one-shot receives one URL per service (`DATABASE_URL_ORDERS`, `DATABASE_URL_USERS`), and the script maps each to `DATABASE_URL` for that service's step. The tables are created by, and owned by, the role that uses them.
- **Expand-then-contract still applies,** inside a service (its replicas roll one at a time) and between services (their RPC and event contracts).
- **Infrastructure tables belong to their service too.** A service's outbox, inbox and idempotency tables live in its own schema, or in a sibling schema its role owns (`orders_outbox`). They're never shared across services.
- **Reporting across services** reads a read replica, or a read model fed by the services' events. Never grant a reporting role read access to every service's schema.

**When to move a service onto its own database or server.** Because nothing crosses the schema boundary, this is an operations change: dump and restore one schema, then change one URL. Do it when:
- its load (connections, IO, storage) starts to hurt the others, or it needs its own scaling and failover
- it needs different backup, retention, encryption or compliance handling (payments, PII, regulated data)
- it needs a different datastore (time-series, search, a document store)
- a separate team owns it and deploys on its own cadence, or you want a smaller blast radius for outages and bad migrations

**Exception, recorded in `DECISIONS.md`:** a throwaway prototype may start with one shared Prisma schema. Even then, each module owns its tables, enforced by a lint rule banning `prisma.<otherModel>` outside the owner, and the decision names the trigger for the split.
