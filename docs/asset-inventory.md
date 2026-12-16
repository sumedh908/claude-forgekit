# Asset inventory of `base/`

Read-only inventory of every skill, skill support file, agent, command and Claude rule under `base/`, taken from `main` at `26b191c`. It rates each asset, flags personal or environment-specific lines, and proposes the old-to-new name map for Job 2 (the migration). No file under `base/` was changed.

- Data: [`asset-inventory.json`](asset-inventory.json), validated against [`asset-inventory.schema.json`](asset-inventory.schema.json) by [`asset-inventory.test.mjs`](asset-inventory.test.mjs) (`node --test docs/asset-inventory.test.mjs`).
- The prose inventory of the source kit (what each asset does) is section 3 of [`enhanced-kit-backlog.md`](enhanced-kit-backlog.md#3-inventory--what-is-in-the-repo-and-what-it-does). This report does not repeat it. That file is untracked on `main` at the time of writing, so the link works only once it is committed.
- This is a snapshot of `main` at `26b191c`. Any later edit under `base/` is expected to fail the size, line or flag checks in the test; update the JSON record for that file by hand (or regenerate), then the report tables.
- The JSON and the tables were produced by a one-off script that is not committed. When a rating, name or flag changes, edit the JSON and the matching report rows by hand; if they disagree, the JSON wins.

## Schema

The JSON has one top-level object: `schemaVersion`, `source` (root, commit, line endings), `excludedPaths` (hooks, not analysed), `missingPaths` and `assets`. Each record in `assets`:

| Field | Type | Meaning |
| --- | --- | --- |
| `type` | enum | `skill` (`base/skills/<name>/SKILL.md`), `skill-support` (any other file under `base/skills/`), `agent`, `command`, `rule` |
| `name` | string | Frontmatter `name`. When there is none (commands, rules, support files), the invocation name from the file or folder name; `nameSource` says which |
| `nameSource` | enum | `frontmatter` or `filename` (optional extra field) |
| `path` | string | Repo-relative path, starting `base/` |
| `description` | string or `null` | Frontmatter `description`, whitespace collapsed. `null` when the key is absent |
| `triggers` | string[] or `null` | Quoted phrases after `Triggers on:` in the description. For rules, the `paths:` globs. `null` when the file states none |
| `tools` | string[] or `null` | Frontmatter `tools` (agents) or `allowed-tools` (skills, commands). `null` when absent |
| `dependencies` | string[] | Other assets and hooks the file names: agents by name, skills as `forgekit:<name>`, commands as `/<name>`, support files by link (body only), hooks by path (whole file). Mentions include "next step" suggestions, not only hard calls |
| `sizeBytes` | integer | UTF-8 bytes with LF line endings (the git blob size; a Windows checkout with CRLF is larger on disk) |
| `sizeLines` | integer | Line count |
| `flags` | object[] | Environment-specific lines; see below |
| `danglingReferences` | string[] | Names the file points to that match no asset on disk (optional extra field) |
| `rating` | enum | `keep`, `generalize`, `merge`, `drop`; see below |
| `ratingReason` | string | One-sentence reason for the rating |
| `proposedName` | string | New name, `forgekit:<type>-<name>`; unique |
| `notes` | string[] | Reviewer notes found by reading the file (optional extra field) |

**Flag** fields: `category`, `line` (1-based), `excerpt` (trimmed line, at most 100 characters; secret values replaced by `[REDACTED]`) and an optional `note`. When the same pattern matches several lines in a file, only the first line is listed and the note says how many matched.

| Flag category | Meaning |
| --- | --- |
| `path` | Absolute machine paths, or fixed install paths under `.claude/` (hooks, agent memory, logs, session files) |
| `username` | Personal names, handles or email addresses |
| `org-or-project` | Names of the source kit, a company or team, or team-only policy |
| `secret` | Credential-like values (tokens, keys, passwords) |
| `stack-assumption` | Hard dependency on one tracker, host, CLI, MCP server or repository layout |
| `machine-command` | Shell lines that only run on some machines (POSIX-only dynamic context, PowerShell, `python` vs `python3`) |

| Rating | Meaning |
| --- | --- |
| `keep` | Usable in a generic kit as is. Flags may remain, but they are informational (for example the `.claude/` install layout used throughout) |
| `generalize` | Tied to one tracker, team, layout or external workflow; Job 2 must parameterize or rewrite it |
| `merge` | Overlaps another asset enough that one should absorb it |
| `drop` | No invoker and no generic use, or fully superseded |

## Summary

Assets not rated `keep`:

- `base/agents/eval-auditor.md`: **generalize**
- `base/agents/eval-planner.md`: **generalize**
- `base/agents/infra-cicd-reviewer.md`: **generalize**
- `base/commands/pull-request.md`: **generalize**
- `base/commands/token-usage.md`: **generalize**
- `base/rules/claude/infra-cicd.md`: **generalize**
- `base/skills/jira-story-to-tasks/SKILL.md`: **generalize**
- `base/skills/prd-to-tasks/SKILL.md`: **merge**

Ratings by type:

| Type | keep | generalize | merge | drop | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| skill | 22 | 1 | 1 | 0 | 24 |
| skill-support | 8 | 0 | 0 | 0 | 8 |
| agent | 18 | 3 | 0 | 0 | 21 |
| command | 4 | 2 | 0 | 0 | 6 |
| rule | 24 | 1 | 0 | 0 | 25 |
| **all** | 76 | 7 | 1 | 0 | 84 |

| Path | Type | Lines | Bytes | Flags | Dangling refs | Rating |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `base/agents/architect.md` | agent | 190 | 9876 | 2 | 0 | keep |
| `base/agents/clean-code-auditor.md` | agent | 264 | 13648 | 2 | 0 | keep |
| `base/agents/code-gen-agent.md` | agent | 172 | 7757 | 0 | 0 | keep |
| `base/agents/code-quality-reviewer.md` | agent | 137 | 9358 | 2 | 0 | keep |
| `base/agents/db-query-analyzer.md` | agent | 196 | 8835 | 2 | 0 | keep |
| `base/agents/db-query-reviewer.md` | agent | 182 | 11908 | 2 | 0 | keep |
| `base/agents/db-schema-reviewer.md` | agent | 207 | 12875 | 2 | 0 | keep |
| `base/agents/devops-agent.md` | agent | 175 | 8921 | 2 | 0 | keep |
| `base/agents/doc-writer-agent.md` | agent | 132 | 2722 | 0 | 1 | keep |
| `base/agents/documentation-accuracy-reviewer.md` | agent | 130 | 9963 | 0 | 0 | keep |
| `base/agents/eval-auditor.md` | agent | 206 | 6781 | 1 | 0 | **generalize** |
| `base/agents/eval-planner.md` | agent | 159 | 6918 | 1 | 0 | **generalize** |
| `base/agents/i18n-agent.md` | agent | 139 | 3271 | 0 | 0 | keep |
| `base/agents/infra-cicd-reviewer.md` | agent | 152 | 13023 | 4 | 0 | **generalize** |
| `base/agents/performance-reviewer.md` | agent | 135 | 10792 | 2 | 0 | keep |
| `base/agents/refactor-agent.md` | agent | 205 | 11127 | 1 | 0 | keep |
| `base/agents/scaffolder-agent.md` | agent | 265 | 9329 | 1 | 0 | keep |
| `base/agents/sec-patch-agent.md` | agent | 109 | 2493 | 0 | 0 | keep |
| `base/agents/security-code-reviewer.md` | agent | 137 | 12151 | 0 | 0 | keep |
| `base/agents/test-coverage-reviewer.md` | agent | 137 | 10260 | 0 | 0 | keep |
| `base/agents/wiki-agent.md` | agent | 202 | 7842 | 0 | 1 | keep |
| `base/commands/address-pr-comments.md` | command | 255 | 8500 | 1 | 2 | keep |
| `base/commands/generate-rca.md` | command | 218 | 8504 | 0 | 0 | keep |
| `base/commands/git-hygiene-sweep.md` | command | 221 | 9931 | 1 | 0 | keep |
| `base/commands/project-wiki.md` | command | 199 | 8518 | 1 | 0 | keep |
| `base/commands/pull-request.md` | command | 201 | 8735 | 3 | 2 | **generalize** |
| `base/commands/token-usage.md` | command | 49 | 1521 | 3 | 0 | **generalize** |
| `base/rules/claude/angular.md` | rule | 80 | 4704 | 0 | 0 | keep |
| `base/rules/claude/api-conventions.md` | rule | 126 | 7142 | 0 | 0 | keep |
| `base/rules/claude/clean-code.md` | rule | 68 | 3065 | 0 | 0 | keep |
| `base/rules/claude/csharp.md` | rule | 86 | 4866 | 0 | 0 | keep |
| `base/rules/claude/data-integrity.md` | rule | 45 | 3889 | 0 | 0 | keep |
| `base/rules/claude/documentation.md` | rule | 69 | 2916 | 0 | 0 | keep |
| `base/rules/claude/express.md` | rule | 93 | 5794 | 0 | 0 | keep |
| `base/rules/claude/go.md` | rule | 74 | 3892 | 0 | 0 | keep |
| `base/rules/claude/infra-cicd.md` | rule | 60 | 3699 | 1 | 0 | **generalize** |
| `base/rules/claude/java.md` | rule | 68 | 3570 | 0 | 0 | keep |
| `base/rules/claude/javascript.md` | rule | 65 | 2951 | 0 | 0 | keep |
| `base/rules/claude/nextjs.md` | rule | 87 | 5527 | 0 | 0 | keep |
| `base/rules/claude/node.md` | rule | 109 | 6181 | 0 | 0 | keep |
| `base/rules/claude/performance.md` | rule | 59 | 3040 | 0 | 0 | keep |
| `base/rules/claude/php.md` | rule | 80 | 3674 | 0 | 0 | keep |
| `base/rules/claude/prisma.md` | rule | 73 | 5785 | 0 | 0 | keep |
| `base/rules/claude/python.md` | rule | 81 | 4097 | 0 | 0 | keep |
| `base/rules/claude/react.md` | rule | 82 | 5647 | 0 | 0 | keep |
| `base/rules/claude/rust.md` | rule | 77 | 3898 | 0 | 0 | keep |
| `base/rules/claude/security.md` | rule | 88 | 5099 | 0 | 0 | keep |
| `base/rules/claude/svelte.md` | rule | 67 | 3528 | 0 | 0 | keep |
| `base/rules/claude/terraform.md` | rule | 100 | 4590 | 0 | 0 | keep |
| `base/rules/claude/testing.md` | rule | 64 | 3138 | 0 | 0 | keep |
| `base/rules/claude/typescript.md` | rule | 80 | 4182 | 0 | 0 | keep |
| `base/rules/claude/vue.md` | rule | 79 | 4206 | 0 | 0 | keep |
| `base/skills/analyze-codebase/SKILL.md` | skill | 402 | 16145 | 1 | 1 | keep |
| `base/skills/brainstorm/SKILL.md` | skill | 139 | 5409 | 0 | 2 | keep |
| `base/skills/claude-md-management/SKILL.md` | skill | 102 | 6232 | 0 | 0 | keep |
| `base/skills/clean-code-audit/SKILL.md` | skill | 150 | 7277 | 1 | 2 | keep |
| `base/skills/code-gen/SKILL.md` | skill | 249 | 10429 | 0 | 2 | keep |
| `base/skills/code-gen/wave-batching.md` | skill-support | 141 | 6878 | 0 | 0 | keep |
| `base/skills/code-review-full/SKILL.md` | skill | 247 | 13882 | 1 | 0 | keep |
| `base/skills/code-review-lite/SKILL.md` | skill | 177 | 10236 | 0 | 0 | keep |
| `base/skills/codebase-onboarding/SKILL.md` | skill | 88 | 3338 | 1 | 0 | keep |
| `base/skills/db-review/SKILL.md` | skill | 192 | 7598 | 0 | 1 | keep |
| `base/skills/debug-mode/SKILL.md` | skill | 238 | 7959 | 3 | 0 | keep |
| `base/skills/dependency-audit/SKILL.md` | skill | 196 | 4123 | 0 | 0 | keep |
| `base/skills/devops-setup/SKILL.md` | skill | 156 | 6549 | 0 | 0 | keep |
| `base/skills/explain-code/SKILL.md` | skill | 88 | 3415 | 1 | 1 | keep |
| `base/skills/fix-issue/SKILL.md` | skill | 209 | 6954 | 2 | 0 | keep |
| `base/skills/generate-api-docs/SKILL.md` | skill | 103 | 3338 | 0 | 1 | keep |
| `base/skills/i18n-sync/SKILL.md` | skill | 114 | 3651 | 0 | 1 | keep |
| `base/skills/improve-your-skills/GLOSSARY.md` | skill-support | 195 | 17568 | 0 | 0 | keep |
| `base/skills/improve-your-skills/SKILL.md` | skill | 91 | 9242 | 0 | 0 | keep |
| `base/skills/jira-story-to-tasks/SKILL.md` | skill | 348 | 18283 | 3 | 0 | **generalize** |
| `base/skills/patch-security/SKILL.md` | skill | 143 | 4055 | 1 | 0 | keep |
| `base/skills/prd-to-tasks/SKILL.md` | skill | 263 | 11887 | 0 | 1 | **merge** |
| `base/skills/refactor-code/SKILL.md` | skill | 119 | 3802 | 1 | 1 | keep |
| `base/skills/scaffold-feature/SKILL.md` | skill | 194 | 7847 | 1 | 0 | keep |
| `base/skills/shared/pr-review-workflow.md` | skill-support | 225 | 10173 | 1 | 0 | keep |
| `base/skills/shared/review-calibration.md` | skill-support | 43 | 4184 | 0 | 0 | keep |
| `base/skills/shared/stack-detection.md` | skill-support | 25 | 1429 | 0 | 0 | keep |
| `base/skills/task-planner/SKILL.md` | skill | 236 | 12094 | 1 | 0 | keep |
| `base/skills/tdd/SKILL.md` | skill | 195 | 8255 | 0 | 2 | keep |
| `base/skills/tdd/mocking.md` | skill-support | 60 | 1482 | 0 | 0 | keep |
| `base/skills/tdd/refactoring.md` | skill-support | 10 | 387 | 0 | 0 | keep |
| `base/skills/tdd/tests.md` | skill-support | 77 | 2214 | 0 | 0 | keep |

## Per-asset findings

### Security findings

None found. Every asset file was scanned for GitHub, OpenAI-style, AWS and Slack tokens, private-key blocks, and `api_key`/`secret`/`password`/`token` assignments with a literal value. No match.

Personal data: none found. No email address, personal name or handle, and no absolute machine path (`/Users/`, `/home/`, drive letters) appears in any asset. Example data uses placeholders (`PROJ-123`, `github.com/org/repo`, `seed-admin@example.com`).

### Cross-cutting findings

- **Dangling references.** Several assets redirect to names that do not exist. The most common is `code-review` / `forgekit:code-review` (the kit has `code-review-full` and `code-review-lite`). Others: `clean-code` (in `code-gen`; split across a line break, so it was added by hand), `plan` (`brainstorm`), `pr-description` (`generate-api-docs`), `generate-docs` (`i18n-sync`, `doc-writer-agent`), "the project-wiki skill" (`wiki-agent`; it is a command) and `/architect` as a slash command (`tdd`; it is an agent). Each record lists its own in `danglingReferences`.
- **Fixed `.claude/` layout.** Agents with memory run `node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs` and write to `.claude/agent-memory/<name>/`; `token-usage` and `debug-mode` read and write files under `.claude/`. These are consistent and work for a project install, so they are flagged as `path` but do not by themselves lower the rating. A plugin install (backlog E2) would need `${CLAUDE_PLUGIN_ROOT}` instead.
- **POSIX shell.** `!`-prefixed dynamic-context lines in several skills and in `project-wiki` assume `sh`/`bash` (`[ -f ... ]`, `head`, `find`). `debug-mode` is the only asset with a PowerShell branch. Backlog C7 covers Windows parity.
- **Git hosts.** Support is uneven. `fix-issue` reads GitHub issues with `gh`, GitLab issues with `glab`, and other trackers by paste. `shared/pr-review-workflow.md` detects GitHub, GitLab and Bitbucket PR URLs and resolves the GitLab base branch with `glab`, but PR comment fetch and post are GitHub-only (`gh`, falling back to the GitHub MCP). `/pull-request`, `/address-pr-comments`, `/git-hygiene-sweep`, and the issue lookup in `scaffold-feature` and `task-planner` call `gh` with no other-host path. The source kit lists `gh` as a prerequisite.
- **Frontmatter keys in use** (CLAUDE.md allows only documented keys; see open question 8):
  - skill: `agent`, `allowed-tools`, `argument-hint`, `context`, `description`, `disable-model-invocation`, `effort`, `model`, `name`, `user-invocable`
  - agent: `color`, `description`, `effort`, `hooks`, `memory`, `model`, `name`, `skills`, `tools`
  - command: `allowed-tools`, `argument-hint`, `description`, `model`
  - rule: `paths`

### Findings by asset

Assets with a non-`keep` rating, a flag, a dangling reference or a note. Flags are listed as `line N: category — excerpt; note`. Excerpts are verbatim, so they can be searched for in the file.

#### `base/agents/architect.md`

- **Rating:** keep. Generic architecture advisor used by task-planner and prd-to-tasks.
- line 27: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 167: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/architect/`. Always use the proj... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/clean-code-auditor.md`

- **Rating:** keep. Worker for clean-code-audit; stack-agnostic.
- line 20: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 230: path — `` - Write and Edit are reserved exclusively for agent memory (`${CLAUDE_PROJECT_DIR}/.claude/agent-... ``; Hard-coded agent memory directory under .claude/agent-memory/ (first of 2 lines)

#### `base/agents/code-quality-reviewer.md`

- **Rating:** keep. Diff-scoped bug and logic reviewer fanned out by code-review-full; stack-agnostic and self-loads project context.
- line 20: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 131: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/code-quality-reviewer/`. Always ... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/db-query-analyzer.md`

- **Rating:** keep. Cross-codebase data-access scan, distinct from the diff-scoped db-query-reviewer.
- line 37: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 190: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/db-query-analyzer/`. Always use ... ``; Hard-coded agent memory directory under .claude/agent-memory/
- Overlaps db-query-reviewer on N+1 and transaction checks; see Duplicates and overlaps.

#### `base/agents/db-query-reviewer.md`

- **Rating:** keep. Diff-scoped query and ORM reviewer for db-review; engine-agnostic.
- line 34: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 176: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/db-query-reviewer/`. Always use ... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/db-schema-reviewer.md`

- **Rating:** keep. Schema and migration reviewer for db-review; engine-agnostic.
- line 32: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 201: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/db-schema-reviewer/`. Always use... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/devops-agent.md`

- **Rating:** keep. Worker for devops-setup; generic.
- line 23: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 152: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/devops/`. Always use the project... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/doc-writer-agent.md`

- **Rating:** keep. Worker for generate-api-docs; generic.
- Dangling references: `generate-docs (as a skill)`

#### `base/agents/eval-auditor.md`

- **Rating:** generalize. No kit asset invokes it, and it expects AI-SPEC.md, SUMMARY.md and phase directories that come from an external phase workflow. Needs a kit entry point (see backlog A8) or removal.
- line 6: stack-assumption — `the AI-SPEC.md evaluation plan. Scores each eval dimension COVERED/PARTIAL/MISSING with`; Depends on an AI-SPEC.md phase document that no kit asset produces (first of 8 lines)

#### `base/agents/eval-planner.md`

- **Rating:** generalize. No kit asset invokes it, and it writes sections 5-7 of an AI-SPEC.md that no kit asset creates. Needs a kit entry point (see backlog A8) or removal.
- line 7: stack-assumption — `Writes Sections 5–7 of AI-SPEC.md (Evaluation Strategy, Guardrails, Production Monitoring).`; Depends on an AI-SPEC.md phase document that no kit asset produces (first of 8 lines)

#### `base/agents/infra-cicd-reviewer.md`

- **Rating:** generalize. Hard-codes an infra/terraform/** and jenkins/** layout and refers to unstated team conventions and plan-posting process; needs configurable paths.
- line 3: org-or-project — `description: 'Reviews pull requests touching Terraform (infra/terraform/**) or CI/CD config (GitH...`; Refers to unstated team conventions (first of 2 lines)
- line 3: stack-assumption — `description: 'Reviews pull requests touching Terraform (infra/terraform/**) or CI/CD config (GitH...`; Hard-codes an infra/terraform/ repository layout (first of 3 lines)
- line 20: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 146: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/infra-cicd-reviewer/`. Always us... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/performance-reviewer.md`

- **Rating:** keep. Diff-scoped performance reviewer fanned out by code-review-full; stack-agnostic and self-loads project context.
- line 20: path — `command: 'node ${CLAUDE_PROJECT_DIR}/.claude/hooks/validate-memory-write.mjs'`; Hard-coded install path of a kit hook under .claude/hooks/
- line 129: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/performance-reviewer/`. Always u... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/refactor-agent.md`

- **Rating:** keep. Worker for refactor-code; generic.
- line 182: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/refactor/`. Always use the proje... ``; Hard-coded agent memory directory under .claude/agent-memory/
- Uses a `skills:` frontmatter key and a long explicit tool list including Task* tools; confirm both are intended.

#### `base/agents/scaffolder-agent.md`

- **Rating:** keep. Worker for scaffold-feature; generic.
- line 240: path — `` Persistent memory at `${CLAUDE_PROJECT_DIR}/.claude/agent-memory/scaffolder/`. Always use the pro... ``; Hard-coded agent memory directory under .claude/agent-memory/

#### `base/agents/wiki-agent.md`

- **Rating:** keep. Worker for the project-wiki command; generic.
- Dangling references: `project-wiki (as a skill)`

#### `base/commands/address-pr-comments.md`

- **Rating:** keep. Generic PR-feedback loop; GitHub-only through the gh CLI, which the kit already requires.
- line 39: stack-assumption — `gh pr view --json number,url,title,headRefName 2>/dev/null`; Calls the GitHub CLI (gh); this file has no GitLab or other-host path (first of 5 lines)
- Dangling references: `code-review`, `forgekit:code-review`

#### `base/commands/git-hygiene-sweep.md`

- **Rating:** keep. Generic stale-branch sweep with tunable thresholds; GitHub-only through the gh CLI.
- line 64: stack-assumption — `Option 2 : label="GitHub Issues" description="Add a 'gh issue create' block per engineer section"`; Calls the GitHub CLI (gh); this file has no GitLab or other-host path (first of 11 lines)

#### `base/commands/project-wiki.md`

- **Rating:** keep. Generic wiki bootstrapper delegating to wiki-agent.
- line 49: machine-command — `` !`[ -d docs/wiki ] && echo "exists" || echo "missing"` ``; Dynamic-context shell line that assumes a POSIX shell (first of 3 lines)

#### `base/commands/pull-request.md`

- **Rating:** generalize. Enforces a team commit policy (Jira/issue ID first in the subject: `<type>: <ID> <summary>`) that conflicts with this repo's Conventional Commits rule (ticket last in parentheses). The ID position and requirement should be configurable.
- line 3: stack-assumption — `Send the current branch up as a pull request — requires a JIRA/issue ID in the`; Requires a Jira key or GitHub issue number (first of 3 lines)
- line 30: stack-assumption — `` - `gh pr list --head $(git branch --show-current) --json number,url,title,state,baseRefName` — do... ``; Calls the GitHub CLI (gh); this file has no GitLab or other-host path (first of 4 lines)
- line 70: org-or-project — `` Write a conventional commit subject with the ID: `<type>: <ID> <summary>` (e.g. `feat: PROJ-123 a... ``; Team commit policy: ticket ID first in the subject, unlike the repo convention (ticket last in parentheses) (first of 2 lines)
- Dangling references: `code-review`, `forgekit:code-review`

#### `base/commands/token-usage.md`

- **Rating:** generalize. Reads the chars/4 estimate log and tells users to run "the devkit installer", which this repo does not have. Backlog C1 replaces the estimate with real token accounting.
- line 6: path — `` Read `.claude/logs/token-usage.jsonl` in the current project directory. ``; Hard-coded log path under .claude/logs/
- line 45: path — `` If the hook file `.claude/hooks/token-usage-tracker.mjs` does not exist in the project, also append: ``; Hard-coded install path of a kit hook under .claude/hooks/
- line 48: org-or-project — `> Token tracker hook not installed. Run the devkit installer to enable tracking.`; References the source kit (ai-devkit) by name

#### `base/rules/claude/infra-cicd.md`

- **Rating:** generalize. Its `paths:` hard-code an infra/terraform/** and jenkins/** layout (same assumption as infra-cicd-reviewer); needs configurable globs.
- line 3: stack-assumption — `- 'infra/terraform/**'`; Hard-codes an infra/terraform/ repository layout

#### `base/skills/analyze-codebase/SKILL.md`

- **Rating:** keep. Distinct health-score report across dependencies, coverage and complexity; stack-agnostic.
- line 236: machine-command — `(fallback) python -m radon cc "$SCOPE" -s -a -n C 2>/dev/null | tail -15`; Assumes `python` (not `python3`) on PATH
- Dangling references: `code-review`
- Its dependency dimension overlaps dependency-audit; see Duplicates and overlaps.

#### `base/skills/brainstorm/SKILL.md`

- **Rating:** keep. Requirements-gathering front end of the planning chain; generic. Candidate for the specify/clarify step of backlog A2.
- Dangling references: `code-review`, `plan`

#### `base/skills/claude-md-management/SKILL.md`

- **Rating:** keep. Generic CLAUDE.md audit; no environment-specific content.
- Description has no "Triggers on:" list, so triggers is null.

#### `base/skills/clean-code-audit/SKILL.md`

- **Rating:** keep. Stack-agnostic 8-category audit orchestrator for clean-code-auditor.
- line 98: machine-command — `!if [ -f CLAUDE.md ]; then head -80 CLAUDE.md; elif [ -f .claude/CLAUDE.md ]; then head -80 .clau...`; Dynamic-context shell line that assumes a POSIX shell
- Dangling references: `code-review`, `forgekit:code-review`

#### `base/skills/code-gen/SKILL.md`

- **Rating:** keep. Core implementation orchestrator (waves, minimal payloads); generic.
- Dangling references: `clean-code`, `code-review`
- The dangling "clean-code" reference is split across a line break inside "(use clean-code)", so the scan misses it; it was added to danglingReferences by hand.

#### `base/skills/code-review-full/SKILL.md`

- **Rating:** keep. Main multi-agent review orchestrator; generic.
- line 119: stack-assumption — `` **Terraform check** (only `SOURCE=pr-url`): if `FILES` contains `*.tf`, `*.tfvars`, or `infra/ter... ``; Hard-codes an infra/terraform/ repository layout
- Overlapping triggers with code-review-lite; see Duplicates and overlaps.

#### `base/skills/code-review-lite/SKILL.md`

- **Rating:** keep. Cheap single-pass review mode with a distinct cost profile; generic.
- Overlapping triggers with code-review-full; see Duplicates and overlaps.

#### `base/skills/codebase-onboarding/SKILL.md`

- **Rating:** keep. Generic onboarding map; only needs the defects in its notes fixed.
- line 28: machine-command — `!if [ -f package.json ]; then echo "=== package.json ==="; cat package.json | head -40; fi`; Dynamic-context shell line that assumes a POSIX shell (first of 10 lines)
- Line 42 has `**pycache**` and line 46 has `_.json _.toml ... docker-compose_`: a Markdown formatter appears to have mangled `__pycache__` and `*.json` globs. The commands do not do what they intend.
- Uses `agent: Explore` in frontmatter; check that key is documented for skills.

#### `base/skills/db-review/SKILL.md`

- **Rating:** keep. Generic DB review orchestrator for the three DB agents.
- Dangling references: `code-review`

#### `base/skills/debug-mode/SKILL.md`

- **Rating:** keep. Generic debugger; already handles both POSIX shell and PowerShell.
- line 24: path — `!cat .claude/debug-session.json 2>/dev/null || echo "NO_SESSION"`; Hard-coded session state file under .claude/ (first of 5 lines)
- line 24: machine-command — `!cat .claude/debug-session.json 2>/dev/null || echo "NO_SESSION"`; Dynamic-context shell line that assumes a POSIX shell (first of 2 lines)
- line 43: machine-command — `!echo "claude\_$(date +%s | cut -c4-11 2>/dev/null || powershell -Command 'Get-Date -UFormat %s' ...`; PowerShell command (Windows-specific branch) (first of 3 lines)
- Writes session state to `.claude/debug-session.json`; path is fixed.

#### `base/skills/explain-code/SKILL.md`

- **Rating:** keep. Generic code explainer.
- line 27: machine-command — `!if [ -n "$0" ] && [ -f "$0" ]; then \`; Dynamic-context shell line that assumes a POSIX shell
- Dangling references: `code-review`

#### `base/skills/fix-issue/SKILL.md`

- **Rating:** keep. Tracker-agnostic end-to-end fix workflow: GitHub issues via gh, GitLab issues via glab, Jira, Linear and others by paste or description.
- line 47: stack-assumption — `gh issue view $0 --json title,body,labels 2>/dev/null`; Calls the GitHub CLI (gh) for GitHub issues; GitLab issues use glab (line 53) and other trackers are pasted, so this is not GitHub-only
- line 175: machine-command — `python -m pytest <affected_file> -v 2>&1 | tail -30`; Assumes `python` (not `python3`) on PATH

#### `base/skills/generate-api-docs/SKILL.md`

- **Rating:** keep. Generic orchestrator for doc-writer-agent.
- Dangling references: `pr-description`

#### `base/skills/i18n-sync/SKILL.md`

- **Rating:** keep. Generic orchestrator for i18n-agent.
- Dangling references: `generate-docs`

#### `base/skills/improve-your-skills/SKILL.md`

- **Rating:** keep. Skill-authoring reference; useful for Job 2 itself.
- Description has no "Triggers on:" list, so triggers is null.

#### `base/skills/jira-story-to-tasks/SKILL.md`

- **Rating:** generalize. Jira-only: requires the Atlassian MCP server, lists Figma MCP tools under two server names (one of them the claude.ai connector, mcp__claude_ai_Figma__*), and assumes an FE/BE team split. Backlog F8 asks for other trackers.
- line 17: stack-assumption — `- mcp__claude_ai_Figma__get_metadata`; Requires a Figma MCP server; the mcp__claude_ai_Figma__* names (lines 17-19) depend on a claude.ai account connector, the mcp__figma__* names (lines 20-22) on a local server
- line 23: stack-assumption — `- mcp__atlassian__getAccessibleAtlassianResources`; Requires the Atlassian (Jira) MCP server (first of 8 lines)
- line 106: org-or-project — `Option 1 : label="Split FE and BE"`; Assumes a team split into FE and BE engineers
- Description has no "Triggers on:" list, so triggers is null.

#### `base/skills/patch-security/SKILL.md`

- **Rating:** keep. Generic follow-up to dependency-audit, delegating to sec-patch-agent.
- line 124: machine-command — `python -m pytest -x -q 2>&1 | tail -20`; Assumes `python` (not `python3`) on PATH

#### `base/skills/prd-to-tasks/SKILL.md`

- **Rating:** merge. Overlaps task-planner (both turn requirements into ordered units, in docs/tasks/ and docs/plans/ with different ID schemes). Backlog A2/A3 want one pipeline and one ID scheme.
- Dangling references: `code-review`

#### `base/skills/refactor-code/SKILL.md`

- **Rating:** keep. Generic orchestrator for refactor-agent.
- line 113: machine-command — `python -m pytest -x -q 2>&1 | tail -20`; Assumes `python` (not `python3`) on PATH
- Dangling references: `code-review`

#### `base/skills/scaffold-feature/SKILL.md`

- **Rating:** keep. Generic orchestrator for scaffolder-agent.
- line 54: stack-assumption — `` - Issue: `gh issue view $0 --json title,body 2>/dev/null` ``; Calls the GitHub CLI (gh); this file has no GitLab or other-host path
- Description has no "Triggers on:" list or "Do NOT invoke" guard, unlike its siblings.

#### `base/skills/shared/pr-review-workflow.md`

- **Rating:** keep. Shared PR/worktree/dedup procedure used by four review skills. Provider detection and base-branch lookup handle GitHub, GitLab (glab) and Bitbucket (asks the user); PR comment fetch and post are GitHub-only (gh or GitHub MCP).
- line 12: stack-assumption — `gh auth status 2>/dev/null && GH_CLI_AVAILABLE=true || GH_CLI_AVAILABLE=false`; Calls the GitHub CLI (gh), falling back to the GitHub MCP; GitLab base-branch lookup uses glab and Bitbucket asks the user, but PR comment fetch and post are GitHub-only (first of 8 lines)

#### `base/skills/task-planner/SKILL.md`

- **Rating:** keep. Main planner with U-IDs; candidate for the plan step of backlog A2.
- line 50: stack-assumption — `` | GitHub issue URL or `#N` | **Issue-sourced** — `gh issue view $0 --json title,body` | ``; Calls the GitHub CLI (gh); this file has no GitLab or other-host path

#### `base/skills/tdd/SKILL.md`

- **Rating:** keep. Generic TDD workflow.
- Dangling references: `/architect (as a slash command)`, `code-review`

No findings (rated `keep`, no flags, notes or dangling references): `base/agents/code-gen-agent.md`, `base/agents/documentation-accuracy-reviewer.md`, `base/agents/i18n-agent.md`, `base/agents/sec-patch-agent.md`, `base/agents/security-code-reviewer.md`, `base/agents/test-coverage-reviewer.md`, `base/commands/generate-rca.md`, `base/rules/claude/angular.md`, `base/rules/claude/api-conventions.md`, `base/rules/claude/clean-code.md`, `base/rules/claude/csharp.md`, `base/rules/claude/data-integrity.md`, `base/rules/claude/documentation.md`, `base/rules/claude/express.md`, `base/rules/claude/go.md`, `base/rules/claude/java.md`, `base/rules/claude/javascript.md`, `base/rules/claude/nextjs.md`, `base/rules/claude/node.md`, `base/rules/claude/performance.md`, `base/rules/claude/php.md`, `base/rules/claude/prisma.md`, `base/rules/claude/python.md`, `base/rules/claude/react.md`, `base/rules/claude/rust.md`, `base/rules/claude/security.md`, `base/rules/claude/svelte.md`, `base/rules/claude/terraform.md`, `base/rules/claude/testing.md`, `base/rules/claude/typescript.md`, `base/rules/claude/vue.md`, `base/skills/code-gen/wave-batching.md`, `base/skills/dependency-audit/SKILL.md`, `base/skills/devops-setup/SKILL.md`, `base/skills/improve-your-skills/GLOSSARY.md`, `base/skills/shared/review-calibration.md`, `base/skills/shared/stack-detection.md`, `base/skills/tdd/mocking.md`, `base/skills/tdd/refactoring.md`, `base/skills/tdd/tests.md`.

## Duplicates and overlaps

| Assets | Overlap | Proposal |
| --- | --- | --- |
| `base/skills/code-review-full`, `base/skills/code-review-lite` | Both review a PR, diff or paths through `base/skills/shared/pr-review-workflow.md`; triggers overlap ("review my code", "check this for issues" vs "check this for bugs"). Lite is one forked pass; full fans out to six reviewer agents | Keep both for now. Open question: make lite a mode of one `code-review` skill, which would also resolve the dangling `code-review` references |
| `base/skills/brainstorm`, `base/skills/task-planner`, `base/skills/prd-to-tasks` | One planning chain with three output dirs (`docs/brainstorms/`, `docs/plans/`, `docs/tasks/`) and different ID schemes. `prd-to-tasks` and `task-planner` both turn requirements into ordered, testable units and both call `architect` | `prd-to-tasks` rated merge into `task-planner`; `brainstorm` and `task-planner` kept as the specify and plan steps of backlog A2/A3 |
| `base/agents/db-query-reviewer`, `base/agents/db-query-analyzer` | Both look for N+1 patterns, eager-loading problems and transaction boundaries. Reviewer is diff-scoped; analyzer scans the whole data-access layer | Keep both; state the boundary in each description |
| `base/agents/clean-code-auditor`, `base/agents/code-quality-reviewer` | Both read changed code for quality. Auditor covers style and structure (8 categories); reviewer covers defects only and skips style via `base/skills/shared/review-calibration.md` | Keep both; the split is deliberate |
| `base/skills/analyze-codebase`, `base/skills/dependency-audit` | Both scan dependencies for CVEs and staleness; analyze-codebase adds coverage and complexity and a score | Keep both; consider having analyze-codebase reuse dependency-audit for that dimension |
| `base/agents/infra-cicd-reviewer`, `base/rules/claude/infra-cicd.md`, `base/skills/code-review-full` | All three hard-code the `infra/terraform/**` and `jenkins/**` layout | Generalize together, from one configured glob list |
| Agents with memory | The same `PreToolUse` hook block and "Persistent memory at `.claude/agent-memory/<name>/`" section is repeated in each memory-backed agent | Keep; candidate for one shared definition under backlog B5 |
| This report and backlog section 3 | Both describe the inventory | This report links to section 3 and holds only ratings, flags and names |

## Old-to-new name map

Rule: `forgekit:<type>-<name>`, where `<name>` is the current name without the `forgekit:` prefix. Agents also lose a trailing `-agent` (it repeats the type). Support files use `forgekit:skill-support-<skill folder>-<file stem>` so that names stay unique. The style conflicts with CLAUDE.md; see the open questions.

| Old name | Path | Type | Proposed name | Rating |
| --- | --- | --- | --- | --- |
| `forgekit:analyze-codebase` | `base/skills/analyze-codebase/SKILL.md` | skill | `forgekit:skill-analyze-codebase` | keep |
| `forgekit:brainstorm` | `base/skills/brainstorm/SKILL.md` | skill | `forgekit:skill-brainstorm` | keep |
| `forgekit:claude-md-management` | `base/skills/claude-md-management/SKILL.md` | skill | `forgekit:skill-claude-md-management` | keep |
| `forgekit:clean-code-audit` | `base/skills/clean-code-audit/SKILL.md` | skill | `forgekit:skill-clean-code-audit` | keep |
| `forgekit:code-gen` | `base/skills/code-gen/SKILL.md` | skill | `forgekit:skill-code-gen` | keep |
| `forgekit:code-review-full` | `base/skills/code-review-full/SKILL.md` | skill | `forgekit:skill-code-review-full` | keep |
| `forgekit:code-review-lite` | `base/skills/code-review-lite/SKILL.md` | skill | `forgekit:skill-code-review-lite` | keep |
| `forgekit:codebase-onboarding` | `base/skills/codebase-onboarding/SKILL.md` | skill | `forgekit:skill-codebase-onboarding` | keep |
| `forgekit:db-review` | `base/skills/db-review/SKILL.md` | skill | `forgekit:skill-db-review` | keep |
| `forgekit:debug-mode` | `base/skills/debug-mode/SKILL.md` | skill | `forgekit:skill-debug-mode` | keep |
| `forgekit:dependency-audit` | `base/skills/dependency-audit/SKILL.md` | skill | `forgekit:skill-dependency-audit` | keep |
| `forgekit:devops-setup` | `base/skills/devops-setup/SKILL.md` | skill | `forgekit:skill-devops-setup` | keep |
| `forgekit:explain-code` | `base/skills/explain-code/SKILL.md` | skill | `forgekit:skill-explain-code` | keep |
| `forgekit:fix-issue` | `base/skills/fix-issue/SKILL.md` | skill | `forgekit:skill-fix-issue` | keep |
| `forgekit:generate-api-docs` | `base/skills/generate-api-docs/SKILL.md` | skill | `forgekit:skill-generate-api-docs` | keep |
| `forgekit:i18n-sync` | `base/skills/i18n-sync/SKILL.md` | skill | `forgekit:skill-i18n-sync` | keep |
| `forgekit:improve-your-skills` | `base/skills/improve-your-skills/SKILL.md` | skill | `forgekit:skill-improve-your-skills` | keep |
| `forgekit:jira-story-to-tasks` | `base/skills/jira-story-to-tasks/SKILL.md` | skill | `forgekit:skill-jira-story-to-tasks` | generalize |
| `forgekit:patch-security` | `base/skills/patch-security/SKILL.md` | skill | `forgekit:skill-patch-security` | keep |
| `forgekit:prd-to-tasks` | `base/skills/prd-to-tasks/SKILL.md` | skill | `forgekit:skill-prd-to-tasks` | merge |
| `forgekit:refactor-code` | `base/skills/refactor-code/SKILL.md` | skill | `forgekit:skill-refactor-code` | keep |
| `forgekit:scaffold-feature` | `base/skills/scaffold-feature/SKILL.md` | skill | `forgekit:skill-scaffold-feature` | keep |
| `forgekit:task-planner` | `base/skills/task-planner/SKILL.md` | skill | `forgekit:skill-task-planner` | keep |
| `forgekit:tdd` | `base/skills/tdd/SKILL.md` | skill | `forgekit:skill-tdd` | keep |
| `wave-batching` | `base/skills/code-gen/wave-batching.md` | skill-support | `forgekit:skill-support-code-gen-wave-batching` | keep |
| `GLOSSARY` | `base/skills/improve-your-skills/GLOSSARY.md` | skill-support | `forgekit:skill-support-improve-your-skills-glossary` | keep |
| `pr-review-workflow` | `base/skills/shared/pr-review-workflow.md` | skill-support | `forgekit:skill-support-shared-pr-review-workflow` | keep |
| `review-calibration` | `base/skills/shared/review-calibration.md` | skill-support | `forgekit:skill-support-shared-review-calibration` | keep |
| `stack-detection` | `base/skills/shared/stack-detection.md` | skill-support | `forgekit:skill-support-shared-stack-detection` | keep |
| `mocking` | `base/skills/tdd/mocking.md` | skill-support | `forgekit:skill-support-tdd-mocking` | keep |
| `refactoring` | `base/skills/tdd/refactoring.md` | skill-support | `forgekit:skill-support-tdd-refactoring` | keep |
| `tests` | `base/skills/tdd/tests.md` | skill-support | `forgekit:skill-support-tdd-tests` | keep |
| `architect` | `base/agents/architect.md` | agent | `forgekit:agent-architect` | keep |
| `clean-code-auditor` | `base/agents/clean-code-auditor.md` | agent | `forgekit:agent-clean-code-auditor` | keep |
| `code-gen-agent` | `base/agents/code-gen-agent.md` | agent | `forgekit:agent-code-gen` | keep |
| `code-quality-reviewer` | `base/agents/code-quality-reviewer.md` | agent | `forgekit:agent-code-quality-reviewer` | keep |
| `db-query-analyzer` | `base/agents/db-query-analyzer.md` | agent | `forgekit:agent-db-query-analyzer` | keep |
| `db-query-reviewer` | `base/agents/db-query-reviewer.md` | agent | `forgekit:agent-db-query-reviewer` | keep |
| `db-schema-reviewer` | `base/agents/db-schema-reviewer.md` | agent | `forgekit:agent-db-schema-reviewer` | keep |
| `devops-agent` | `base/agents/devops-agent.md` | agent | `forgekit:agent-devops` | keep |
| `doc-writer-agent` | `base/agents/doc-writer-agent.md` | agent | `forgekit:agent-doc-writer` | keep |
| `documentation-accuracy-reviewer` | `base/agents/documentation-accuracy-reviewer.md` | agent | `forgekit:agent-documentation-accuracy-reviewer` | keep |
| `eval-auditor` | `base/agents/eval-auditor.md` | agent | `forgekit:agent-eval-auditor` | generalize |
| `eval-planner` | `base/agents/eval-planner.md` | agent | `forgekit:agent-eval-planner` | generalize |
| `i18n-agent` | `base/agents/i18n-agent.md` | agent | `forgekit:agent-i18n` | keep |
| `infra-cicd-reviewer` | `base/agents/infra-cicd-reviewer.md` | agent | `forgekit:agent-infra-cicd-reviewer` | generalize |
| `performance-reviewer` | `base/agents/performance-reviewer.md` | agent | `forgekit:agent-performance-reviewer` | keep |
| `refactor-agent` | `base/agents/refactor-agent.md` | agent | `forgekit:agent-refactor` | keep |
| `scaffolder-agent` | `base/agents/scaffolder-agent.md` | agent | `forgekit:agent-scaffolder` | keep |
| `sec-patch-agent` | `base/agents/sec-patch-agent.md` | agent | `forgekit:agent-sec-patch` | keep |
| `security-code-reviewer` | `base/agents/security-code-reviewer.md` | agent | `forgekit:agent-security-code-reviewer` | keep |
| `test-coverage-reviewer` | `base/agents/test-coverage-reviewer.md` | agent | `forgekit:agent-test-coverage-reviewer` | keep |
| `wiki-agent` | `base/agents/wiki-agent.md` | agent | `forgekit:agent-wiki` | keep |
| `address-pr-comments` | `base/commands/address-pr-comments.md` | command | `forgekit:command-address-pr-comments` | keep |
| `generate-rca` | `base/commands/generate-rca.md` | command | `forgekit:command-generate-rca` | keep |
| `git-hygiene-sweep` | `base/commands/git-hygiene-sweep.md` | command | `forgekit:command-git-hygiene-sweep` | keep |
| `project-wiki` | `base/commands/project-wiki.md` | command | `forgekit:command-project-wiki` | keep |
| `pull-request` | `base/commands/pull-request.md` | command | `forgekit:command-pull-request` | generalize |
| `token-usage` | `base/commands/token-usage.md` | command | `forgekit:command-token-usage` | generalize |
| `angular` | `base/rules/claude/angular.md` | rule | `forgekit:rule-angular` | keep |
| `api-conventions` | `base/rules/claude/api-conventions.md` | rule | `forgekit:rule-api-conventions` | keep |
| `clean-code` | `base/rules/claude/clean-code.md` | rule | `forgekit:rule-clean-code` | keep |
| `csharp` | `base/rules/claude/csharp.md` | rule | `forgekit:rule-csharp` | keep |
| `data-integrity` | `base/rules/claude/data-integrity.md` | rule | `forgekit:rule-data-integrity` | keep |
| `documentation` | `base/rules/claude/documentation.md` | rule | `forgekit:rule-documentation` | keep |
| `express` | `base/rules/claude/express.md` | rule | `forgekit:rule-express` | keep |
| `go` | `base/rules/claude/go.md` | rule | `forgekit:rule-go` | keep |
| `infra-cicd` | `base/rules/claude/infra-cicd.md` | rule | `forgekit:rule-infra-cicd` | generalize |
| `java` | `base/rules/claude/java.md` | rule | `forgekit:rule-java` | keep |
| `javascript` | `base/rules/claude/javascript.md` | rule | `forgekit:rule-javascript` | keep |
| `nextjs` | `base/rules/claude/nextjs.md` | rule | `forgekit:rule-nextjs` | keep |
| `node` | `base/rules/claude/node.md` | rule | `forgekit:rule-node` | keep |
| `performance` | `base/rules/claude/performance.md` | rule | `forgekit:rule-performance` | keep |
| `php` | `base/rules/claude/php.md` | rule | `forgekit:rule-php` | keep |
| `prisma` | `base/rules/claude/prisma.md` | rule | `forgekit:rule-prisma` | keep |
| `python` | `base/rules/claude/python.md` | rule | `forgekit:rule-python` | keep |
| `react` | `base/rules/claude/react.md` | rule | `forgekit:rule-react` | keep |
| `rust` | `base/rules/claude/rust.md` | rule | `forgekit:rule-rust` | keep |
| `security` | `base/rules/claude/security.md` | rule | `forgekit:rule-security` | keep |
| `svelte` | `base/rules/claude/svelte.md` | rule | `forgekit:rule-svelte` | keep |
| `terraform` | `base/rules/claude/terraform.md` | rule | `forgekit:rule-terraform` | keep |
| `testing` | `base/rules/claude/testing.md` | rule | `forgekit:rule-testing` | keep |
| `typescript` | `base/rules/claude/typescript.md` | rule | `forgekit:rule-typescript` | keep |
| `vue` | `base/rules/claude/vue.md` | rule | `forgekit:rule-vue` | keep |

## Missing or unreadable paths

- `base/hooks/lib/`: missing. Mentioned in `CLAUDE.md` and `factory/repo.md` (the search library and the `hooks/lib/*.test.mjs` test glob). Not on disk, so the test command in those files matches no test files.
- No asset file was unreadable.
- `base/hooks/` has no `*.test.mjs` files either, so the documented test command runs zero tests on `main`.
- The source-kit paths that backlog text mentions (`scripts/`, `config/`, `templates/`, `CATALOG.md`, `rules/cursor/`) are absent by design (CLAUDE.md says so) and are not listed as missing.

### Excluded paths

Hooks are not one of the four asset types and were not analysed:

- `base/hooks/branch-protection.sh`
- `base/hooks/lint-on-save.mjs`
- `base/hooks/security-scan.mjs`
- `base/hooks/token-usage-tracker.mjs`
- `base/hooks/typecheck.mjs`
- `base/hooks/validate-memory-write.mjs`

## Open questions for the user

1. **Name style.** The job request asks for `forgekit:<type>-<name>`, which this map follows: `/pull-request` would become `forgekit:command-pull-request`, `forgekit:tdd` would become `forgekit:skill-tdd`, and the `architect` agent would become `forgekit:agent-architect`. Skills already use `forgekit:<name>`, CLAUDE.md says skills are `<namespace>:<name>` and commands have no prefix, and agents have no prefix today. Which style should Job 2 apply? Not resolved here.
2. **`-agent` suffix.** The map drops a trailing `-agent` from agent names (`code-gen-agent` → `forgekit:agent-code-gen`). Keep or drop?
3. **Support files.** Support files are not invoked by name. Should they get `forgekit:` names at all, or keep their file names?
4. **`eval-planner` and `eval-auditor`.** Nothing in the kit invokes them and they need an `AI-SPEC.md` phase workflow the kit does not have. Give them an entry point (backlog A8) or drop them?
5. **`code-review-lite`.** Keep as a separate skill, or fold into one `code-review` skill with a lite mode?
6. **`/pull-request` commit format.** It writes `<type>: <ID> <summary>`; this repo puts the ticket last in parentheses. Which should the generic kit use, and should the ID stay mandatory?
7. **`jira-story-to-tasks`.** Make it tracker-agnostic (backlog F8) or keep it Jira-only as an optional asset?
8. **Frontmatter keys.** The kit uses `color`, `effort`, `memory`, `hooks`, `skills` (agents) and `agent`, `context`, `disable-model-invocation`, `user-invocable` (skills). This job could not check them against the current Claude Code docs offline. Confirm they are documented before Job 2 keeps them.
9. **`.claude/` install layout.** Keep project-local `.claude/` paths, or move to plugin-relative paths (backlog E2) during the migration?
10. **Ratings.** Ratings are one reviewer's judgement from reading the files; none was rated `drop`. Confirm or override before Job 2.

## Ready for Job 2

- [x] Every skill, support file, agent, command and Claude rule under `base/` is in the JSON exactly once (checked by the test).
- [x] Every record validates against the schema; absent fields are `null`.
- [x] Every flag points at a real line and quotes it.
- [x] No secret or personal data found.
- [x] Proposed names are unique and use the `forgekit:` prefix (checked by the test).
- [ ] Decide the name style (open question 1) and the `-agent` and support-file questions (2, 3).
- [ ] Confirm or override the `generalize` and `merge` ratings (open questions 4 to 7 and 10).
- [ ] Fix the dangling references while renaming, since the rename touches the same lines.
- [ ] Fix the mangled globs in `codebase-onboarding` (lines 42 and 46).
- [ ] Confirm the frontmatter keys (open question 8).
- [ ] Decide the install layout (open question 9).
