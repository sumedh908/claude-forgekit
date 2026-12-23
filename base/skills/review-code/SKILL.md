---
name: forgekit:review-code
description: >
  Invoke when the user asks to review code, a pull request, a diff, or a set of files for
  correctness, security, performance, or maintainability. Has a full multi-agent mode (default)
  and a lite single-reviewer mode that reports only real bugs.
  Triggers on: "review this PR", "review my code", "check this for issues", "code review",
  "look at this diff", "lite review", "quick review", "check this for bugs", or when the user
  pastes or points to a set of changed files.
  Do NOT invoke for: style-only reviews (use clean-code-audit), explaining what code does
  (use explain-code), debugging a specific failure (use debug-mode), or schema-only DB reviews
  (use db-review).
effort: medium
argument-hint: '[lite] [PR link, files or current changes]'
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

## Mode

`MODE=lite` when the first argument is `lite` (remove it before parsing the rest) or the user asked for a lite or quick review or only for bugs; otherwise `MODE=full`. In lite mode, no remaining arguments means the current branch — do not ask.

## FIRST: Check for arguments

**If `MODE=full` and `$0` is empty**, call `AskUserQuestion` immediately before anything else:

```
Question: "What would you like to review?"
Option 1: label="A pull request"       description="Fetch a PR by URL and review its full diff"
Option 2: label="Files or directories" description="Review specific paths in the working tree"
Option 3: label="Current branch"       description="Review all changes on this branch vs origin"
```

- **"A pull request"** → ask `"Please paste the PR URL:"`, treat reply as `$0`, re-enter Phase 0.
- **"Files or directories"** → ask `"Enter the paths to review (space-separated):"`, treat reply as `$0`, re-enter Phase 0.
- **"Current branch"** → force `SOURCE=git-diff`, proceed to Phase 1.

**Completion criterion:** `SOURCE` must be set before Phase 1 begins. If it cannot be determined from the user reply, ask again.

## Role

Orchestrator only: never analyze code inline. Every finding comes verbatim from a subagent; the only permitted changes are Phase 2.75 merges/drops.

## Phase 0 — Parse arguments

- Any token matching `^https?://` → `SOURCE=pr-url`, `PR_URL=<token>`
- Remaining tokens → `EXPLICIT_PATHS`
- Re-entry with `SOURCE` already set → proceed to Phase 1

When `SOURCE=pr-url`, `EXPLICIT_PATHS` is ignored.

## Phase 0.5 / 0.75 — PR-URL setup (only when `SOURCE=pr-url`)

Follow [pr-review-workflow.md](../shared/pr-review-workflow.md) in full — Worktree Setup then Prior Review Deduplication — before Phase 1. Both sections are required; skip neither.

## Lite mode (only when `MODE=lite`)

For `SOURCE=pr-url`, keep it and set `WORK_DIR` to `WORKTREE_DIR`. Otherwise set `WORK_DIR=.`, and `SOURCE=explicit` when paths were given or `git-diff` when nothing was. Dispatch `@agents/lite-reviewer` with only `SOURCE`, `EXPLICIT_PATHS`, `BASE_REF`, `WORK_DIR`, `PRIOR_REVIEW_FOUND`, `PRIOR_FINDINGS_SUMMARY` and `POST_REVIEW_FILES`. Print its report verbatim; when `SOURCE=git-diff` was assumed, say so. Re-dispatch once if it returns empty or an error. For `SOURCE=pr-url`, run [pr-review-workflow.md](../shared/pr-review-workflow.md) § Cleanup (always, even on errors); lite mode never posts PR comments or changes reviewers. End with: **Next step:** Run `/forgekit:task-planner` to turn these findings into a prioritised implementation plan. Then skip every later phase.

## Phase 1 — Scope

The agents find their own files and diffs. Collect only what you need to choose agents and write the header.

**Paths** (`EXPLICIT_PATHS` non-empty) → `SOURCE=explicit`. Resolve them with Glob; there is no base and no line count. Nothing matches → output `No files found — nothing to review.` and stop.

**Current branch** (`SOURCE=git-diff`): set `WORK_DIR` to the repository root and resolve the base once, so that every agent reviews the same range. For a pull request, `WORK_DIR` is `WORKTREE_DIR` and `BASE_REF` is already set.

```bash
WORK_DIR="${WORKTREE_DIR:-$(git rev-parse --show-toplevel)}"
if [ -z "$BASE_REF" ]; then
  BASE_REF=$(git rev-parse --abbrev-ref @{upstream} 2>/dev/null) || BASE_REF=origin/HEAD
fi
git -C "$WORK_DIR" diff --name-only "$BASE_REF...HEAD"
git -C "$WORK_DIR" diff --shortstat "$BASE_REF...HEAD"
```

If the command fails because the base does not exist, ask the user which branch to compare with. No files → output `No changed files found — nothing to review.` and stop.

Take `FILE_COUNT` and `ADDITIONS_COUNT` from that output. `MODEL_TIER` is the display name of the `model` pinned in the reviewer agents' frontmatter (all six share one pin).

**Large-change question** (never for `SOURCE=explicit`): if `FILE_COUNT > 100`, call `AskUserQuestion` — `Question: "<FILE_COUNT> files changed — continue with the full review, or stop?"`, `Option 1: label="Continue"`, `Option 2: label="Stop"`. **"Stop"** → clean up the worktree if there is one ([pr-review-workflow.md](../shared/pr-review-workflow.md) § Cleanup), output `Review cancelled — no agents were started.` and stop.

## Phase 2 — Delegate (parallel, all relevant agents in one message)

From the file names, leave out agents that clearly have nothing to review, such as infrastructure when no such file changed. If in doubt, start the agent: it checks its own area first and stops early.

- **`@agents/code-quality-reviewer`**
- **`@agents/documentation-accuracy-reviewer`**
- **`@agents/performance-reviewer`**
- **`@agents/security-code-reviewer`**
- **`@agents/test-coverage-reviewer`**
- **`@agents/infra-cicd-reviewer`**

Brief them and check their replies as in [review-report.md](../shared/review-report.md). Do not wait between launches.

**Completion criterion:** every agent you started has a valid reply, or failed twice.

## Phase 2.75 — Cross-agent dedup

Once, after all dispatched agents return: group finding lines sharing the same `file` + (same `line`, or
within ±3) + the same root cause (both name the same defect on the same symbol/expression —
co-location alone never qualifies). Per group of 2+ lines from different agents, keep one — highest severity, most
detailed wording verbatim, original section — tagged ` — 🔒 Cross-validated by N reviewers (also:
<agent2>, <agent3>)`; drop the rest so counts don't double. Unmatched lines pass through unchanged. On a severity tie prefer the line without the `⚠️ Unverified` prefix; if every line in a group is Unverified, tag only Unverified.

## Final output

Combine the reports as in [review-report.md](../shared/review-report.md), with these areas in this order: Code Quality, Documentation, Performance, Security, Test Coverage, Infrastructure & CI/CD. Fill the table with the counts **after Phase 2.75**, so a cross-validated finding counts once.

**Header** (omit `, <ADDITIONS_COUNT>+ lines` when `SOURCE=explicit`):

```
_Reviewed by <MODEL_TIER> (<FILE_COUNT> files, <ADDITIONS_COUNT>+ lines)_
```

**Save report (ask first):** present the report inline, then call `AskUserQuestion` — `Question: "Save this report to docs/reviews/?"`, `Option 1: label="Yes, save"`, `Option 2: label="No, inline only"`.

- **"Yes, save"** →

  ```bash
  mkdir -p docs/reviews
  TIMESTAMP=$(date +%Y%m%d-%H%M%S)
  REPORT_FILE="docs/reviews/code-review-${TIMESTAMP}.md"
  printf '%s' "$ASSEMBLED_REPORT" > "$REPORT_FILE"
  ```

  Display: `Report saved to: $REPORT_FILE`

- **"No, inline only"** → write nothing, except `SOURCE=pr-url`: Post-Review Steps need a file, so use `REPORT_FILE=$(mktemp)` and `rm -f "$REPORT_FILE"` after Cleanup.

**PR post-comment and cleanup** (only `SOURCE=pr-url`): follow [pr-review-workflow.md](../shared/pr-review-workflow.md) § Post-Review Steps.

---

## Interactive session

Remain active for follow-up after output. The user may drill into findings, request fixes, filter by severity, or ask about patterns. Answer using only collected findings and diff context — do not re-run the review unless explicitly asked. End when user says "done", "exit", "close", "thanks", or equivalent.

Suggest: **Next step:** Run `/forgekit:task-planner` to turn these findings into a prioritised implementation plan.
