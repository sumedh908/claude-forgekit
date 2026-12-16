# Repo facts for factory agents

**What this is:** an AI dev kit: Claude Code skills, agents, commands, rules
(Markdown) and Node hooks. No build step, no `package.json`.

**Layout:** `skills/<name>/SKILL.md`, `agents/`, `commands/`, `rules/claude/`,
`hooks/*.mjs` with helpers in `hooks/lib/`. The top-level `agents/` and `skills/`
are the product. `.claude/` and `factory/` are the factory itself: do not edit them.

**Language:** JavaScript, ES modules (`.mjs`), Node 18 or later.

**Test command** (run from the checkout root):

    node --test hooks/*.test.mjs hooks/lib/*.test.mjs

**Known failures:** tests that need `better-sqlite3` fail with
`code-index not found` when the optional search dependencies are not installed.
Compare with the same command on `main`: a change must add no new failures.
New tests sit next to the code as `<name>.test.mjs` and use `node:test` and
`node:assert/strict`.

**Conventions** (read the ones that apply to your change):

- `rules/claude/javascript.md`, `clean-code.md`, `security.md`, `testing.md`,
  `documentation.md`
- `hooks/lib/CLAUDE.md` for the search library
- Hooks exit `0` to pass and `2` to block, never `1`
- Skills and agents use only documented frontmatter keys; agents pin full model IDs
