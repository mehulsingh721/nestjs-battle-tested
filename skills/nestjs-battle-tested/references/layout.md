# Layout: the monorepo, apps and libs

## Contents
1. Repo shape
2. Scaffolding a new project
3. Adding an app
4. Adding a lib
5. Inside an app
6. The gateway (`api`)
7. File naming

## 1. Repo shape

```
<repo>/
├── apps/
│   ├── api/                 # HTTP gateway: auth, sessions, DTOs, webhooks; forwards over gRPC
│   │   ├── src/
│   │   ├── tsconfig.app.json
│   │   └── (no Dockerfile here: one root Dockerfile with ARG APP)
│   └── <worker>/            # one per bounded context; gRPC server + BullMQ consumers
├── libs/
│   ├── constants/           # every constant, one file per category; data only
│   ├── contracts/           # zod schemas, MessageDef/EventDef/JobDef registry, env, transport helpers
│   │   └── proto/           # generated .proto files, committed
│   ├── db/                  # Prisma: one schema, one generated client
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
├── AGENTS.md                # project-specific rules for every coding agent (assets/AGENTS.template.md)
├── DECISIONS.md
└── package.json             # pnpm, "packageManager" pinned, engines.node = Active LTS
```

Stack defaults: Node Active LTS, NestJS current major, TypeScript strict, pnpm, Prisma, BullMQ, zod + nestjs-zod, nestjs-pino, `@nestjs/microservices` (gRPC + Redis). Check the current versions at install time, not from memory.

**One shared database is the default.** Because services never read each other's tables (`transports.md` §1a), one can later move to its own schema or database when its load, compliance needs or team ownership require it ([Database per Service](https://microservices.io/patterns/data/database-per-service.html)). Record that split in `DECISIONS.md`.

## 2. Scaffolding a new project

1. `nest new <name> --package-manager pnpm --strict`, then convert it to a monorepo: `nest g app api` (this sets `"monorepo": true`) and remove the default app.
2. Copy `assets/tsconfig.json` (the strict flags plus `noUncheckedIndexedAccess`), `assets/eslint.config.mjs`, `assets/Dockerfile`, `assets/docker-compose.yml`, `assets/dockerignore` (as `.dockerignore`), `assets/gitignore` (as `.gitignore`) and `assets/config.example.yaml`. Then run `cp config.example.yaml config.yaml` and fill in your local values.
3. Create the libs with `nest g lib <name>`, choosing `@<scope>` as the prefix. Start with `constants`, `contracts`, `db`, `queue` and `observability`.
4. Write `libs/contracts/src/env.ts` as `config.md` describes: the `config.yaml` loader, plus one zod schema for every setting, parsed once, failing fast at boot. Expose it through `ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: () => ({ ...env() }) })`, wrapped in an `appConfigModule()` function so importing the lib doesn't parse the environment. Inject `ConfigService<Env, true>` in classes. Call `env()` directly only in `main.ts` and in transport factories.
5. Write the project's `AGENTS.md` from `assets/AGENTS.template.md`. If the team's agent reads a different file (`CLAUDE.md`, `GEMINI.md`, `.cursor/rules`), point it at `AGENTS.md` with an import or a symlink, so there's one copy of the rules. Fill in only the parts that belong to this project: its prime directive, its never-build list and its spec map.
6. Add `"proto:sync"`, `"db:generate"`, `"db:migrate"`, `"db:deploy"`, `"infra"` (compose up of the infra services only) and `"stack"` scripts. If the app uses the outbox, `db:deploy` runs `prisma migrate deploy && npx @nestjs/outbox migrate`, so every deploy migrates both.
7. Start `DECISIONS.md` with the choices made while scaffolding.

## 3. Adding an app

1. `nest g app <app> --dry-run`, then run it for real. Rename the generated files so the root is the domain (`<app>.module.ts`, `<app>.controller.ts`, `<app>.service.ts`).
2. Add `<app>` to the server-app list in `libs/constants` (`messagingEnums.servers`), plus its port constant and its env vars (`GRPC_<APP>_HOST/PORT`).
3. Write `main.ts` as below, then define its first `MessageDef`s and run `pnpm proto:sync`.
4. In `nest-cli.json`, give the project an asset entry that copies `libs/contracts/proto/*.proto` into `dist/apps/<app>/proto`.
5. Add a compose service (see `docker.md`) and the app's name to the `build` and `dev` scripts.
6. In `api`, add `ClientsModule.register([{ name: serviceTokens.<app>, ...grpcClient('<app>') }])` and a folder `apps/api/src/<app>/`.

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
