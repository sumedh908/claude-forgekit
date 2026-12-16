---
description: >
  Send the current branch up as a pull request — requires a JIRA/issue ID in the
  subject line (asks if missing), stages uncommitted changes, commits with a
  conventional message informed by the CHANGELOG and the diff, pushes with
  --force-with-lease, then creates or updates the PR on GitHub. Detects commits
  already pushed and never amends them. Never rebases, never squashes, never
  resets. Stops on any error and asks the user before proceeding.
  Triggers on: "create a PR", "open a pull request", "send up my changes",
  "push this branch", "update the PR", "squash and push".
  Do NOT invoke for: automated/CI pipelines or non-interactive agent contexts;
  code review of an existing PR (use /forgekit:code-review); addressing PR
  comments (use /address-pr-comments).
argument-hint: '[issue-id] [commit message hint]'
allowed-tools:
  - Bash
  - Read
  - AskUserQuestion
model: claude-haiku-5-5
---

Send up the current work as a pull request. Expects to be run from a feature branch.

## Step 1: Assess current state

Run these checks in parallel:

- `git branch --show-current` — what branch are we on?
- `git status --short` — any uncommitted changes?
- `gh pr list --head $(git branch --show-current) --json number,url,title,state,baseRefName` — does a PR already exist, and what is its base branch?
- `git rev-parse --abbrev-ref --symbolic-full-name @{u}` — does the branch have an upstream (has it been pushed)?

Determine the **base branch** (`BASE`):

- If a PR exists: use its `baseRefName`
- Otherwise: use the upstream tracking branch (`git rev-parse --abbrev-ref --symbolic-full-name @{u} | sed 's|origin/||'`), falling back to `main`

```bash
git log "origin/$BASE"..HEAD --oneline   # all commits ahead of base
git diff "origin/$BASE"...HEAD --stat    # full scope of changes vs base
git log @{u}..HEAD --oneline             # UNPUSHED commits (skip if no upstream — then all are unpushed)
```

Classify the commits ahead of base: **pushed** = ahead of base but not in `@{u}..HEAD`; **unpushed** = in `@{u}..HEAD` (or all of them when there is no upstream). Report the split to the user as `<N> pushed, <M> unpushed, <K> uncommitted files`.

**If on the base branch itself** (e.g. `main`, `dev`, `release`): Stop. You must be on a feature branch. Switch to a feature branch and try again. Do not proceed.

**If no changes exist** (nothing uncommitted AND 0 commits ahead of base): Tell the user there's nothing to send up.

## Step 2: Resolve the issue ID (required)

The subject line must carry a JIRA key (`[A-Z][A-Z0-9]+-\d+`, e.g. `PROJ-123`) or GitHub issue (`#123`). Look, in order, at: `$ARGUMENTS`, the branch name, the existing PR title, and the subjects of commits ahead of base. Use the first match.

If none is found, **ask the user**. Use AskUserQuestion:

- Question: "No JIRA/issue ID found in the arguments, branch name, PR title, or commits. What is the ID for the subject line?"
- Options: Enter issue ID / No issue exists

Do not continue without an ID or an explicit "No issue exists" answer. In the latter case, omit the ID from the subject.

## Step 3: Build the commit message and PR context

Study **both** sources, then reconcile them:

- `CHANGELOG.md` — if present, read its `[Unreleased]` section (intent: what the author says changed and why)
- The diff — `git diff HEAD` for uncommitted work and `git diff "origin/$BASE"...HEAD` for the whole branch (fact: what actually changed)

Flag mismatches: a code change with no changelog entry, or an entry with no matching change. Surface these in the confirmation prompts rather than silently proceeding.

Write a conventional commit subject with the ID: `<type>: <ID> <summary>` (e.g. `feat: PROJ-123 add login rate limit`; types: `feat`, `fix`, `chore`, `refactor`, etc.). It must work as the PR title. Keep the body brief. Use the remaining `$ARGUMENTS` as a hint for the summary.

If there are no uncommitted changes, there is nothing to commit — skip to Step 7 and reuse the existing commits (and the existing PR title if one exists, adding the ID if missing).

## Step 4: Confirm staging

Show the user the list of files that will be staged (output of `git status --short`).

**Ask the user to confirm before staging.** Use AskUserQuestion:

- Question: "The files above will be staged with `git add -A`. Confirm to proceed, or tell me which files to exclude."
- Options: Confirm / Exclude files / Cancel

Do NOT run `git add` until the user confirms.

If the user wants to exclude files, ask which files to skip and use explicit `git add <file>` calls for the rest.

Then run `git add -A` (or the selective add the user approved).

## Step 5: Confirm commit message

**Goal: a well-described commit; never rewrite history that is already pushed.**

Decide new commit vs amend from the Step 1 classification:

- **Default: create a new commit.**
- **Amend** only when exactly 1 commit is ahead of base, it is **unpushed**, and the user is just updating it. Never amend a pushed commit — make a new commit instead.

Show the user:

- The proposed commit message (with ID)
- Summary: number of files changed, insertions/deletions
- The pushed/unpushed split and whether this will be a new commit or an amend
- Any CHANGELOG-vs-diff mismatches from Step 3

**Ask the user to confirm before committing.** Use AskUserQuestion:

- Question: "Confirm the commit message above, or provide a revised message."
- Options: Confirm / Revise message / Cancel

Do NOT run `git commit` until the user confirms.

## Step 6: Commit

Run `git commit -m "..."` with the confirmed message.

**If the commit fails (exit code ≠ 0):**

- Print the full error output
- **Stop immediately. Do NOT run any cleanup commands.**
- Ask the user: "The commit failed with the error above. Fix the issues and re-run `/pull-request`, or tell me how to proceed."
- NEVER run `git reset --hard`, `git reset --soft`, `git stash drop`, `git clean`, or any state-modifying command after a failure

## Step 7: Push

Run:

```bash
git push --force-with-lease -u origin HEAD
```

**If the push fails (exit code ≠ 0):**

- Print the full error output
- **Stop immediately.**
- Ask the user how to proceed. Do NOT attempt any automatic resolution.

## Step 8: Confirm PR creation or update

Read `git diff "origin/$BASE"...HEAD` to understand the actual code changes (not just filenames), and cross-check against the `[Unreleased]` CHANGELOG entries from Step 3.

Build the PR body:

```
## Summary
<2-5 bullets: WHAT changed and WHY (use the CHANGELOG for the why, the diff for the what)>

## Related issue
<ID — e.g. "Jira: PROJ-123" or "Closes #123"; omit only if the user said no issue exists>

## Changes
<grouped by area — e.g., "Backend", "Frontend", "Config">

## Test plan
<how to verify — manual steps, automated tests, things to watch for>
```

If the CHANGELOG has no entry for the change, add a line under Changes: "⚠ CHANGELOG.md not updated for this change."

**Ask the user to confirm before creating or updating the PR.** Use AskUserQuestion:

- Show the proposed PR title (`<type>: <ID> <summary>`) and full body
- Question: "Confirm to create/update the PR with the title and description above."
- Options: Confirm / Revise title or body / Cancel

**If no PR exists** → after confirmation, run `gh pr create` with `--base "$BASE"`:

```bash
gh pr create --title "<subject>" --base "$BASE" --body "$(cat <<'EOF'
## Summary
...
EOF
)"
```

**If PR already exists** → after confirmation, run `gh pr edit`:

- Regenerate the body from the current diff and CHANGELOG (old description may be stale)
- Update the title if the commit message changed, keeping the issue ID
- Do NOT close and recreate

## Step 9: Report back

Show:

- PR URL (clickable)
- Whether this was a create or update
- One-line summary

## Safety rules

- NEVER create a commit or PR without an issue ID in the subject, unless the user explicitly answered "No issue exists"
- NEVER amend a commit that is already pushed
- NEVER run `git reset --hard` under any circumstances — not for cleanup, not after errors, never
- NEVER run `git rebase` — do not rebase onto the base branch or any other branch
- NEVER run `git reset --soft` to squash commits — push the branch with all its commits as-is
- NEVER run `git stash drop` or `git clean -f`
- On ANY non-zero exit code from any git command: print the full error, stop, and ask the user
- NEVER batch staging + committing + pushing into one unconfirmed chain — each step requires explicit user confirmation
- NEVER push to `main`, `dev`, or `release`
- ALWAYS use `--force-with-lease` (never bare `--force`)
- If the base branch is ambiguous, ask the user before proceeding
