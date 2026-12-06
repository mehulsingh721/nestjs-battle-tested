# Constants, types, style, and building less

These apply to every file in `apps/`, `libs/` and `test/`. Rules marked *(lint)* are enforced by `assets/eslint.config.mjs`; code review catches the rest.

## Contents
1. Constants
2. Types
3. Style
4. DRY: one source of truth
5. Build less
6. Comments

## 1. Constants

- **Every constant lives in `libs/constants`, never in the file that uses it.** There's one file per category (`queue.ts`, `time.ts`, `orders.ts`), all re-exported from `index.ts`. A new category is a new file. A module-level `const FOO = …` in an app or another lib is a defect.
- **There are two shapes and nothing else.**
  - *Tunables* are an interface plus an object typed by it. The object never infers its own type.
    ```ts
    export interface OrderConstants {
      /** Refunds past this age need a person: the card network's dispute window. */
      refundWindowMs: number;
      /** LIMIT: guessed; tune once real basket sizes are logged. */
      maxLines: number;
    }
    export const orderConstants: OrderConstants = {
      refundWindowMs: 30 * timeConstants.dayMs,
      maxLines: 100,
    };
    ```
  - *Value lists* use `as const`, with unions derived from them and zod validating with `z.enum`:
    ```ts
    export const orderEnums = { states: ['draft', 'paid', 'refunded'] } as const;
    export type OrderEnums = typeof orderEnums;
    export type OrderState = OrderEnums['states'][number];
    // contracts: state: z.enum(orderEnums.states)
    ```
  - They're split because an interface can't name unions derived from its own object.
- **camelCase names, never SCREAMING_CASE** *(lint)*: `oauthConstants.scopes.read`, not `REQUESTED_SCOPES`.
- **No unnamed tunables in code.** A threshold, limit, weight, timeout, retry count, byte count, page size or zod `.max()` is a named field with a doc comment saying why it has that value. 0, 1, -1, indices and arithmetic identities are exempt. Durations use `timeConstants` (`30 * timeConstants.minuteMs`), never `1_800_000`.
- **One value, one place.** A value derived from another is computed from the object (`keep: limit * 2`), not copied.
- **Guard lists are frozen.** A list that enforces security or compliance (OAuth scopes, an endpoint allowlist) is wrapped in `Object.freeze` and marked `readonly` in its interface.
- **Wire strings are contracts.** Message patterns, queue and job names, metadata keys, injection-token descriptions and Redis keys are read by apps that deploy separately. Renaming the field is free; changing the string is a breaking change and goes expand-then-contract.
- **The lib is data only.** It imports nothing but types (from the db lib or itself). It has no Nest, no zod and no behaviour, which is why pure modules can depend on it.
- **Generated files aren't edited by hand.** That covers the Prisma client, the protos and anything a `scripts/` file writes. Edit the source and regenerate. Apps refuse to boot on stale output where that's possible.
- **Owner-edited config** (prices, plans) can be a JSON file under `config/`, validated by a zod schema at boot and by a `pnpm <x>:check` script. It's the one exception to "constants live in the lib".

## 2. Types

- **`interface` by default.** Use `type` only for what an interface can't express: a union, a mapped or conditional type, or a shape stored as JSON or passed as a `Record` (those need the implicit index signature).
- **A zod schema is its type's source.** `export const orderView = z.object(…)` and, beside it, `export type OrderView = z.infer<typeof orderView>`. The schema is camelCase and the type PascalCase, with the same name. Never hand-write an interface that duplicates a schema.
- **Boundaries return contract types.** HTTP handlers, RPC handlers and contract helpers are typed by the contract (`Promise<OrderView>`), never by a Prisma model.
- **Data from outside the process is parsed, never asserted.** HTTP bodies, RPC and job payloads, model answers, provider responses and JSON columns all go through zod. `as` checks nothing at runtime. Use it only for facts the compiler can't see, and for `as const`.
- **Lenient parses fall back per field.** Put `.catch()` on each field of stored JSON, not on the whole object, so one malformed value can't drop its siblings.
- **No TypeScript `enum`.** Value lists are `as const`. Prisma's generated enums are the only exception.
- **Function properties, never method shorthand** *(lint)*: `send: (msg: Msg) => Promise<void>`. Method shorthand is checked bivariantly and escapes `strictFunctionTypes`.
- **Exported functions and public methods state their return type** *(lint)*, using a named type rather than an inline shape. A factory whose inferred type *is* the public type may stay inferred, with a disable comment saying so.
- **`unknown`, never `any`** *(lint)*. Narrow an `unknown` with zod.
- **Indexing returns `T | undefined`** (`noUncheckedIndexedAccess`). Handle the `undefined`. Use `!` only where the index is provably in range.

## 3. Style

- **Type imports** *(lint)*: `import type { … }` when every name is a type, `import { x, type Y }` when they're mixed.
- **Never type-import a class that Nest injects by class.** Nest reads the constructor parameter's type through `emitDecoratorMetadata`. A type-only import erases it, and DI fails at boot. A type injected by token (`@Inject(TOKEN)`) may be imported type-only.
- **Naming** *(lint, outside specs)*: camelCase for values, functions and properties; PascalCase for types, interfaces and classes; no `I` prefix. Nest decorator factories (`Roles`, `Public`) are PascalCase functions.
- **`??` for "absent".** Use `||` only where an empty string or 0 must fall back too, and that fallback is the point of the line.
- **Prettier** with the repo's `.prettierrc`. Don't hand-format.

## 4. DRY: one source of truth

*Don't Repeat Yourself*: every piece of knowledge has one unambiguous, authoritative representation in the system. "Knowledge" means a value, a schema, a mapping, a rule, a guard or a piece of reasoning, not a run of characters. When two places hold the same knowledge, they can disagree, and eventually they will. The copy that nobody remembered to update is the one that ships the bug.

**What gets exactly one home**

| Knowledge | Its home | Everything else… |
|---|---|---|
| A number (limit, price, timeout) | `libs/constants` | imports it, or derives from it (`keep: limit * 2`) |
| A data shape | a zod schema in `libs/contracts` | uses `z.infer`; DTOs are built from it (nestjs-zod) |
| An RPC's names | the `MessageDef` pattern | decorator, client and `.proto` all derive from `grpcRoute()` |
| A vendor's response shape | its adapter, mapped once | sees only your mapped type, never the vendor's field names |
| A guard (tenancy, roles, envelope) | the thing it guards | is covered by it; it never gets a second copy in a service |
| An env var | the zod env schema | reads `ConfigService<Env, true>` |
| A queue's connection and defaults | the one `QueueModule` Bull root | registers queues only |
| Build steps for every app | one Dockerfile with `ARG APP` | passes `--build-arg APP=<app>` |
| Reasoning behind a decision | `DECISIONS.md` or the spec | points there in one line |

**Prefer generation to copying.** If a second representation must exist (a `.proto`, an OpenAPI document, a frontend client), generate it from the source and fail the boot or CI when it's stale. A committed generated file plus a staleness check is DRY; a hand-maintained twin is not.

**Across apps, share through libs.** Logic two apps need goes in a lib both import. Copying it into the second app is the most expensive kind of duplication, because the two copies deploy separately and drift silently.

**Make divergence loud when you can't remove it.** When two copies genuinely have to exist (for example a value an external system also holds), add a test or boot check that fails when they disagree.

**DRY is not "merge anything that looks alike".**
- Two blocks with the same text that change for *different reasons* are not duplicates. Merging them couples them, and the shared helper soon fills with flags and special cases. That's the wrong abstraction, and it costs more than the duplication did.
- Extract when the shared reason is clear. That's usually by the third real copy (the rule of three), not at the first resemblance.
- Test code may repeat setup for readability. A spec that reads top to bottom beats one hidden behind fixtures.

## 5. Build less

Each item is a question to answer *before* writing the code. If you can't answer it, the answer is no.

**Nothing without a caller**
- An interface is exactly as wide as its callers. A method with no caller is a guess about a second implementation that doesn't exist.
- No layer nothing consumes. Before adding a mapper, wrapper or normaliser, name the line that reads its output.
- A feature whose trigger has no caller doesn't ship. Config, routes and a table that nothing can fire read as done, so nobody builds the missing part.
- Before adding a file, name the thing already here that nearly does the job.

**Vendors behind interfaces**
- Every vendor (payments, LLM, storage, search, email) sits behind a provider interface, and swapping one is a module registration change.
- Its SDK is imported only in its adapter. Add a `no-restricted-imports` entry in ESLint, with a message that says which lib to use instead, and a file-scoped override that allows it in the adapter.

**Deliberate shortcuts are labelled**
- A simplification with a known ceiling (a missing lock, an O(n²) scan, an unbounded batch, an in-memory rate limit) carries a `// LIMIT:` comment naming the ceiling *and* the trigger that should lift it, for example `// LIMIT: in-memory, so wrong past one replica; move to Redis storage before scaling out.` An unlabelled shortcut looks exactly like a bug.

**Data and deploys**
- Migrations are expand-then-contract. Each service migrates its own schema (`layout.md` §8), but its replicas roll one at a time, so the code must tolerate both shapes mid-deploy. The same goes for the RPC and event contracts between services.
- When you change a Prisma model, update the spec doc that governs it in the same commit.
- Versioned, never mutated: an artifact other things reference (a published config, a generated report) gets a new version, and the references point to the version they were built from.

**Refactors**
- A refactor is verified by the tests not changing. If a cleanup needs assertions edited to stay green, it changed behaviour. Stop and say so.

## 6. Comments

- **Eight lines is the ceiling for one comment block**, delimiters included. Anything longer is a decision: put it in `DECISIONS.md` or the spec, and leave one line in the code pointing there.
- **Comment the why, never the what.** The constraint that isn't obvious, the alternative you rejected, the failure you're preventing, the thing that looks wrong but isn't.
- **A comment defending a simplification is a smell.** If it takes a paragraph to justify, either the code is wrong or the reasoning belongs in `DECISIONS.md`.
- Cite the spec section where a rule comes from (`(03 § Lifecycle)`), so a reader can find the full reasoning.
