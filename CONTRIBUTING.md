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

- [ ] The skill validates: `skills-ref validate skills/nestjs-battle-tested` (the [Agent Skills reference validator](https://github.com/agentskills/agentskills/tree/main/skills-ref)). The folder name must equal `name` in `SKILL.md`.
- [ ] The Claude Code marketplace still validates, if you touched `.claude-plugin/`: `claude plugin validate .`
- [ ] If you moved files, check after merging that the `skills` CLI still finds the skill: `npx skills add mehulsingh721/nestjs-battle-tested --list`.
- [ ] The wording stays agent-neutral. Name a specific agent only where something really is specific to it, and add new agents' folders to `INSTALL.md` §4 from that agent's docs.
- [ ] Code snippets match the current docs of the library they use, and say so where an API differs between versions.
- [ ] Nothing names a private project, person or company.
- [ ] If behavior changed, add or update a case in `skills/nestjs-battle-tested/evals/` (one folder per case, with `prompt.md`, `case.yaml` and `graders/`). Prefer a deterministic grader (`regex`, `file_exists`, `tool_used`) whenever the check is mechanical, and keep `llm` graders for judgment. Answer-style cases get read-only tools and a low `max_turns`. Grader formats: [Claude Code plugin evals](https://code.claude.com/docs/en/plugin-evals).
- [ ] Add an entry to `CHANGELOG.md`. For a release, bump the version in **both** `skills/nestjs-battle-tested/SKILL.md` (`metadata.version`) and `.claude-plugin/plugin.json` (`version`), then attach a fresh `nestjs-battle-tested.skill` to the GitHub release.
