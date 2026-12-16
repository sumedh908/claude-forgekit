---
name: forgekit:clean-code-audit
description: >
  Audits and optionally applies clean code principles across any scope: PR URL, file(s), glob pattern,
  or git diff. Tech-stack agnostic — covers Naming, Function Design, Comments, Formatting,
  Error Handling, SOLID, DRY/Duplication, and Code Structure regardless of language. Reads
  CLAUDE.md for project-specific conventions, then delegates analysis to the clean-code-auditor
  subagent to keep verbose file output out of the main context. Always presents a structured
  findings report first, then waits for the user to confirm before applying any fix.
  Triggers on: "clean up this code", "audit clean code", "naming looks off", "this function is
  too long", "enforce style", "/forgekit:clean-code-audit".
  Do NOT invoke for: correctness, security, or performance issues (use forgekit:code-review),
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
- **"Current git diff"** → run `{ git diff --name-only HEAD 2>/dev/null; git status --porcelain 2>/dev/null | awk '/^\?\?/ {print $2}'; } | sort -u | head -30`; set `SOURCE=git-diff`, `SCOPE=diff`, `FILES=<listed files>`
- **"Specific file or glob"** → reply `"Enter the file path or glob pattern:"` and wait; set `SOURCE=glob`, `SCOPE=glob`, `FILES=<user response>`
- **"Entire project"** → set `SOURCE=project`, `SCOPE=project`, `FILES=.`

**When `$0` is provided:**

- Any token matching `^https?://` → `SOURCE=pr-url`, `PR_URL=<token>`; proceed to Phase 0.5
- `--diff` → `SOURCE=git-diff`, `SCOPE=diff`; run `{ git diff --name-only HEAD 2>/dev/null; git status --porcelain 2>/dev/null | awk '/^\?\?/ {print $2}'; } | sort -u | head -30` for file list (working tree vs last commit, so it also catches uncommitted edits — e.g. files a `code-gen` run just wrote)
- Any other value → `SOURCE=glob`, `SCOPE=glob`; treat `$0` as a file path or glob; `FILES=$0`

---

## Phase 0.5 — Worktree setup (only when `SOURCE=pr-url`)

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Worktree Setup. After it completes, derive this skill's diff inputs from the worktree:

```bash
FILES=$(git -C "$WORKTREE_DIR" diff --name-only "${BASE_REF}..HEAD" 2>/dev/null)
DIFF_CONTEXT=$(git -C "$WORKTREE_DIR" diff "${BASE_REF}..HEAD" --no-color --diff-algorithm=histogram -U10 2>/dev/null)
```

- `DIFF_CONTEXT` > 50 KB → truncate to 50 KB. Preserve all `diff --git a/... b/...` file-header lines. Prepend `⚠️ Diff truncated at 50 KB — scope with file paths for full coverage.`
- `FILES` empty → output `No changed files found in this PR — nothing to audit.` and stop.

Set `SCOPE=diff`. Proceed to Phase 0.75.

---

## Phase 0.75 — Prior review deduplication (only when `SOURCE=pr-url`)

**Skip this entire phase when `SOURCE` is not `pr-url`. Set `PRIOR_REVIEW_FOUND=false` immediately and proceed to Step 2.**

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Prior Review Deduplication, Steps 1, 2, 4, 5 — skip Step 2.5 (this skill passes `PRIOR_FINDINGS_RAW` straight to its single agent, like `db-review`). For Step 3, use this skill's own finding-line pattern in place of the severity-tagged default:

```
<file_path>:<line_number> — [
```

Collect everything before `:<line_number>` as the file path.

Proceed to Step 2.

---

## Step 2 — Read project context

!if [ -f CLAUDE.md ]; then head -80 CLAUDE.md; elif [ -f .claude/CLAUDE.md ]; then head -80 .claude/CLAUDE.md; else echo "NO_CLAUDE_MD"; fi

Extract project-specific naming conventions, architectural rules, and style preferences. Pass these to the auditor as overrides to universal defaults.

---

## Step 3 — Delegate to clean-code-auditor

Pass to `@agents/clean-code-auditor`:

- `SCOPE` — `diff` | `glob` | `project`
- `FILES` — resolved file list, glob pattern, or `.`
- `CLAUDE_MD_CONTEXT` — relevant excerpts from CLAUDE.md (naming rules, architecture constraints, style choices); omit if `NO_CLAUDE_MD`
- `SOURCE` — `pr-url` | `git-diff` | `glob` | `project`
- `DIFF_CONTEXT` — full unified diff; provided only when `SOURCE=pr-url`; empty string otherwise
- `PRIOR_REVIEW_FOUND` — `true` | `false`
- `PRIOR_FINDINGS_RAW` — verbatim prior audit body; empty string when `PRIOR_REVIEW_FOUND=false`
- `POST_REVIEW_FILES` — post-review changed file paths; empty string when `PRIOR_REVIEW_FOUND=false`

Run as a single Agent call. Wait for the full report before proceeding.

---

## Step 4 — Present findings and wait

Set `ASSEMBLED_REPORT` to the subagent's report, verbatim — do not summarize or modify; the grouped structure is the deliverable.

**Save report to file (always):**

```bash
mkdir -p docs/reviews
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
REPORT_FILE="docs/reviews/clean-code-audit-${TIMESTAMP}.md"
printf '%s' "$ASSEMBLED_REPORT" > "$REPORT_FILE"
```

Display the path: `Report saved to: $REPORT_FILE`

After presenting, remain active for follow-up:

- **Filter by category** — "show only Naming findings", "list all SOLID violations"
- **Drill down** — "explain the issue at src/auth.ts:42"
- **Apply a specific fix** — apply the change directly using the Edit tool; confirm the file and line before editing
- **Apply all findings in a category** — apply each fix in the category one by one; pause and describe each change before making it

**Fix rules:**

- Never apply fixes silently. State each change ("Renaming `d` → `duration` at auth.ts:12") and wait for confirmation unless the user said "apply all"
- One file at a time; re-read the file before editing to avoid stale-context errors
- After all fixes are applied, summarize: N changes across M files
- When `SOURCE=pr-url`, fixes target files inside `$WORKTREE_DIR`; after applying, inform the user: `git -C "$WORKTREE_DIR" push origin HEAD` to push changes to the PR branch

**PR post-comment, reviewer-add, and cleanup** (only `SOURCE=pr-url`): follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Post-Review Steps — skip § Mark PR review state (this report has no severity table to sum).
