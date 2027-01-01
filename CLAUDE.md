# CLAUDE.md

An AI dev kit: Claude Code skills, subagents, slash commands, path-scoped rules (Markdown) and Node hooks. No build step.

## Layout

| Path           | Contents                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `base/`        | The product: `skills/`, `agents/`, `commands/`, `hooks/` (library in `hooks/lib/`), `rules/claude/` |
| `bin/`, `src/` | The `npx` installer. `manifest.json` lists every `base/` file and what it requires                  |
| `sandbox/`     | Test project with planted defects for real runs of the kit (`sandbox/README.md`)                    |
| `docs/`        | Backlog for the enhanced kit (`enhanced-kit-backlog.md`)                                            |
| `.claude/`     | Rules and skills for work on this repo itself                                                       |

The software factory that the kit ships is documented in `base/skills/factory/SKILL.md`.

`base/` starts from the existing `ai-devkit`. It has no installer (`scripts/`), `config/` or `templates/`, so backlog text that mentions them describes the source kit, not files here.

## Commands

Run installer and hook tests from the root with `npm test` (Node 22.12 or later). Hook tests alone, from `base/` (Node 18 or later):

```bash
node --test hooks/*.test.mjs hooks/lib/*.test.mjs
```

Tests that need the optional search dependencies (`better-sqlite3` and others) fail with `code-index not found` when those are not installed. A change must add no new failures, so compare results before and after.

## Conventions

**Code**

- JavaScript ES modules (`.mjs`) only, no CommonJS.
- Tests sit next to the code as `<name>.test.mjs` and use `node:test` and `node:assert/strict`.
- Read `base/hooks/lib/CLAUDE.md` before changing the search library.

**Hooks**

- Exit `0` to pass and `2` to block, never `1`.
- PreToolUse decisions go through `hookSpecificOutput.permissionDecision`.
- Hook timeouts are in seconds.
- `hooks/lib/` modules throw on error; they never read stdin or call `process.exit()`. The hook entry point handles both.

**Skills, agents, rules**

- Skills are named `<namespace>:<name>`. Commands have no prefix.
- Use only documented frontmatter keys. Claude rules use `paths:` only.
- Agents pin full model IDs, never aliases.
- Orchestrator skills pass minimal payloads to forked agents, and agents load their own context.
- Ask before any outward action: posting PR comments, creating issues, pushing.

**Docs**

- Keep each fact in one place. Do not hand-write component counts in new files.
- Before editing code or Markdown, read the matching rule in `base/rules/claude/` (`javascript.md`, `testing.md`, `security.md`, `clean-code.md`, `documentation.md`).

## Worktrees for big changes

Make a big change in its own worktree, not in the main checkout. A change is big if it adds or removes a component (skill, agent, command, hook), spans several areas of the repo or needs more than one commit. From the repo root:

```bash
git worktree add .worktrees/<name> -b <type>/<name> main
```

- Run every command and edit inside `.worktrees/<name>`.
- Remove it only after the branch is merged, with `git worktree remove .worktrees/<name>`. Perform clean-up when done.

## With every change

Before finishing any change, follow `CONTRIBUTING.md` § With every change (version, changelog, manifest, docs, tests).

## CLAUDE.md maintenance

Do not edit any `CLAUDE.md` in this repo unless the change introduces a new module/feature. For anything else (clarifications, cross-links, restructuring), add a single-line reference to where the real documentation lives — never duplicate content across files.

## Commit messages

- Conventional Commits: `<type>(<scope>): <imperative lowercase summary>`, subject ≤ 100 chars, no trailing period. Types, scopes, examples: `CONTRIBUTING.md`.
- Ticket ID (if available) goes last in parentheses, never as a prefix.
- Never write "Fixed/Updated/Implemented ..." or bare sentences. One logical change per commit.
