# syntax=docker/dockerfile:1
#
# Every app in the monorepo, from one file. Build from the repo root:
#
#   docker build --build-arg APP=api -t <project>-api .
#
# Stages: base → deps → build (also the migration image) and prod-deps → runtime.

ARG NODE_VERSION=24.13.0

FROM node:${NODE_VERSION}-alpine AS base
WORKDIR /app
# pnpm at the version `packageManager` names, fetched once and kept in this
# layer for every stage. Retried after 5 and 15 s: one blip shouldn't fail a build.
COPY package.json ./
RUN corepack enable && (corepack install || (sleep 5 && corepack install) || (sleep 15 && corepack install))

# --ignore-scripts: the postinstall (`prisma generate`) needs the schema, which
# isn't copied yet; it runs explicitly in `build`.
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts

# Carries the repo and the Prisma CLI, so compose's `migrate` reuses this stage.
FROM deps AS build
ARG APP
# `prisma generate` reads DATABASE_URL but connects to nothing; a placeholder
# keeps the real one out of the layer.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
COPY . .
RUN test -n "$APP" || (echo "--build-arg APP=<app> is required" && exit 1)
RUN pnpm db:generate && pnpm exec nest build "$APP"

FROM base AS runtime
ARG APP
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
# webpack inlines the app, its libs and the Prisma client into dist/main.js;
# node_modules is what that bundle still requires. The protos ride along as assets.
COPY --from=build /app/dist/apps/${APP} ./dist
# Files read at boot from the working directory go here, e.g.:
# COPY --from=build /app/config/plans.json ./config/plans.json
USER node
CMD ["node", "dist/main.js"]
