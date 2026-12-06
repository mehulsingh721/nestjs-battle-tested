# Installing nestjs-battle-tested

`nestjs-battle-tested` is an [Agent Skill](https://agentskills.io): a folder with a `SKILL.md`, in the open format that many coding agents load. It works in any agent that supports Agent Skills. This page covers every way to install it, and the folder each agent reads.

## Contents
1. One command, any agent (`npx skills`)
2. By hand, any agent (copy the folder)
3. Native installers (Claude Code marketplace, Claude apps)
4. Where each agent looks for skills
5. Updating and removing
6. Checking it installed

## 1. One command, any agent

The open-source [`skills` CLI](https://github.com/vercel-labs/skills) installs from this GitHub repo into whichever agents you use. Nothing is published to npm: `npx` runs the CLI, and the CLI fetches the skill from GitHub.

```bash
npx skills add mehulsingh721/nestjs-battle-tested
```

It finds the agents on your machine and asks where to install. To answer up front:

| You want | Add |
|---|---|
| Every project on this machine, not just this one | `-g` |
| Specific agents only | `-a <id>`, repeatable (ids in §4), e.g. `-a opencode -a cursor` |
| No prompts (CI, scripts) | `-y` |
| To see what's in the repo without installing | `--list` |
| Copies instead of symlinks (if your system can't symlink) | `--copy` |

By default it installs into the current project. In a project it records the install in `skills-lock.json`, which you commit so teammates get the same version.

## 2. By hand, any agent

No tooling needed: the skill is the `skills/nestjs-battle-tested/` folder in this repo.

```bash
git clone https://github.com/mehulsingh721/nestjs-battle-tested
mkdir -p <skills-folder>
cp -R nestjs-battle-tested/skills/nestjs-battle-tested <skills-folder>/
```

Replace `<skills-folder>` with your agent's project or global folder from §4. For example:
- **one project, for the many agents that read the shared folder:** `.agents/skills`
- **all projects, for one agent:** its global folder, such as `~/.config/opencode/skills` or `~/.claude/skills`

The copied folder must keep the name `nestjs-battle-tested`. The Agent Skills format requires the folder name to equal the skill's `name`.

## 3. Native installers

Some agents also have their own installer. These are alternatives to §1–2, not requirements.

**Claude apps (claude.ai, desktop):** download `nestjs-battle-tested.skill` from the [latest release](https://github.com/mehulsingh721/nestjs-battle-tested/releases/latest) and upload it under *Settings → Capabilities → Skills*.

**Claude Code plugin marketplace:** this repo is also a plugin marketplace.

```bash
# Claude Code 2.1.275 or later, one step:
/plugin install nestjs-battle-tested --marketplace mehulsingh721/nestjs-battle-tested

# Any version, two steps (in a session, or with `claude plugin …` in a shell):
/plugin marketplace add mehulsingh721/nestjs-battle-tested
/plugin install nestjs-battle-tested@mehulsingh721-skills
```

If your agent has its own way to install a skill from a Git repo, point it at `https://github.com/mehulsingh721/nestjs-battle-tested` and the `skills/nestjs-battle-tested` folder.

## 4. Where each agent looks for skills

These are the folders the `skills` CLI installs into for each agent ([source](https://github.com/vercel-labs/skills/blob/main/docs/agents.md)), sorted alphabetically. The `-a` id is what you pass to `npx skills add`. Many agents share `.agents/skills/` at the project level, so one copy there serves them all.

| Agent | `-a` id | Project folder | Global folder |
|---|---|---|---|
| AdaL | `adal` | `.adal/skills/` | `~/.adal/skills/` |
| AiderDesk | `aider-desk` | `.aider-desk/skills/` | `~/.aider-desk/skills/` |
| Amp | `amp` | `.agents/skills/` | `~/.config/agents/skills/` |
| Antigravity | `antigravity` | `.agents/skills/` | `~/.gemini/config/skills/` |
| Antigravity CLI | `antigravity-cli` | `.agents/skills/` | `~/.gemini/config/skills/` |
| AstrBot | `astrbot` | `data/skills/` | `~/.astrbot/data/skills/` |
| Augment | `augment` | `.augment/skills/` | `~/.augment/skills/` |
| Autohand Code CLI | `autohand-code` | `.autohand/skills/` | `~/.autohand/skills/` |
| Claude Code | `claude-code` | `.claude/skills/` | `~/.claude/skills/` |
| Cline | `cline` | `.agents/skills/` | `~/.agents/skills/` |
| Code Studio | `codestudio` | `.codestudio/skills/` | `~/.codestudio/skills/` |
| CodeArts Agent | `codearts-agent` | `.codeartsdoer/skills/` | `~/.codeartsdoer/skills/` |
| CodeBuddy | `codebuddy` | `.codebuddy/skills/` | `~/.codebuddy/skills/` |
| Codemaker | `codemaker` | `.codemaker/skills/` | `~/.codemaker/skills/` |
| Codex | `codex` | `.agents/skills/` | `~/.agents/skills/` |
| Command Code | `command-code` | `.commandcode/skills/` | `~/.commandcode/skills/` |
| Continue | `continue` | `.continue/skills/` | `~/.continue/skills/` |
| Cortex Code | `cortex` | `.cortex/skills/` | `~/.snowflake/cortex/skills/` |
| Crush | `crush` | `.crush/skills/` | `~/.config/crush/skills/` |
| Cursor | `cursor` | `.agents/skills/` | `~/.cursor/skills/` |
| Deep Agents | `deepagents` | `.agents/skills/` | `~/.deepagents/agent/skills/` |
| Devin for Terminal | `devin` | `.devin/skills/` | `~/.config/devin/skills/` |
| Dexto | `dexto` | `.agents/skills/` | `~/.agents/skills/` |
| Droid | `droid` | `.agents/skills/` | `~/.factory/skills/` |
| Eve | `eve` | `agent/skills/` | project only |
| Firebender | `firebender` | `.agents/skills/` | `~/.firebender/skills/` |
| ForgeCode | `forgecode` | `.forge/skills/` | `~/.forge/skills/` |
| fx | `fx` | `.agents/skills/` | `~/.agents/skills/` |
| Gemini CLI | `gemini-cli` | `.agents/skills/` | `~/.gemini/skills/` |
| GitHub Copilot | `github-copilot` | `.agents/skills/` | `~/.copilot/skills/` |
| Goose | `goose` | `.goose/skills/` | `~/.config/goose/skills/` |
| Grok Build | `grok` | `.grok/skills/` | `~/.grok/skills/` |
| Hermes Agent | `hermes-agent` | `.hermes/skills/` | `~/.hermes/skills/` |
| IBM Bob | `bob` | `.bob/skills/` | `~/.bob/skills/` |
| iFlow CLI | `iflow-cli` | `.iflow/skills/` | `~/.iflow/skills/` |
| inference.sh | `inference-sh` | `.inferencesh/skills/` | `~/.inferencesh/skills/` |
| Jazz | `jazz` | `.jazz/skills/` | `~/.jazz/skills/` |
| Junie | `junie` | `.junie/skills/` | `~/.junie/skills/` |
| Kilo Code | `kilo` | `.agents/skills/` | `~/.kilo/skills/` |
| Kimchi | `kimchi` | `.kimchi/skills/` | `~/.config/kimchi/harness/skills/` |
| Kimi Code CLI | `kimi-code-cli` | `.agents/skills/` | `~/.agents/skills/` |
| Kiro CLI | `kiro-cli` | `.kiro/skills/` | `~/.kiro/skills/` |
| Kode | `kode` | `.kode/skills/` | `~/.kode/skills/` |
| Lingma | `lingma` | `.lingma/skills/` | `~/.lingma/skills/` |
| Loaf | `loaf` | `.agents/skills/` | `~/.agents/skills/` |
| MCPJam | `mcpjam` | `.mcpjam/skills/` | `~/.mcpjam/skills/` |
| MiniMax Code | `minimax-code` | `.minimax/skills/` | `~/.minimax/skills/` |
| Mistral Vibe | `mistral-vibe` | `.vibe/skills/` | `~/.vibe/skills/` |
| Moxby | `moxby` | `.moxby/skills/` | `~/.moxby/skills/` |
| Mux | `mux` | `.mux/skills/` | `~/.mux/skills/` |
| Neovate | `neovate` | `.neovate/skills/` | `~/.neovate/skills/` |
| Ona | `ona` | `.ona/skills/` | `~/.ona/skills/` |
| OpenClaw | `openclaw` | `skills/` | `~/.openclaw/skills/` |
| OpenCode | `opencode` | `.agents/skills/` | `~/.config/opencode/skills/` |
| OpenHands | `openhands` | `.openhands/skills/` | `~/.openhands/skills/` |
| Pi | `pi` | `.agents/skills/` | `~/.agents/skills/` |
| Pochi | `pochi` | `.pochi/skills/` | `~/.pochi/skills/` |
| Posit Assistant | `posit-assistant` | `.posit/assistant/skills/` | `~/.posit/assistant/skills/` |
| PromptScript | `promptscript` | `.agents/skills/` | project only |
| Qoder | `qoder` | `.qoder/skills/` | `~/.qoder/skills/` |
| Qoder CN | `qoder-cn` | `.qoder/skills/` | `~/.qoder-cn/skills/` |
| Qwen Code | `qwen-code` | `.qwen/skills/` | `~/.qwen/skills/` |
| Reasonix | `reasonix` | `.reasonix/skills/` | `~/.reasonix/skills/` |
| Replit | `replit` | `.agents/skills/` | `~/.config/agents/skills/` |
| Roo Code | `roo` | `.roo/skills/` | `~/.roo/skills/` |
| Rovo Dev | `rovodev` | `.rovodev/skills/` | `~/.rovodev/skills/` |
| Sarvam Code | `sarvam-code` | `.agents/skills/` | `~/.agents/skills/` |
| Tabnine CLI | `tabnine-cli` | `.tabnine/agent/skills/` | `~/.tabnine/agent/skills/` |
| Terramind | `terramind` | `.terramind/skills/` | `~/.terramind/skills/` |
| Tinycloud | `tinycloud` | `.tinycloud/skills/` | `~/.tinycloud/skills/` |
| Trae | `trae` | `.trae/skills/` | `~/.trae/skills/` |
| Trae CN | `trae-cn` | `.trae/skills/` | `~/.trae-cn/skills/` |
| Universal (any agent reading `.agents/skills`) | `universal` | `.agents/skills/` | `~/.config/agents/skills/` |
| Warp | `warp` | `.agents/skills/` | `~/.agents/skills/` |
| Windsurf | `windsurf` | `.windsurf/skills/` | `~/.codeium/windsurf/skills/` |
| ZCode | `zcode` | `.zcode/skills/` | `~/.zcode/skills/` |
| Zed | `zed` | `.agents/skills/` | `~/.agents/skills/` |
| Zencoder | `zencoder` | `.zencoder/skills/` | `~/.zencoder/skills/` |
| Zenflow | `zenflow` | `.zencoder/skills/` | `~/.zencoder/skills/` |

Some agents read more than one folder. For example, Gemini CLI also reads `.gemini/skills/` and `~/.gemini/skills/`; OpenCode also reads `.opencode/skills/` and `.claude/skills/`; Codex scans `.agents/skills/` in every directory up to the repository root. If your agent isn't listed, or its docs disagree with this table, its own docs win: copy the folder wherever it loads skills from.

## 5. Updating and removing

| Installed with | Update | Remove |
|---|---|---|
| `npx skills` | `npx skills update nestjs-battle-tested` (add `-g` for a global install) | `npx skills remove nestjs-battle-tested` (add `-g` for global) |
| By hand | `git -C nestjs-battle-tested pull`, then copy the folder again | delete the copied `nestjs-battle-tested` folder |
| Claude Code marketplace | open `/plugin` and update it from the panel | open `/plugin` and uninstall it from the panel |
| Claude apps | upload the new release's `.skill` | remove it under *Settings → Capabilities → Skills* |

[CHANGELOG.md](CHANGELOG.md) lists what changed in each version.

## 6. Checking it installed

- Ask your agent: *"Which skills do you have? Is nestjs-battle-tested one of them?"*
- Or ask for NestJS work, such as *"add an orders service with a create endpoint"*, and check that it follows the skill: a Nest CLI layout, a typed contract, and a single Dockerfile.
- Optional: validate the folder with the [Agent Skills reference validator](https://github.com/agentskills/agentskills/tree/main/skills-ref): `skills-ref validate skills/nestjs-battle-tested`.
