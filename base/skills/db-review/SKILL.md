---
name: forgekit:db-review
description: >
  Reviews database artifacts — schema definitions, SQL/NoSQL/vector queries, ORM calls,
  migrations, indexes, and transaction handling across any database engine or stack.
  Supports PR URL review (with prior-review deduplication), explicit file/directory review,
  and branch diff review. Fans out in parallel to all 3 DB reviewers (db-schema-reviewer,
  db-query-reviewer, db-query-analyzer).
  Triggers on: "check this schema", "review this query", "is this query optimal",
  "review this migration", "ORM call looks wrong", "index strategy", "transaction handling",
  "review this PR for db issues", "/forgekit:db-review".
  Do NOT invoke for: package/dependency scanning (use dependency-audit), general API design
  without database concerns, in-memory caching unrelated to a persistence layer,
  full code review across all domains (use review-code).
effort: medium
argument-hint: '[PR URL | file paths | empty for branch diff]'
allowed-tools:
  - Bash
  - Read
  - Agent
  - Glob
  - AskUserQuestion
  - ToolSearch
---

## Pre-Phase 0 — Detect GitHub tools

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Tool Detection.

---

## FIRST: Check for arguments

**If `$0` is empty**, call `AskUserQuestion` immediately before anything else:

```
Question: "What would you like to review for database issues?"
Option 1: label="A pull request"        description="Fetch a PR by URL and review its database changes"
Option 2: label="Files or directories"  description="Review specific paths in the working tree"
Option 3: label="Current branch"        description="Review all database changes on this branch vs origin"
```

- **"A pull request"** → ask `"Please paste the PR URL:"`, treat reply as `$0`, re-enter Phase 0.
- **"Files or directories"** → ask `"Enter the paths to review (space-separated):"`, treat reply as `$0`, re-enter Phase 0.
- **"Current branch"** → force `SOURCE=git-diff`, proceed to Phase 1.

---

## Phase 0 — Parse arguments

- Any token matching `^https?://` → `SOURCE=pr-url`, `PR_URL=<token>`
- Remaining tokens → `EXPLICIT_PATHS`
- Re-entry with `SOURCE` already set → proceed to Phase 1

When `SOURCE=pr-url`, `EXPLICIT_PATHS` is ignored.

---

## Phase 0.5–0.75 — PR-URL setup (only when `SOURCE=pr-url`)

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) in full — Worktree Setup then Prior Review Deduplication — before Phase 1. Both sections are required; skip neither.

---

## Phase 1 — Scope

The agents find their own files and diffs. Collect only what the header needs.

**Paths** (`EXPLICIT_PATHS` non-empty) → `SOURCE=explicit`. Resolve them with Glob; there is no base and no line count. Nothing matches → output `No files found — nothing to review.` and stop.

**Current branch** (`SOURCE=git-diff`): set `WORK_DIR` to the repository root and resolve the base once, so that every agent reviews the same range. For a pull request, `WORK_DIR` is `WORKTREE_DIR` and `BASE_REF` is already set.

```bash
WORK_DIR="${WORKTREE_DIR:-$(git rev-parse --show-toplevel)}"
if [ -z "$BASE_REF" ]; then
  BASE_REF=$(git rev-parse --abbrev-ref @{upstream} 2>/dev/null)
  # A pushed branch tracks its own remote copy, which would hide every pushed commit
  if [ -z "$BASE_REF" ] || [ "${BASE_REF#*/}" = "$(git branch --show-current)" ]; then BASE_REF=origin/HEAD; fi
fi
git -C "$WORK_DIR" diff --name-only "$BASE_REF...HEAD"
git -C "$WORK_DIR" diff --shortstat "$BASE_REF...HEAD"
```

If the command fails because the base does not exist, ask the user which branch to compare with. No files → output `No changed files found — nothing to review.` and stop.

Take `FILE_COUNT` and `ADDITIONS_COUNT` from that output. `MODEL_TIER` is the display name of each different `model` pinned in the frontmatter of the agents you start, joined with ` + `, such as `Opus 5.6 + Sonnet 5.6`.

---

## Phase 2 — Delegate (parallel — all 3 agents in one message)

Always start all 3. Each checks its own area first and stops early when nothing is in it.

- **`@agents/db-schema-reviewer`**
- **`@agents/db-query-reviewer`**
- **`@agents/db-query-analyzer`** — starts from the models in the change and follows their other uses

Brief them and check their replies as in [review-report.md](../shared/review-report.md). Wait for all 3 before proceeding.

---

## Final output

Merge duplicates and combine the reports as in [review-report.md](../shared/review-report.md), with these areas in this order: Schema, Query Review, Query Architecture.

**Header** (omit `, <ADDITIONS_COUNT>+ lines` when `SOURCE=explicit`):

```
_DB Review — <MODEL_TIER> (<FILE_COUNT> files, <ADDITIONS_COUNT>+ lines)_
```

**Save report to file (always):**

```bash
mkdir -p docs/reviews
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
REPORT_FILE="docs/reviews/db-review-${TIMESTAMP}.md"
printf '%s' "$ASSEMBLED_REPORT" > "$REPORT_FILE"
```

Inform the user of the saved path: `Report saved to: $REPORT_FILE`

**PR post-comment, reviewer-add, and cleanup** (only `SOURCE=pr-url`): follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Post-Review Steps.

---

## Interactive session

Remain active for follow-up. Answer using only collected findings — do not re-run unless explicitly asked. End when user says "done", "exit", "close", "thanks", or equivalent.

Suggest: **Next step:** Run `/forgekit:task-planner` with the saved report at `$REPORT_FILE` to plan and track fixes.
