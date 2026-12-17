# PR-URL Workflow

Reference for `review-code`, `db-review`, and `clean-code-audit` when `SOURCE=pr-url`. Follow in order: Tool Detection (always, regardless of `SOURCE`), then — when `SOURCE=pr-url` — Worktree Setup and Prior Review Deduplication, before Phase 1. After the final report is saved, follow Post-Review Steps.

---

## Tool Detection (Pre-Phase 0)

Run once at start, regardless of `SOURCE`. Flags are used only when `SOURCE=pr-url` and `PROVIDER=github`.

```bash
gh auth status 2>/dev/null && GH_CLI_AVAILABLE=true || GH_CLI_AVAILABLE=false
```

Use `ToolSearch` with query `"github pull_request"`. If any result name contains `github`, set:

- `GITHUB_MCP_AVAILABLE=true`, `GITHUB_MCP_GET_PR`, `GITHUB_MCP_LIST_COMMENTS`, `GITHUB_MCP_CREATE_COMMENT`

Otherwise `GITHUB_MCP_AVAILABLE=false`.

**Tool priority:** gh CLI → GitHub MCP → AskUserQuestion/skip.

---

## Worktree Setup (Phase 0.5)

### Step 1 — Detect provider and PR number

```bash
if echo "$PR_URL" | grep -qE '/pull/[0-9]+'; then
  PROVIDER=github; PR_NUM=$(echo "$PR_URL" | grep -oE '[0-9]+$'); FETCH_REFSPEC="pull/${PR_NUM}/head"
elif echo "$PR_URL" | grep -qE '/-/merge_requests/[0-9]+'; then
  PROVIDER=gitlab; PR_NUM=$(echo "$PR_URL" | grep -oE '[0-9]+$'); FETCH_REFSPEC="merge-requests/${PR_NUM}/head"
elif echo "$PR_URL" | grep -qE '/pull-requests/[0-9]+'; then
  PROVIDER=bitbucket; PR_NUM=$(echo "$PR_URL" | grep -oE '[0-9]+$'); FETCH_REFSPEC="refs/pull-requests/${PR_NUM}/from"
fi
BRANCH_NAME="forgekit-pr-${PR_NUM}"
WORKTREE_DIR="$(git rev-parse --git-dir)/project-worktrees/${BRANCH_NAME}"
```

### Step 2 — Resolve base branch

- **GitHub:** gh CLI → `gh pr view "$PR_NUM" --json baseRefName --jq '.baseRefName'`; else GitHub MCP `$GITHUB_MCP_GET_PR`
- **GitLab:** `glab mr view "$PR_NUM" --output json | jq -r '.target_branch'`
- **Bitbucket / fallback:** `AskUserQuestion` — "What branch is this PR targeting?"

If `BASE_BRANCH` still empty after user prompt, abort: `ERROR: Cannot proceed without a known base branch.`

```bash
git fetch origin "$BASE_BRANCH"; BASE_REF="origin/${BASE_BRANCH}"
```

### Step 3 — Fetch and create worktree

**Step 3a — Guard against a stale or concurrent worktree**

```bash
if [ -d "$WORKTREE_DIR" ] || git rev-parse --verify --quiet "$BRANCH_NAME" >/dev/null; then
  EXISTING_WORKTREE=true
else
  EXISTING_WORKTREE=false
fi
```

If `EXISTING_WORKTREE=true`, call `AskUserQuestion` — this state means either a prior review of this same PR was interrupted before Cleanup ran, or another review of this same PR is running right now, and only the user can tell which:

```
Question: "A worktree/branch for PR #${PR_NUM} already exists (forgekit-pr-${PR_NUM}) — either left over from an interrupted review, or another review of this same PR may be running right now. Clean it up and continue?"
Option 1: label="Yes, clean up and continue"  description="Remove the existing worktree/branch and start fresh — safe only if no other review of this PR is currently running"
Option 2: label="No, abort"                    description="Stop here — check whether another review of this PR is in progress before retrying"
```

- **"Yes, clean up and continue"**:
  ```bash
  git worktree remove "$WORKTREE_DIR" --force 2>/dev/null
  git branch -D "$BRANCH_NAME" 2>/dev/null
  ```
  Proceed to Step 3b.
- **"No, abort"**: output `ERROR: Aborted — a worktree/branch for PR ${PR_NUM} already exists. Resolve manually or wait for the other review to finish.` and stop — do not proceed to Phase 1.

**Step 3b — Fetch and create**

```bash
git fetch origin "${FETCH_REFSPEC}:${BRANCH_NAME}"
git worktree add "$WORKTREE_DIR" "$BRANCH_NAME"
```

On failure: `ERROR: Could not set up worktree for PR ${PR_NUM}.`

Set `WORKTREE_DIR` as the `WORK_DIR` for this run — agents prefix git commands with `git -C "$WORK_DIR" ...`.

---

## Prior Review Deduplication (Phase 0.75)

### Step 1 — Fetch PR comments

```bash
COMMENTS_JSON=$(gh pr view "$PR_NUM" --json comments 2>/dev/null)
```

If gh CLI unavailable and `GITHUB_MCP_AVAILABLE=true`: use `$GITHUB_MCP_LIST_COMMENTS` to fetch all PR comments.

If both fail → `PRIOR_REVIEW_FOUND=false`, return to Phase 1.

### Step 2 — Identify the most recent forgekit review comment

Scan each comment body in `COMMENTS_JSON` for the exact string `Generated with [Claude Code]`, or comments that look like a code review report.

- **None found** → `PRIOR_REVIEW_FOUND=false`, return to Phase 1.
- **One or more found** → take the one with the latest `createdAt`. Set:
  - `PRIOR_REVIEW_FOUND=true`
  - `LAST_REVIEW_AT=<createdAt of that comment>`
  - `PRIOR_FINDINGS_RAW=<full body of that comment, verbatim>`

### Step 2.5 — Summarize into `PRIOR_FINDINGS_SUMMARY`

Computed once here, regardless of how many agents consume it downstream. `review-code`'s Phase 2 passes this single summary to all 6 agents in place of a `PRIOR_FINDINGS_RAW` copy per agent. `PRIOR_FINDINGS_RAW` itself is unchanged and still available — `db-review`'s three DB agents continue to read it directly.

Skip this step entirely when `PRIOR_REVIEW_FOUND=false` — leave `PRIOR_FINDINGS_SUMMARY` empty/unset, matching today's first-pass-review behavior.

For each line in `PRIOR_FINDINGS_RAW` that looks like a finding entry (a bullet point or a line starting with a file path):

- **Matches** `<path>/<file>.<ext>:<digits> — (CRITICAL|HIGH|MEDIUM|LOW) — <description>` → emit one line: `<path>/<file>.<ext>:<digits> — <SEVERITY> — <description>`, with `<description>` collapsed to a single line (strip embedded newlines/markdown).
- **Does not match** (freeform or malformed finding line) → emit the line truncated to its first ~120 characters, unchanged otherwise. Never drop it silently — agents still need to know something was previously flagged there even when it can't be cleanly parsed.

Join every emitted line, one finding per line, into `PRIOR_FINDINGS_SUMMARY`.

### Step 3 — Extract reviewed file paths

**Finding-line pattern** — defaults to the severity-tagged shape `<path>/<file>.<ext>:<digits> — (CRITICAL|HIGH|MEDIUM|LOW) — <description>` (Step 2.5's shape); `review-code` and `db-review` use this default unchanged. A consumer without severity-tagged findings declares its own pattern instead — e.g. `clean-code-audit` uses `<path>/<file>.<ext>:<digits> — \[CATEGORY\]`.

- **Step 2.5 ran** (default pattern, consumer uses `PRIOR_FINDINGS_SUMMARY`): reuse its already-matched structured entries — do not re-parse `PRIOR_FINDINGS_RAW` from scratch with a second copy of the pattern.
- **Step 2.5 was skipped** (consumer reads `PRIOR_FINDINGS_RAW` directly, e.g. `db-review`, `clean-code-audit`): match each line of `PRIOR_FINDINGS_RAW` against the consumer's own finding-line pattern directly.

Either way, take the file path part of each match (everything before `:<digits>`). Deduplicate. Store as `PRIOR_FINDING_FILES` (newline-separated).

If `PRIOR_FINDING_FILES` is empty → `PRIOR_REVIEW_FOUND=false`, return to Phase 1.

### Step 4 — Identify commits pushed after the last review

```bash
POST_REVIEW_COMMITS=$(gh pr view "$PR_NUM" --json commits \
  --jq "[.commits[] | select(.committedDate > \"$LAST_REVIEW_AT\") | .oid] | join(\" \")" 2>/dev/null)
```

If `POST_REVIEW_COMMITS` is empty: `POST_REVIEW_FILES=""` — nothing changed since the prior review; all prior findings remain unresolved and review the diff.

### Step 5 — Files changed in post-review commits

```bash
FIRST_NEW=$(echo "$POST_REVIEW_COMMITS" | awk '{print $1}')
POST_REVIEW_FILES=$(git diff --name-only "${FIRST_NEW}^1..HEAD" 2>/dev/null \
  || git diff --name-only "${FIRST_NEW}..HEAD" 2>/dev/null)
```

---

## Post-Review Steps

Run after `$REPORT_FILE` is saved. § Mark PR review state uses `VERDICT` (the ✅/⚠️/🚫 line) and the severity summary table, both already assembled in `SKILL.md`'s Final output for consumers that have them — no extra plumbing needed, same run.

### Post as PR comment

Call `AskUserQuestion` with:

```
Question: "Post this review as a comment on PR #${PR_NUM}?"
Option 1: label="Yes, post it"   description="Add the review as a GitHub PR comment now"
Option 2: label="No, skip"       description="Keep the report local only"
```

If the user chooses **"Yes, post it"**:

```bash
gh pr comment "$PR_NUM" --body-file "$REPORT_FILE"
```

Either way, continue to the next section — § Mark PR review state only runs for the "Yes" branch, but § Add yourself as reviewer always runs.

### Add yourself as reviewer

Skip this section if the user is already added as the reviewer and if author or assignee.
Always ask, regardless of the answer above:

```
Question: "Add yourself as a reviewer on PR #${PR_NUM}?"
Option 1: label="Yes" description="Request your own review on this PR"
Option 2: label="No"  description="Skip — don't modify reviewers"
```

If **"Yes"**:

```bash
CURRENT_USER=$(gh api user --jq '.login' 2>/dev/null)
gh pr edit "$PR_NUM" --add-reviewer "$CURRENT_USER" 2>/dev/null \
  || echo "⚠️ Could not add reviewer (you may be the PR author, or lack permission)."
```

GitHub rejects requesting review from the PR author — the fallback message covers that expected case.

### Mark PR review state

Skip this entire subsection for consumers whose report has no CRITICAL/HIGH/MEDIUM/LOW severity summary table (e.g. `clean-code-audit`) — there is nothing to sum.

Only runs when the user chose **"Yes, post it"** above.

Sum `CRITICAL + HIGH + MEDIUM` across all rows of the severity summary table → `BLOCKING_COUNT`. This is intentionally broader than the report's own APPROVED/CHANGES REQUESTED/BLOCKED verdict banner (CRITICAL/HIGH only, unchanged) — this GitHub-side action also treats MEDIUM findings as blocking.

If `BLOCKING_COUNT > 0`:

```bash
gh pr review "$PR_NUM" --request-changes --body "$(printf '%s\n\nFull findings posted above.' "$VERDICT")"
```

If `BLOCKING_COUNT == 0`: leave the PR review state untouched.

### Cleanup

Always run after the post-comment prompt, regardless of errors:

```bash
git worktree remove "$WORKTREE_DIR" --force
git branch -D "$BRANCH_NAME"
```
