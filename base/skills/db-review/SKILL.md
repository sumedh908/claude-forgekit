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
  full code review across all domains (use code-review).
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

## Phase 1 — Collect diff

Set `WORK_DIR` before collecting files:

```bash
WORK_DIR="${WORKTREE_DIR:-.}"   # pr-url: worktree path; git-diff/explicit: current dir
```

**`EXPLICIT_PATHS` non-empty** → `SOURCE=explicit`: collect the provided paths as `FILES`. Agents will `Read` these files directly. `BASE_REF` is not applicable.

**`EXPLICIT_PATHS` empty** → `SOURCE=git-diff`:

```bash
# For SOURCE=pr-url, BASE_REF already set from Phase 0.5. For git-diff, detect from tracking branch:
if [ -z "$BASE_REF" ]; then
  UPSTREAM=$(git rev-parse --abbrev-ref @{upstream} 2>/dev/null)
  BASE_REF="${UPSTREAM:-origin/HEAD}"
fi

FILES=$(git -C "$WORK_DIR" diff --name-only "${BASE_REF}..HEAD" 2>/dev/null \
  || git -C "$WORK_DIR" diff --name-only HEAD~5..HEAD 2>/dev/null)
DELETED_FILES=$(git -C "$WORK_DIR" diff --name-only --diff-filter=D "${BASE_REF}..HEAD" 2>/dev/null)
```

**Guard:** `FILES` empty → output `No changed files found — nothing to review.` and stop.

---

## Phase 1.5 — Compute metadata

```bash
FILE_COUNT=$(echo "$FILES" | wc -l)
ADDITIONS_COUNT=$(git -C "$WORK_DIR" diff --shortstat "${BASE_REF}..HEAD" 2>/dev/null | grep -oE '[0-9]+ insertion' | grep -oE '[0-9]+' || echo 0)
```

`MODEL_TIER`: `claude-sonnet-5-5`. `FILE_COUNT` and `ADDITIONS_COUNT` are used only in the skill's own output header — they are NOT sent to agents.

---

## Phase 2 — Delegate (parallel — all 3 agents in one message)

Always dispatch all 3 agents in a single parallel message — do NOT wait between launches. No conditional routing.

**Payloads (use Phase 1 / Phase 0.75 values verbatim):**

| Variable             | `db-schema-reviewer` | `db-query-reviewer`  | `db-query-analyzer` |
| -------------------- | :------------------: | :------------------: | :-----------------: |
| `FILES`              |          ✓           |          ✓           |          —          |
| `DELETED_FILES`      |          ✓           |          ✓           |          —          |
| `SOURCE`             |          ✓           |          ✓           |          ✓          |
| `BASE_REF`           | ✓ (omit if explicit) | ✓ (omit if explicit) |          —          |
| `WORK_DIR`           | ✓ (N/A if explicit)  | ✓ (N/A if explicit)  |          —          |
| `PRIOR_REVIEW_FOUND` |          ✓           |          ✓           |          ✓          |
| `PRIOR_FINDINGS_RAW` |          ✓           |          ✓           |          ✓          |
| `POST_REVIEW_FILES`  |          ✓           |          ✓           |          —          |

Analyzer omits FILES/DELETED_FILES/BASE_REF/WORK_DIR/POST_REVIEW_FILES — it uses Glob/Grep discovery and dedupes on PRIOR_FINDINGS_RAW only.

Agents (launched in a single parallel message):

- **`@agents/db-schema-reviewer`**
- **`@agents/db-query-reviewer`**
- **`@agents/db-query-analyzer`**

Wait for all 3 before proceeding.

---

## Final output

Collect all 3 agent outputs after Phase 2 completes. Assemble the final report in this **fixed order** regardless of which agent finished first:

**Header (always):**

```
_DB Review — <MODEL_TIER> (<FILE_COUNT> files, <ADDITIONS_COUNT>+ lines)_
```

Immediately after the header line, insert a severity summary table. Count occurrences of `CRITICAL`, `HIGH`, `MEDIUM`, `LOW` in each agent's output and fill the table:

```
| Area               | CRITICAL | HIGH | MEDIUM | LOW |
|--------------------|----------|------|--------|-----|
| Schema             | N        | N    | N      | N   |
| Query Review       | N        | N    | N      | N   |
| Query Architecture | N        | N    | N      | N   |
```

If an agent emitted "No relevant files found" or "No query patterns found", use `—` in its row and omit its section from the body.

**Sections (verbatim — do NOT summarize or reformat):**

1. `### Schema Review` — output from `@agents/db-schema-reviewer`
2. `### Query Review` — output from `@agents/db-query-reviewer`
3. `### Query Architecture` — output from `@agents/db-query-analyzer`

**Verdict:**

- `✅ APPROVED` — no CRITICAL or HIGH findings across all sections
- `⚠️ CHANGES REQUESTED` — one or more HIGH present
- `🚫 BLOCKED` — one or more CRITICAL present

**Footer:** (always at the end)

```
🤖 Generated with [Claude Code]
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
