---
name: forgekit:clean-code-audit
description: >
  Audits and optionally applies clean code principles across any scope: PR URL, file(s), glob pattern,
  or git diff. Tech-stack agnostic — covers Naming, Function Design, Comments, Formatting,
  Error Handling, SOLID, DRY/Duplication, and Code Structure regardless of language. Applies
  the project-specific conventions in CLAUDE.md, by delegating the analysis to the clean-code-auditor
  subagent to keep verbose file output out of the main context. Always presents a structured
  findings report first, then waits for the user to confirm before applying any fix.
  Triggers on: "clean up this code", "audit clean code", "naming looks off", "this function is
  too long", "enforce style", "/forgekit:clean-code-audit".
  Do NOT invoke for: correctness, security, or performance issues (use forgekit:review-code),
  general codebase health metrics like coverage or dependencies (use forgekit:analyze-codebase),
  multi-file structural refactoring (use forgekit:refactor-code), API documentation generation
  (use forgekit:generate-api-docs).
effort: medium
argument-hint: '[PR link | file | glob | --diff]'
allowed-tools:
  - Read
  - Grep
  - Glob
  - Bash
  - Edit
  - Agent
  - AskUserQuestion
  - ToolSearch
---

## Pre-Phase 0 — Detect GitHub tools

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Tool Detection.

---

## Step 1 — Parse scope

**If `$0` is empty, call `AskUserQuestion` immediately before proceeding.**

```
Question : "What would you like to audit for clean code principles?"
Option 1 : label="A pull request"
           description="Fetch a PR by URL and audit its full diff for clean code violations"
Option 2 : label="Current git diff"
           description="Audit files changed but not yet committed (working tree vs last commit)"
Option 3 : label="Specific file or glob"
           description="Enter a file path or pattern (e.g. src/**/*.ts)"
Option 4 : label="Entire project"
           description="Scan all source files in the project"
```

- **"A pull request"** → ask `"Please paste the PR URL:"`, treat reply as `$0`, re-enter Step 1
- **"Current git diff"** → `SOURCE=uncommitted`
- **"Specific file or glob"** → reply `"Enter the file path or glob pattern:"` and wait; set `SOURCE=explicit` with the reply
- **"Entire project"** → `SOURCE=project`

**When `$0` is provided:**

- Any token matching `^https?://` → `SOURCE=pr-url`, `PR_URL=<token>`; proceed to Phase 0.5
- `--diff` → `SOURCE=uncommitted`: the working tree against the last commit, with untracked files, so it includes what a `code-gen` run just wrote
- Any other value → `SOURCE=explicit`; treat `$0` as a file path or glob

Nothing in scope → output `Nothing to audit.` and stop. Check with `git status --porcelain` for uncommitted changes, and with Glob for paths.

---

## Phase 0.5 / 0.75 — PR-URL setup (only when `SOURCE=pr-url`)

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) in full — Worktree Setup then Prior Review Deduplication. Skip neither.

---

## Step 2 — Delegate to clean-code-auditor

Brief `@agents/clean-code-auditor` and check its reply as in [review-report.md](../shared/review-report.md). It reads the project's conventions itself. Run it as a single Agent call and wait for the full report.

---

## Step 3 — Present findings and wait

Set `ASSEMBLED_REPORT` as in [review-report.md](../shared/review-report.md), with one area, Clean Code, and the header `_Clean Code Audit — <what was audited>, <number of files from the agent's REVIEWED line>_`.

**Save report to file (always):**

```bash
mkdir -p docs/reviews
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
REPORT_FILE="docs/reviews/clean-code-audit-${TIMESTAMP}.md"
printf '%s' "$ASSEMBLED_REPORT" > "$REPORT_FILE"
```

Display the path: `Report saved to: $REPORT_FILE`

After presenting, remain active for follow-up:

- **Filter** by category or severity — "show only Naming findings", "list all SOLID violations"
- **Drill down** — "explain the issue at src/auth.ts:42"
- **Apply a specific fix** — apply the change directly using the Edit tool; confirm the file and line before editing
- **Apply all findings in a category** — apply each fix in the category one by one; pause and describe each change before making it

**Fix rules:**

- Never apply fixes silently. State each change ("Renaming `d` → `duration` at auth.ts:12") and wait for confirmation unless the user said "apply all"
- One file at a time; re-read the file before editing to avoid stale-context errors
- After all fixes are applied, summarize: N changes across M files
- When `SOURCE=pr-url`, fixes target files inside `$WORKTREE_DIR`; after applying, inform the user: `git -C "$WORKTREE_DIR" push origin HEAD` to push changes to the PR branch

**PR post-comment, reviewer-add, and cleanup** (only `SOURCE=pr-url`): follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Post-Review Steps.
