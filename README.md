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
| [`docs/`](docs/)                           | The [backlog](docs/enhanced-kit-backlog.md) for the next version of the kit        |
| `factory/`, `.claude/`                     | Tooling used to build this repository                                              |

## Features

- **Spec-driven delivery:** brainstorm requirements, plan the work, generate code and review it.
- **Code quality:** multi-agent code review, database review, clean-code audit, codebase health and dependency audits.
- **Guardrails:** secret and unsafe-pattern scanning, branch protection, lint and typecheck on save.
- **Code search:** optional local semantic search over an indexed copy of your code.
- **Token discipline:** diff-first reviews, isolated subagents and usage tracking.

## Getting started

### Requirements

- Claude Code
- Node.js 18 or later
- Git, and the GitHub CLI (`gh`) for pull request workflows

### Installation

There is no installer yet. Copy what you need into the `.claude/` folder of your project:

| From                 | To                  |
| -------------------- | ------------------- |
| `base/skills/`       | `.claude/skills/`   |
| `base/agents/`       | `.claude/agents/`   |
| `base/commands/`     | `.claude/commands/` |
| `base/rules/claude/` | `.claude/rules/`    |
| `base/hooks/`        | `.claude/hooks/`    |

Some skills depend on agents and on the files in `skills/shared/`, so copy those together.

Hooks run only after you register them in `.claude/settings.json`. For example:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${CLAUDE_PROJECT_DIR}/.claude/hooks/security-scan.mjs\""
          }
        ]
      }
    ]
  }
}
```

| Hook                        | Event                     | Purpose                                             |
| --------------------------- | ------------------------- | --------------------------------------------------- |
| `security-scan.mjs`         | PreToolUse (Write, Edit)  | Block secrets and unsafe code patterns              |
| `branch-protection.sh`      | PreToolUse (Bash)         | Block destructive Git commands; needs a POSIX shell |
| `lint-on-save.mjs`          | PostToolUse (Write, Edit) | Lint and format                                     |
| `typecheck.mjs`             | PostToolUse (Write, Edit) | Typecheck                                           |
| `token-usage-tracker.mjs`   | PostToolUse (Agent)       | Log estimated token use                             |
| `validate-memory-write.mjs` | PreToolUse (agent level)  | Limit where reviewer agents can write               |

The three search hooks are not ready to use from this repository: the indexer and setup scripts they need are not included yet.

## Development

Run the tests from `base/`:

```bash
node --test hooks/*.test.mjs hooks/lib/*.test.mjs
```

Tests that need the optional search dependencies fail when those are not installed. Make sure your change adds no new failures.

Coding conventions are in [`CLAUDE.md`](CLAUDE.md).

## Roadmap

Planned work is tracked in [`docs/enhanced-kit-backlog.md`](docs/enhanced-kit-backlog.md). The first milestone covers a project constitution, a single spec pipeline, requirement traceability, verification gates, a generated catalog and accurate token accounting.
