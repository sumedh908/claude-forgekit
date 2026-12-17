---
description: >
  Fetches review comments on a GitHub PR, triages them by impact, addresses the
  actionable ones file-by-file, runs auto-detected linters, and presents a
  ready-to-commit summary.
  Triggers on: "address PR comments", "fix review feedback", "respond to review",
  "apply reviewer suggestions", "resolve PR comments".
  Do NOT invoke for: automated/CI pipelines or non-interactive agent contexts;
  general code review without existing comments (use /forgekit:review-code);
  creating or updating a PR (use /pull-request).
argument-hint: '[<PR-number-or-URL>]'
allowed-tools:
  - Bash
  - Read
  - Edit
  - Agent
  - AskUserQuestion
model: claude-haiku-5-5
---

# Address PR Comments

Review and address code review comments on a GitHub Pull Request.

## Arguments

- `$ARGUMENTS` - Optional: GitHub PR URL or PR number. If omitted, auto-detect from current branch.

## Step 1: Find the PR

If `$ARGUMENTS` is provided, use it directly:

- Full URL (e.g., `https://github.com/<owner>/<repo>/pull/123`) → extract PR number
- PR number (e.g., `123`) → use as-is

If no argument provided, auto-detect:

```bash
gh pr view --json number,url,title,headRefName 2>/dev/null
```

If no PR is found for the current branch, tell the user and stop.

## Step 2: Fetch PR details and review comments

Run these in parallel:

```bash
# Get PR metadata
gh pr view {PR_NUMBER} --json title,body,headRefName,baseRefName,state,url

# Get all review comments (threaded code comments from reviews)
gh api repos/{owner}/{repo}/pulls/{PR_NUMBER}/comments --paginate

# Get issue-level comments (general PR comments, not inline)
gh api repos/{owner}/{repo}/issues/{PR_NUMBER}/comments --paginate

# Get the PR diff to understand what changed
gh pr diff {PR_NUMBER}
```

## Step 3: Identify the latest review block

Review comments often come in batches (a reviewer submits a review with multiple comments at once). Focus on the **most recent batch** of comments:

1. Sort comments by `created_at` descending
2. Group comments that were submitted as part of the same review (same `pull_request_review_id`)
3. The latest review block = all comments sharing the most recent `pull_request_review_id`
4. Also include any standalone comments posted after the last review block

Show the user a summary:

```
PR #{number}: {title}
Branch: {headRefName} → {baseRefName}
Latest review by: {reviewer}

Found {N} comments in latest review:
1. [{file}:{line}] {first ~80 chars of comment}
2. [{file}:{line}] {first ~80 chars of comment}
...
```

## Step 4: Triage comments

For each comment in the latest review block, evaluate whether it should be addressed:

**Worth addressing (act on these):**

- Bug fixes or correctness issues
- Security concerns
- Missing error handling that could cause runtime failures
- Naming/clarity improvements that genuinely help readability
- Requested changes that align with codebase conventions (CLAUDE.md rules, design system tokens, etc.)
- Performance issues with real impact

**Likely not worth addressing (flag but skip):**

- Purely stylistic preferences with no clear convention backing them
- "Nit" comments the reviewer themselves marked as optional
- Suggestions that would require large refactors unrelated to the PR's purpose
- Comments on code that wasn't changed in this PR (unless it's a bug)
- Questions that just need a reply, not a code change

Present the triage to the user:

```
## Will address:
1. [{file}:{line}] {summary} — {reason}
2. [{file}:{line}] {summary} — {reason}

## Skipping (not worth a code change):
3. [{file}:{line}] {summary} — {reason for skipping}

## Needs clarification:
4. [{file}:{line}] {summary} — {what's unclear}
```

Ask the user: **"Does this triage look right? Any changes before I start?"**

## Step 5: Address the comments

For each comment marked "will address":

1. Read the relevant file(s) and understand the surrounding context.
2. **Simple change** (rename a variable, fix a typo, add a null check, swap a value): apply the edit directly.
3. **Non-trivial change** (new function, refactor, new module, significant logic): invoke `/forgekit:code-gen` with the comment text as context, e.g.:
   > `/forgekit:code-gen Extract the validation logic at auth/validator.ts:42 into a reusable helper — per PR comment: "this should be extracted"`
   > If `/forgekit:code-gen` is not installed, describe the required change in text and flag it clearly as **NEEDS MANUAL IMPLEMENTATION**.
4. After each change, briefly confirm what was changed.

Work through comments file-by-file to minimize context switching.

After all changes are made, proceed to lint verification.

## Step 6: Lint verification

After making changes, probe the project for available lint tooling and run linters only on file types that changed in the PR.

**Detection — run these checks to discover what's available:**

```bash
# JS/TS: does the project expose a lint script?
[ -f package.json ] && grep -q '"lint"' package.json && echo "HAS_LINT_SCRIPT=true"
# JS/TS: which linter is installed as a dependency?
[ -f package.json ] && grep -qE '"eslint"' package.json && echo "LINTER=eslint"
[ -f package.json ] && grep -qE '"@biomejs/biome"' package.json && echo "LINTER=biome"

# Python: which tool is available?
command -v ruff   >/dev/null 2>&1 && echo "PY_LINTER=ruff"
command -v flake8 >/dev/null 2>&1 && echo "PY_LINTER=flake8"
command -v mypy   >/dev/null 2>&1 && echo "PY_TYPE=mypy"
command -v pyright >/dev/null 2>&1 && echo "PY_TYPE=pyright"
```

**Run linters only for file types present in the PR diff:**

### TypeScript / JavaScript (if `.ts`, `.tsx`, `.js`, `.jsx` files changed)

If `HAS_LINT_SCRIPT`: use the project's own lint script — this respects its exact config:

```bash
# npm / yarn / pnpm — whichever lock file is present
npm run lint   # or: yarn lint / pnpm lint
```

If no lint script but a linter binary is present, invoke it directly on changed files:

```bash
npx eslint {changed_ts_js_files}     # ESLint
# or: npx biome check {changed_ts_js_files}   # Biome
```

If neither is available, skip and note "JS/TS linter not detected" in the summary.

### Python (if `.py` files changed)

Use whichever tool is installed — do not assume a specific runner (`uv`, `pipx`, etc.):

```bash
ruff check {changed_py_files}          # linting (preferred)
ruff format --check {changed_py_files} # format check only (don't auto-fix)
# or: flake8 {changed_py_files}        # fallback if ruff not present

pyright {changed_py_files}             # type checking
# or: mypy {changed_py_files}          # fallback if pyright not present
```

### Go (if `.go` files changed)

```bash
go vet ./...
```

### Terraform (if `.tf` files changed)

```bash
terraform fmt -check -recursive {changed_tf_directories}
cd {tf_environment_dir} && terraform validate
```

**If lint errors are found:**

1. Fix automatically where possible (`eslint --fix`, `ruff check --fix`, `terraform fmt`)
2. For errors that can't be auto-fixed, make the manual fix
3. Re-run to confirm
4. Include fixes in the Step 7 summary

Show the lint results:

```
## Lint verification:
- TypeScript/JS (<tool>): {PASS / N issues found and fixed / SKIPPED — not detected}
- Python (<tool>): {PASS / N issues found and fixed / SKIPPED — not detected}
- Go (go vet): {PASS / issues found}
- Terraform (fmt): {PASS / N issues found and fixed}
```

Only show rows for file types that were actually changed.

## Step 7: Summary

After all changes and lint fixes are made, show:

```
## Changes made:
- {file}: {what changed}
- {file}: {what changed}

## Lint fixes (if any):
- {file}: {what was fixed}

## Skipped (as agreed):
- {file}:{line}: {comment summary}

## Ready to commit?
```

## Step 8: Stage and commit

Do NOT commit or push directly. Instead, tell the user:

```
Changes are ready. Run /pull-request to stage, squash, push with --force-with-lease, and update the PR description.
```

**Do not create a separate "address review feedback" commit.** The goal is one squashed commit per PR — `/pull-request` handles the amend-and-force-push.

## Notes

- Always read files before editing them
- Respect existing code style and CLAUDE.md conventions
- If a comment requires a change outside the PR's scope, flag it rather than making it
- If you disagree with a comment, explain why to the user rather than silently skipping it
- For comments that just need a reply (questions, acknowledgments), suggest what to reply but don't make code changes
