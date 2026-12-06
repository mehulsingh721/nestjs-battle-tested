# Configuration: `config.yaml` + one zod env schema

## Contents
1. The rules
2. The files
3. The loader: YAML into `process.env`
4. The schema: `env()`
5. Production checks
6. Using config in code
7. Docker, CI and deploys
8. Adding a setting
9. Checklist

## 1. The rules

1. **One zod schema is the only list of settings.** `libs/contracts/src/env.ts` declares every key, its type, its default and why it exists. Nothing reads a setting the schema doesn't declare.
2. **Locally, settings live in `config.yaml`.** It's gitignored and holds real values, including dev secrets. `config.example.yaml` is committed: every setting, grouped and commented, with safe placeholder values.
3. **The YAML is merged into `process.env`; it isn't a second config system.** Nesting is only a prefix: `redis: {port: 6380}` sets `REDIS_PORT`. The schema still parses `process.env`, so a container that sets real env vars and a laptop with a YAML file go through the same parse.
4. **Real environment variables always win** over the file. Containers, CI and a one-off `PORT=4000 pnpm dev` override it without editing anything.
5. **Fail at boot, never later.** A malformed `config.yaml`, a missing required key or a bad value stops the process at startup with every problem listed, not at the first request that needs it.
6. **Parse once and freeze.** `env()` loads and parses on first access, caches the result and freezes it. Settings are static for the life of the process.
7. **Production is stricter.** The schema refuses dev-only values (fake providers, local storage, loopback URLs) and requires what production needs.
8. **Secrets that protect user data** (encryption keys, signing keys) come from a secret manager in production, never from app config. The schema refuses them as env vars when `NODE_ENV=production`.

## 2. The files

| File | Committed | Holds |
|---|---|---|
| `libs/contracts/src/env.ts` | yes | the loader, the zod schema, `env()` |
| `config.example.yaml` | yes | every setting, grouped, commented, placeholders only |
| `config.yaml` | **no** (gitignored, dockerignored) | your real local values |
| `.env` | no | legacy fallback, read only when there's no `config.yaml` |

`.gitignore` and `.dockerignore` both list `config.yaml`, `.env` and `.env.*`. Keep `config.example.yaml` out of images too, since it's only documentation.

The template is `assets/config.example.yaml`. To start, copy it: `cp config.example.yaml config.yaml`.

## 3. The loader

```ts
// libs/contracts/src/env.ts
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * YAML merged into `process.env`. Real env vars win. A null or empty value
 * means unset and is skipped, so a `key: ""` placeholder can't defeat a
 * default. Nesting is a prefix (`redis: {port: 6380}` → `REDIS_PORT`); a
 * list joins with commas into the string the schema splits back apart.
 */
export function applyYamlConfig(text: string): void {
  merge(parse(text), '');
}

function merge(node: unknown, prefix: string): void {
  if (!node || typeof node !== 'object') return;
  for (const [key, raw] of Object.entries(node)) {
    const name = prefix ? `${prefix}_${key.toUpperCase()}` : key.toUpperCase();
    const value: unknown = Array.isArray(raw) ? raw.join(',') : raw;
    if (value && typeof value === 'object') {
      merge(value, name);
      continue;
    }
    // Narrowed, not cast: a shape this doesn't handle is a compile error,
    // not the string "[object Object]" landing in an env var.
    if (typeof value === 'string' && value !== '') process.env[name] ??= value;
    else if (typeof value === 'number' || typeof value === 'boolean') process.env[name] ??= String(value);
  }
}

/** `config.yaml` first, `.env` as the fallback. A no-op when neither exists (containers). */
export function loadEnv(): void {
  let text: string | undefined;
  try {
    text = readFileSync('config.yaml', 'utf8');
  } catch {
    /* no config.yaml */
  }
  if (text !== undefined) {
    // A parse error propagates on purpose: a malformed file fails the boot,
    // and never falls back silently to a stale .env.
    applyYamlConfig(text);
    return;
  }
  try {
    process.loadEnvFile();
  } catch {
    /* no .env either */
  }
}
```

- **`??=` is what makes real env vars win.** The file only fills keys the environment hasn't set.
- **The tree is only for presentation.** Every group name is already a prefix the schema spells out, so there's no second list of keys to keep in sync. Flat `KEY: value` lines work too.
- The file is read from the **working directory**, which is where the app starts locally and `/app` in the image.
- The dependency is `yaml` (zero dependencies). Node can't parse YAML natively.

## 4. The schema

```ts
const base = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    REDIS_HOST: z.string().min(1).default('localhost'),
    REDIS_PORT: z.coerce.number().int().positive().default(6379),
    /** Where each worker answers gRPC; loopback when unset, required in production. */
    GRPC_ORDERS_HOST: z.string().min(1).optional(),
    GRPC_ORDERS_PORT: z.coerce.number().int().positive().default(50051),
    /** Comma-separated in env; a YAML list in config.yaml. */
    CORS_ORIGINS: z.string().default('').transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
    QUEUE_CLEANUP_ON_BOOT: z.stringbool().default(true),
    /** 'off' runs this replica without the outbox relay (reliability.md §8). */
    OUTBOX_RELAY: z.enum(['on', 'off']).default('on'),
    PAYMENTS_PROVIDER: z.enum(['fake', 'stripe']).default('fake'),
    PAYMENTS_API_KEY: z.string().min(1).optional(),
  });
const schema = base.superRefine(productionChecks); // §5

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Parsed once, then frozen. Throws on first call, at boot, listing every problem. */
export function env(): Env {
  if (cached) return cached;
  // Loaded here, not in main.ts: imports are hoisted, so a module that reads
  // config at load time would otherwise run before the entrypoint's first line.
  loadEnv();
  // `KEY=` in a .env file means "unset", not "empty string".
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${detail}`);
  }
  cached = Object.freeze(parsed.data);
  return cached;
}

/** Tests only: re-parse after changing process.env. Prefer overrideProvider on ConfigService. */
export function resetEnvCache(): void {
  cached = undefined;
}
```

- **Coerce at the boundary.** Env values are strings: use `z.coerce.number()` for numbers and `z.stringbool()` (zod 4) for booleans. Never use `z.coerce.boolean()`, which turns `"false"` into `true`.
- **Every key has a doc comment** saying what it does, its unit and what's required when.
- **Defaults belong in the schema, never at the read site** (`env().PORT ?? 3000` is a second copy of the default).
- **Any import path that runs before the tsconfig path aliases** (a `prisma.config.ts`, a script) imports `env.ts` and its constants by relative path. Leave a comment saying why.

## 5. Production checks

```ts
function productionChecks(env: z.infer<typeof base>, ctx: z.RefinementCtx): void {
  if (env.NODE_ENV !== 'production') return;
  const need = (key: keyof typeof env, message = 'Required in production.'): void => {
    if (env[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message });
  };
  need('GRPC_ORDERS_HOST');
  if (env.PAYMENTS_PROVIDER === 'fake') {
    ctx.addIssue({ code: 'custom', path: ['PAYMENTS_PROVIDER'], message: 'The fake provider takes no money; production refuses it.' });
  }
  if (env.PAYMENTS_PROVIDER === 'stripe') need('PAYMENTS_API_KEY');
  if (env.CORS_ORIGINS.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'List the frontend origins; never fall back to *.' });
  }
}
```

- **Dev-friendly defaults, strict production.** `fake` providers, local storage, `localhost` URLs and open CORS are fine on a laptop. Production refuses each one with a message saying what to set instead.
- **Requirements that depend on a feature flag** are written as such: "required in production *while* `FEATURE_ENABLED`".
- **Secrets that belong in the secret manager** are refused as env vars in production, so a misconfigured deploy fails loudly instead of quietly using a weaker path.
- **The messages are written for the operator** reading a crash log at 2 a.m.: what's wrong and what to set.

## 6. Using config in code

- Classes inject `ConfigService<Env, true>`, which reads the same parsed object through `appConfigModule()` (`layout.md` §2). Read values with `config.get('PORT', { infer: true })`. Tests swap config with `overrideProvider`.
- Call `env()` directly only where DI doesn't reach: `main.ts`, transport factories, and module-level code that runs before Nest.
- **Never read `process.env.X` anywhere else.** A raw read skips parsing, defaults and production checks, and it's a key the schema may not even declare. Add an ESLint `no-restricted-properties` rule for `process.env` outside `env.ts`.
- Settings are frozen. If something must change at runtime (feature flags, prices), it belongs in the database or a watched file with its own schema, not in env.

## 7. Docker, CI and deploys

- **Compose** mounts the developer's file read-only (`./config.yaml:/app/config.yaml:ro`) and sets only the values that differ inside the container network (service hostnames) as real env vars, which win over the file. See `docker.md`.
- **Images never contain `config.yaml`.** It's in `.dockerignore`.
- **CI and deployed environments** set real env vars, or inject them from the secret manager. They have no `config.yaml`, so the loader does nothing.
- **Owner-edited structured config** (a price list, plan definitions) is a separate JSON file under `config/`, with its own zod schema checked at boot and a `pnpm <x>:check` script. It's committed, reviewed and copied into the image.

## 8. Adding a setting

1. Add the key to the schema, with its type, default and a doc comment, plus a production rule in `productionChecks` if it needs one.
2. Add it to `config.example.yaml` under its group, with a comment and a safe placeholder.
3. Read it through `ConfigService` (or `env()` where DI doesn't reach).
4. If containers need a different value, set it in compose's `x-app-env`. If it's a secret in production, add it to the secret manager and the deploy's task definition.
5. Tell the team to add it to their own `config.yaml`. A required key with no default fails their next boot with a clear message, which is the point.

## 9. Checklist

- [ ] New settings are declared in the schema (type, default, doc comment) and in `config.example.yaml`
- [ ] No `process.env` reads outside `env.ts`
- [ ] Defaults live only in the schema
- [ ] Numbers use `z.coerce.number()`, booleans `z.stringbool()`, lists are comma-split
- [ ] Production refuses dev-only values and requires what it needs, with operator-readable messages
- [ ] `config.yaml` and `.env*` are in `.gitignore` and `.dockerignore`
- [ ] Secrets that protect user data come from the secret manager in production
