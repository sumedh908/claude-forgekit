# claude-forgekit

A toolkit of skills, agents, commands, rules and hooks for [Claude Code](https://claude.com/claude-code). It turns engineering standards into workflows that the assistant follows, with guardrails that are enforced automatically.

It is plain Markdown and Node.js, with no build step.

## What's inside

| Path                                       | Contents                                                                           |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| [`base/skills/`](base/skills/)             | Workflows for planning, code generation, review, testing, auditing and maintenance |
| [`base/agents/`](base/agents/)             | Subagents that do the heavy work in isolated context                               |
| [`base/commands/`](base/commands/)         | Single-prompt slash commands, such as pull requests and RCA reports                |
| [`base/hooks/`](base/hooks/)               | Guardrails and automation                                                          |
| [`base/rules/claude/`](base/rules/claude/) | Path-scoped conventions for languages, frameworks and cross-cutting concerns       |
| `manifest.json`, `bin/`, `src/`            | The installer and its component catalog                                            |
| [`docs/`](docs/)                           | The [backlog](docs/enhanced-kit-backlog.md) for the next version of the kit        |
| `factory/`, `.claude/`                     | Tooling used to build this repository                                              |

## Features

- **Spec-driven delivery:** brainstorm requirements, plan the work, generate code and review it.
- **Code quality:** multi-agent code review, database review, clean-code audit, codebase health and dependency audits.
- **Guardrails:** secret and unsafe-pattern warnings, branch protection, lint and typecheck on save.
- **Code search:** optional local semantic search over an indexed copy of your code.
- **Token discipline:** diff-first reviews, isolated subagents and usage tracking.

## Getting started

### Requirements

- Claude Code
- Node.js 22.12 or later for the installer (the installed hooks need 18 or later)
- Git, and the GitHub CLI (`gh`) for pull request workflows

### Installation

The package is not published to npm yet. Until it is, run the installer from a clone of this repository:

```bash
npm ci --ignore-scripts
node bin/forgekit.mjs --dir /path/to/your/project
```

Once published, run this inside your project:

```bash
npx claude-forgekit@latest
```

Choose **Everything (recommended)** or **Custom install**. Anything a component needs is added for you.

| Command or option | Effect                                                    |
| ----------------- | --------------------------------------------------------- |
| `--all`           | Install everything without asking what to install         |
| `--select a,b`    | Install only these components and what they need          |
| `--dry-run`       | Show what would change                                    |
| `--yes`           | Skip the confirmation (required without a terminal)       |
| `--force`         | Overwrite differing files, after backing them up          |
| `--dir <path>`    | Target another folder                                     |
| `list`            | List the components                                       |
| `uninstall`       | Remove what was installed, keeping files you have edited  |

The installer writes only inside the project's `.claude/` folder. It does not overwrite files you already have,
registers hooks in `.claude/settings.json` without touching your other settings, and records what it did in
`.claude/forgekit-lock.json`. Backups go to `.claude/forgekit-backup/`.

### Hooks

Claude Code runs hooks on your machine. `lint-on-save` and `typecheck` run your project's own tools.

| Hook                        | Event                     | Purpose                                             |
| --------------------------- | ------------------------- | --------------------------------------------------- |
| `security-scan.mjs`         | PreToolUse (Write, Edit)  | Warn about secrets and unsafe code patterns         |
| `branch-protection.sh`      | PreToolUse (Bash)         | Block destructive Git commands; needs a POSIX shell |
| `lint-on-save.mjs`          | PostToolUse (Write, Edit) | Lint and format                                     |
| `typecheck.mjs`             | PostToolUse (Write, Edit) | Typecheck                                           |
| `token-usage-tracker.mjs`   | PostToolUse (Agent)       | Log estimated token use                             |
| `validate-memory-write.mjs` | PreToolUse (agent level)  | Limit where reviewer agents can write               |

The search hooks are not included yet, because the indexer and setup scripts they need are not in this repository.

## Development

Run the tests from the repository root:

```bash
npm ci --ignore-scripts
npm test
```

A new file under `base/` must be added to [`manifest.json`](manifest.json), which lists what each component needs.

Coding conventions are in [`CLAUDE.md`](CLAUDE.md).

## Roadmap

Planned work is tracked in [`docs/enhanced-kit-backlog.md`](docs/enhanced-kit-backlog.md). The first milestone covers a project constitution, a single spec pipeline, requirement traceability, verification gates, a generated catalog and accurate token accounting.
