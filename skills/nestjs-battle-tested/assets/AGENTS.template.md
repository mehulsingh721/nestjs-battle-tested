# AGENTS.md

<!-- Save as AGENTS.md at the repo root. If your coding agent reads a different file
     (CLAUDE.md, GEMINI.md, .cursor/rules, …), point that file at this one: an import line
     such as `@AGENTS.md`, or a symlink. Keep one copy of the rules, not one per tool. -->

Root directives for <Project>. Read this first, every session.

<One paragraph: what the product does and for whom.>

**Engineering rules come from the `nestjs-battle-tested` skill**: the layout, transports, contracts, constants, TypeScript, Docker and build-less rules. Load it before writing code. This file holds only what is specific to <Project>, and wins where the two disagree.

---

## Prime directive

<The one thing this product must never do, and why. Delete this section if there is none.>

---

## Never build

Hard list. If a request implies any of these, stop and raise it rather than implementing it.

**Product / compliance**
- <...>

**Architecture**
- Middleware-only auth. Session enforcement is a guard with a real DB check.
- Anything that spends money at a provider over RPC. If it costs, it's a BullMQ job.
- Cost recording, auth, tenancy or entitlements behind a network call. They are shared libs.
- <Multi-tenant:> A default tenant, a fallback tenant, or any unscoped query.
- <...>

---

## Architecture at a glance

NestJS <major> monorepo, Node <LTS>, TypeScript strict, pnpm, Prisma, BullMQ, zod.

**Apps:** `api` (HTTP, auth, webhooks) · `<worker>` (<what it owns>, behind `api` over gRPC) · …

**Libs:** `constants` · `contracts` · `db` · `queue` · `observability` · <…>

**Pipeline:** <the main flow, with human gates marked>.

---

## Invariants

- <Tenant isolation on every transport: HTTP, RPC and jobs; a job payload without `organizationId` fails at enqueue.>
- <Degrade, never block: a dead provider reduces coverage; it never stops the core flow.>
- <...>

---

## Where the specs are

`docs/00-index.md` is the map. Read the relevant spec **before** implementing.

`00a` setup · `00b` auth & tenancy · `01` <...> · …

---

## How to work here

- **Spec-first.** If the implementation shows a spec is wrong, propose the change; don't silently diverge.
- **Decision protocol.** Decide, record in `DECISIONS.md` and continue on anything cheap to reverse. Stop and ask about the never-build list, irreversible or costly actions, vendor signups, and ambiguity worth more than a stage of rework.
- **Current priority:** <the thin slice being built now>.
