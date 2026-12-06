# Docker and compose

Templates: `assets/Dockerfile`, `assets/docker-compose.yml`, `assets/dockerignore` (copy it to `.dockerignore`).

**Don't run Docker yourself.** The developer runs their own stack. Don't build, start, restart, stop or prune images or containers. When a change needs a rebuild, say which command to run, for example `docker compose up -d --build orders`, and why. You may read and edit the Dockerfile and compose file, and `docker compose config` is a harmless way to validate one.

## The Dockerfile

Use one file for every app, built from the repo root with `--build-arg APP=<app>`. A copy per app that differs only in the app's name is a DRY violation, and one copy always drifts.

Stages:

| Stage | Holds | Why |
|---|---|---|
| `base` | `node:<lts>-alpine`, corepack, pnpm at the `packageManager` version | pnpm is fetched once and reused by every stage, with a retry, because one network blip fails a build |
| `deps` | all dependencies, `--frozen-lockfile --ignore-scripts` | `postinstall` (`prisma generate`) needs the schema, which isn't copied yet |
| `prod-deps` | `--prod` dependencies | what the bundle still `require`s at runtime |
| `build` | the repo, `prisma generate`, `nest build $APP` | also the **migration image**: it carries the Prisma CLI and the schema |
| `runtime` | `prod-deps`' `node_modules` + `dist/apps/$APP` | small, `NODE_ENV=production`, `USER node` |

Rules:
- Pin `NODE_VERSION` to an exact Active LTS (`ARG NODE_VERSION=24.x.y`), and pin every image tag in compose.
- Use a pnpm store cache mount: `RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install …`
- `prisma generate` reads `DATABASE_URL` but connects to nothing, so set a placeholder `ENV` in the build stage. That keeps the real secret out of the layer.
- `nest build` with `"webpack": true` inlines the app, its libs and the generated Prisma client into a single `main.js`. Copy `dist/apps/$APP` to `./dist` and run `node dist/main.js`.
- Copy the proto assets with the dist (the nest-cli asset rule puts them in `dist/apps/$APP/proto`).
- Copy any file the app reads at boot from the working directory (for example `config/plans.json`).
- The runtime runs as non-root `USER node`. Any writable directory is created and `chown`ed before `USER`.
- Native optional dependencies with JS fallbacks need no compiler on alpine. Don't add `build-base` unless a build actually fails without it.
- Never bake secrets in. `.dockerignore` excludes `.env*`, `config.yaml` and anything else holding real values, and config arrives as env vars or a read-only mount.

## The compose file

```yaml
name: <project>

x-app-env: &app-env          # only values that differ inside the network
  NODE_ENV: development     # DATABASE_URL is per service, below: each app gets only its own role
  REDIS_HOST: redis
  REDIS_PORT: 6379
  GRPC_ORDERS_HOST: orders   # workers by service name; ports keep env.ts defaults

x-app: &app
  environment: *app-env
  volumes: ['./config.yaml:/app/config.yaml:ro']   # secrets for dev; real env vars win over it
  restart: unless-stopped
  depends_on:
    redis: {condition: service_healthy}
    migrate: {condition: service_completed_successfully}
```

- **Infra services** (postgres, redis and the like) have a `healthcheck:`. Apps `depends_on` them with `condition: service_healthy`.
- **Postgres** is one server, with one schema and one role per service (`layout.md` §8). Compose mounts `infra/postgres/init.sql` into `/docker-entrypoint-initdb.d`, which creates them the first time the data volume is empty. To re-run it after adding a service, add that service's block by hand or recreate the volume. The bootstrap superuser is for that script only; no app connects as it.
- **Each app gets its own `DATABASE_URL`,** with its own role's credentials, in its service's `environment:` (`<<: *app-env` plus `DATABASE_URL`). Never put a shared `DATABASE_URL` in `x-app-env`.
- **`migrate`** is a one-shot: `build: {context: ., dockerfile: Dockerfile, target: build, args: {APP: api}}`, `command: pnpm db:deploy`, `restart: 'no'`. It gets one URL per service (`DATABASE_URL_ORDERS`, …), so each service migrates as its own role. Every app waits for `service_completed_successfully`, so no app boots against an old schema.
- **Other one-shots** (bucket creation, seed) follow the same pattern: `restart: 'no'`, retry inside the script until the dependency answers, and apps wait for them.
- **Ports.** The gateway is published (`'3000:3000'`). Workers publish on loopback only (`'127.0.0.1:50051:50051'`), for e2e tests and grpcurl on the host. Choose host ports that don't collide with other local stacks on the machine, and leave a comment saying which ports are taken.
- **`stop_grace_period`** on any app whose job or call can outlast the default 10s. Make it longer than the slowest one, or a deploy kills the work and the retry pays twice.
- **Host services in dev** (Ollama, for example): add `extra_hosts: ['host.docker.internal:host-gateway']`, and override that service's URL in `x-app-env`.
- A service that needs `network_mode: service:<x>` can't also take `extra_hosts`. Give it its own block instead of `<<: *app`.
- **Scripts:** `pnpm infra` runs `docker compose up -d --wait <infra services>`, for the host-side `nest start -w` loop. `pnpm stack` runs `docker compose up -d --build --remove-orphans` for the full stack. The developer runs both.
- Volumes are named, never bind-mounted data directories.

## Checklist for a new app

- [ ] The root Dockerfile builds it (`--build-arg APP=<app>`); there's no new Dockerfile
- [ ] A compose service using `<<: *app` with `build.args.APP`, a loopback port and `stop_grace_period` if needed
- [ ] Its host and port are in `x-app-env` for every app that calls it
- [ ] Added to the `build` and `dev` scripts
- [ ] The nest-cli asset entry for its proto
