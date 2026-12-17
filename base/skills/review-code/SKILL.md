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

## Phase 1 — Collect diff

Set `WORK_DIR` before collecting files:

```bash
WORK_DIR="${WORKTREE_DIR:-.}"   # pr-url: worktree path; git-diff/explicit: current dir
```

**`EXPLICIT_PATHS` non-empty** → `SOURCE=explicit`: collect the provided paths as `RAW_FILES`. Agents will `Read` these files directly. `BASE_REF` is not applicable.

**`EXPLICIT_PATHS` empty** → `SOURCE=git-diff`:

```bash
if [ -z "$BASE_REF" ]; then
  UPSTREAM=$(git rev-parse --abbrev-ref @{upstream} 2>/dev/null)
  BASE_REF="${UPSTREAM:-origin/HEAD}"
fi

RAW_FILES=$(git -C "$WORK_DIR" diff --name-only "${BASE_REF}..HEAD" 2>/dev/null \
  || git -C "$WORK_DIR" diff --name-only HEAD~5..HEAD 2>/dev/null)
DELETED_FILES=$(git -C "$WORK_DIR" diff --name-only --diff-filter=D "${BASE_REF}..HEAD" 2>/dev/null)
```

**Guard:** `RAW_FILES` empty → output `No changed files found — nothing to review.` and stop.

## Phase 1.1 — Noise-file pre-filter

Derive `FILES` and `SECURITY_FILES` from `RAW_FILES` before either list is used anywhere downstream (Phase 1.5 metadata, Phase 2 delegation). Evaluate every path in `RAW_FILES` against the rules below, in order, stopping at the first rule that matches:

1. **Migration exception** — path matches `**/migrations/**`, `**/migrate/**`, or filename `^[0-9]{3,}_.*\.(sql|py)$` → **keep** in both lists unconditionally; skip rules 2–4 even if it matches a generated-file marker.
2. **Minified/map match** — path ends with `.min.js`, `.min.css`, or `.map` → **drop** from both `FILES` and `SECURITY_FILES`.
3. **Generated-file match** — the first 5 lines of the diff hunk already collected for that path (hunk header/leading lines only — never fetch or read the full file for this check) contain a case-insensitive match for `@generated`, `DO NOT EDIT`, or `Code generated by` → **drop** from both `FILES` and `SECURITY_FILES`.
4. **Lockfile match** — basename exactly equals one of: `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `Cargo.lock`, `go.sum`, `poetry.lock`, `Pipfile.lock`, `composer.lock`, `Gemfile.lock` → **drop** from `FILES` only; **keep** in `SECURITY_FILES` (security-code-reviewer is exempt from the lockfile filter — every other filter above still applies to it).
5. **No rule matched** → keep the path in both `FILES` and `SECURITY_FILES`.

**`SOURCE=explicit`:** no diff hunk exists, so rule 3 is skipped (never read full files to work around it); rules 1, 2, 4 are path-only and still apply.

**All-noise guard:** if `FILES` is empty but `RAW_FILES` was not, do **not** stop — proceed normally. The five non-security agents self-skip on an empty `FILES`; `security-code-reviewer` still runs on `SECURITY_FILES` (e.g. a lockfile-only diff).

## Phase 1.5 — Compute metadata

```bash
FILE_COUNT=$(echo "$FILES" | grep -c .)
ADDITIONS_COUNT=0   # explicit paths have no base ref — line count is unavailable
if [ "$SOURCE" != "explicit" ]; then
  ADDITIONS_COUNT=$(git -C "$WORK_DIR" diff --shortstat "${BASE_REF}..HEAD" 2>/dev/null \
    | grep -oE '[0-9]+ insertion' | grep -oE '[0-9]+')
fi

# Normalize a non-numeric result (no match / unreadable diff) to 0.
[[ "$FILE_COUNT" =~ ^[0-9]+$ ]] || FILE_COUNT=0
[[ "$ADDITIONS_COUNT" =~ ^[0-9]+$ ]] || ADDITIONS_COUNT=0
```

**Guard:** `FILE_COUNT=0` and `SECURITY_FILES` also empty (everything noise-filtered from _both_ lists, or the diff unreadable) → output `No changes to review.` and stop — skip Phase 2.

`MODEL_TIER`: display name of the `model` pinned in the reviewer agents' frontmatter (all six share one pin).

**Terraform check** (only `SOURCE=pr-url`): if `FILES` contains `*.tf`, `*.tfvars`, or a `terraform/` directory, check PR comments for "terraform plan"; set `TERRAFORM_PLAN_MISSING=true` if absent.

**Large-PR confirmation gate** (`SOURCE ∈ {git-diff, pr-url}` only; never for `explicit`): if `FILE_COUNT > 100`, call `AskUserQuestion` (same convention as the picker above) — `Question: "<FILE_COUNT> files changed — continue with full diff-only review, or stop?"`, `Option 1: label="Continue"`, `Option 2: label="Stop"`. **"Stop"** → output `Review cancelled — no files were dispatched to reviewers.` and stop before Phase 2 (no report file, no agents). **"Continue"** → Phase 2.

## Phase 2 — Delegate (parallel — all relevant agents, up to 6, in one message)

All agents receive an identical base payload. From the changed files and project `CLAUDE.md` guidance, skip agents with nothing to review (e.g. no test framework, no infra changes). Launch all relevant agents in a single parallel message — do NOT wait between launches. Pass `REVIEW_CALIBRATION_PATH` = the absolute path of [review-calibration.md](../shared/review-calibration.md) (`${CLAUDE_SKILL_DIR}/../shared/review-calibration.md`); do not paste its text. If the file is missing, pass `REVIEW_CALIBRATION_PATH: unavailable`.

**Shared payload for every agent:**

```
FILES:                   <newline-separated changed file paths — name-only, noise-filtered per Phase 1.1 (lockfiles excluded)>
SECURITY_FILES:          <newline-separated changed file paths — noise-filtered per Phase 1.1, lockfiles retained; security-code-reviewer only>
DELETED_FILES:           <newline-separated deleted file paths — never `git diff` or `Read` these, regardless of SOURCE>
FILE_COUNT:              <N>
ADDITIONS_COUNT:         <N — from git diff --shortstat; 0 when SOURCE=explicit>
BASE_REF:                <e.g. origin/dev — omitted when SOURCE=explicit>
SOURCE:                  <git-diff|explicit|pr-url>
WORK_DIR:                <worktree path for pr-url; "." for git-diff; N/A for explicit>
PRIOR_REVIEW_FOUND:      <true|false>
PRIOR_FINDINGS_SUMMARY:  <one `file:line — severity — one-line description` entry per prior finding, computed once in pr-review-workflow.md — empty string when false>
POST_REVIEW_FILES:       <newline-separated file paths changed after the last review — empty string when false>
REVIEW_CALIBRATION_PATH: <absolute path to skills/shared/review-calibration.md, or "unavailable">
```

**Fetch rule (universal — every agent, no per-tier or per-agent branching):**

- `SOURCE ∈ {git-diff, pr-url}` → each agent fetches diff-only: `git -C WORK_DIR diff BASE_REF..HEAD -- <its domain files>` (skipping any path in `DELETED_FILES`); agents must NOT `Read` whole files.
- `SOURCE=explicit` → each agent `Read`s every file in its domain in full (skipping `DELETED_FILES`), exactly as before.

Agents (each receives the shared payload above):

- **`@agents/code-quality-reviewer`**
- **`@agents/documentation-accuracy-reviewer`**
- **`@agents/performance-reviewer`**
- **`@agents/security-code-reviewer`** — pass `SECURITY_FILES` as this agent's `FILES` value in place of the shared, lockfile-excluded `FILES` field; every other shared payload field is unchanged.
- **`@agents/test-coverage-reviewer`**
- **`@agents/infra-cicd-reviewer`**

**Completion criterion:** Every dispatched agent must return output; re-dispatch once any that returns empty or an error, unless there is nothing to review.

## Phase 2.75 — Cross-agent dedup

Once, after all dispatched agents return: group finding lines sharing the same `file` + (same `line`, or
within ±3) + the same root cause (both name the same defect on the same symbol/expression —
co-location alone never qualifies). Per group of 2+ lines from different agents, keep one — highest severity, most
detailed wording verbatim, original section — tagged ` — 🔒 Cross-validated by N reviewers (also:
<agent2>, <agent3>)`; drop the rest so counts don't double. Unmatched lines pass through unchanged. On a severity tie prefer the line without the `⚠️ Unverified` prefix; if every line in a group is Unverified, tag only Unverified.

## Final output

Collect all agent outputs, post-dedup per Phase 2.75, and assemble the report in this fixed order (each verbatim from its agent):

1. `### Code Quality` — `@agents/code-quality-reviewer`
2. `### Documentation` — `@agents/documentation-accuracy-reviewer`
3. `### Performance` — `@agents/performance-reviewer`
4. `### Security` — `@agents/security-code-reviewer`
5. `### Test Coverage` — `@agents/test-coverage-reviewer`
6. `### Infrastructure & CI/CD` — `@agents/infra-cicd-reviewer`

Do NOT summarize or reformat agent output — verbatim, aside from Phase 2.75's merges/drops.

**Header (always; omit `, <ADDITIONS_COUNT>+ lines` when `SOURCE=explicit`):**

```
_Reviewed by <MODEL_TIER> (<FILE_COUNT> files, <ADDITIONS_COUNT>+ lines)_
```

**Severity summary table** (immediately after header):

```
| Area                   | CRITICAL | HIGH | MEDIUM | LOW |
|------------------------|----------|------|--------|-----|
| Code Quality           | N        | N    | N      | N   |
| Documentation          | N        | N    | N      | N   |
| Performance            | N        | N    | N      | N   |
| Security               | N        | N    | N      | N   |
| Test Coverage          | N        | N    | N      | N   |
| Infrastructure & CI/CD | N        | N    | N      | N   |
```

Count occurrences of `CRITICAL`, `HIGH`, `MEDIUM`, `LOW` in each section **after Phase 2.75 dedup** — a cross-validated finding counts once, not once per contributing agent.

**Omit rules** (apply to both table rows and body sections):

- Omit **Test Coverage** if the agent output starts with `No test` (skip sentinel). Use `—` for its table row.
- Omit **Infrastructure & CI/CD** if the agent output contains `No infrastructure or CI/CD files changed`. Use `—` for its table row.
- An agent skipped in Phase 2 is treated like its skip sentinel: omit its section, `—` in its table row.

**Verdict** (immediately after table):

- `✅ APPROVED` — no CRITICAL, HIGH, or MEDIUM findings across all sections (LOW-only or none)
- `⚠️ CHANGES REQUESTED` — no CRITICAL, but one or more HIGH or MEDIUM present
- `🚫 BLOCKED` — one or more CRITICAL present

`⚠️ Unverified` findings are capped at LOW, so they never move the verdict.

Sections are in the order above, each sorted CRITICAL → HIGH → MEDIUM → LOW (agents already do this; preserve it).

**Footer:** (always at the end)

```
🤖 Generated with [Claude Code]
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
