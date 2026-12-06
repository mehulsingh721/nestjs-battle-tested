# Contributing

Issues and pull requests are welcome. The most useful are:
- **a rule you think is wrong,** with the failure it caused in a real project
- **a missing rule** that a real review caught
- **a library API that has moved on** (NestJS, BullMQ, Prisma, zod, cache-manager, `@nestjs/outbox`, `@nestjs/idempotency`)

## How a rule is written

Every rule follows the same shape, because agents follow reasons better than commands:

1. **The rule,** in one sentence.
2. **Why:** the failure it prevents.
3. **The exceptions:** when it doesn't apply, and that an exception is recorded in the project's `DECISIONS.md`.

A rule without a reason doesn't belong here. Keep each reference file focused, and keep `SKILL.md` a summary that points to the references (it must stay under 500 lines).

## Before opening a PR

- [ ] The skill folder still validates: `skills-ref validate nestjs-battle-tested` (the [Agent Skills reference validator](https://github.com/agentskills/agentskills/tree/main/skills-ref)). The folder name must equal `name` in `SKILL.md`.
- [ ] Code snippets match the current docs of the library they use, and say so where an API differs between versions.
- [ ] Nothing names a private project, person or company.
- [ ] If behavior changed, add or update a case in `nestjs-battle-tested/evals/` (one folder per case, with `prompt.md`, `case.yaml` and `graders/`). With Claude Code you can run them from the skill folder: `claude plugin eval . --allow-tools Write,Edit,Bash --scaffold`. These are real, billed model runs.
- [ ] Add an entry to `CHANGELOG.md`, and bump `metadata.version` in `SKILL.md` for a release.
