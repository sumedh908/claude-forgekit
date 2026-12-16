---
description: >
  One-time-but-repeatable sweep of stale PRs and orphan branches across any GitHub
  repo. Collects tunable parameters interactively, produces a per-engineer report
  in docs/, and embeds a paste-and-run cleanup prompt for each engineer.
  Triggers on: "git hygiene", "clean up stale branches", "sweep stale PRs",
  "branch cleanup report", "orphan branch audit".
  Do NOT invoke for: automated/CI pipelines or non-interactive agent contexts;
  single-branch deletion (use git push origin --delete); dependency bumps (use
  /forgekit:dependency-audit).
argument-hint: '[--stale-days=N]'
allowed-tools:
  - Bash
  - Write
  - AskUserQuestion
model: claude-haiku-5-5
---

# Git Hygiene Sweep

A one-time-but-repeatable cleanup pass for stale PRs and orphan branches in any GitHub repository. Produces a per-engineer report, then embeds a cleanup prompt in each engineer's section that they can paste into their own Claude Code session to review items one-by-one.

Run this every few weeks (or whenever the branch list feels noisy). GitHub's `delete-branch-on-merge` setting handles merged branches — this command handles unmerged ones that drift.

## Step 0: Configure tunables

If `$ARGUMENTS` contains `--stale-days=N`, use N as the stale threshold and skip Q1.

Call `AskUserQuestion` with the following questions:

**Q1 — Stale threshold (skip if `--stale-days=N` was passed):**

```
Question : "How many days idle before a PR or branch is flagged for cleanup?"
Option 1 : label="14 days (Recommended)" description="Flag items not updated in the past 2 weeks"
Option 2 : label="30 days"               description="Flag items not updated in the past month"
Option 3 : label="7 days"                description="Flag items not updated in the past week"
Option 4 : label="Custom"                description="I'll enter a custom number of days"
```

**Q2 — Departed engineers:**

```
Question : "List any departed-engineer GitHub logins whose work should be routed to a separate section (comma-separated). Leave blank for none."
Option 1 : label="None"          description="No departed engineers — skip this bucket"
Option 2 : label="Enter logins"  description="I'll type the GitHub logins (e.g. user1, user2)"
```

**Q3 — Automated bot PR handling:**

```
Question : "Does this repo use an automated dependency-update bot (Dependabot, Renovate, or similar)? If so, how should its non-stale PRs be handled?"
Option 1 : label="No bots / group all bot PRs (Recommended)" description="No automated bot, or group all bot-authored PRs in a generic section at the bottom"
Option 2 : label="Assign an inheritor"                        description="Non-stale bot PRs route to a specific engineer for triage"
```

If Q3 = "Assign an inheritor", ask: `"Enter the GitHub login of the engineer who will inherit non-stale bot PRs:"`

**Q4 — Issue tracker:**

```
Question : "Issue tracker for cleanup tickets (optional)?"
Option 1 : label="None — report only (Recommended)" description="Produce the markdown report only; skip ticket blocks"
Option 2 : label="GitHub Issues"                     description="Add a 'gh issue create' block per engineer section"
Option 3 : label="Jira"                              description="Add a Jira issue creation template per engineer section"
Option 4 : label="Linear"                            description="Add a Linear issue creation template per engineer section"
```

Record answers as:

- `STALE_DAYS` — integer (default: 14)
- `DEPARTED_LOGINS` — list of GitHub logins (may be empty)
- `BOT_MODE` — `grouped` or `inherit`; if `inherit`, also `BOT_INHERITOR` login
- `ISSUE_TRACKER` — `none` | `github` | `jira` | `linear`

## Step 1 — Collect raw data

Run in parallel:

```bash
gh pr list --state open --limit 200 --json number,title,author,createdAt,updatedAt,isDraft,headRefName,url
git fetch --prune origin
git for-each-ref refs/remotes/origin --format='%(refname:short)|%(committerdate:iso8601)|%(authorname)|%(authoremail)|%(subject)'
```

Filter out `origin/main`, `origin/master`, and `origin/HEAD` from branch results.

The branch's `authorname` is the latest commit's author — that's the closest proxy for "who owns this branch."

If `gh pr list` returns 0 open PRs, report "No open PRs found" and continue to check orphan branches only.

## Step 2 — Bucket items per engineer

For each open PR: group by GitHub login (`author.login`). For each remote branch with no open PR: it's an "orphan branch"; group by the latest-commit `authorname`.

Apply these remappings before grouping:

- Any author whose login ends in `[bot]` (e.g. `dependabot[bot]`, `renovate[bot]`, `github-actions[bot]`) → bucket `__bot__`
- Any login in `DEPARTED_LOGINS` → bucket `__departed__`

Build a git-name → GitHub-login mapping from `gh pr list` authors as your source of truth; use the GitHub login in section headers.

## Step 3 — Split each bucket into "active" vs "cleanup-candidate"

Within each engineer's bucket:

- **PRs:** "Likely active — keep" if `now − updatedAt < STALE_DAYS`, else "Recommend triage."
- **Orphan branches:** "Likely active — keep" if `now − last_commit < STALE_DAYS`, else "Recommend cleanup."

Include the active lists in the report so the engineer sees the full picture; only cleanup candidates appear in their embedded cleanup prompt (Step 5).

## Step 4 — Handle bot PRs

**If `BOT_MODE` is `grouped`:**
Place all bot-authored PRs (stale and non-stale) in a single bot section at the bottom of the report. No inheritor assignment.

**If `BOT_MODE` is `inherit`:**

- **Stale bot PRs** (≥ `STALE_DAYS`): list in the bot section with suggested close-comment: _"Closing as stale during git hygiene sweep. The bot will reopen this on its next scheduled run if still relevant."_
- **Non-stale bot PRs** (< `STALE_DAYS`): move to `BOT_INHERITOR`'s section under **"Inherited bot PRs (review & merge or close)"** with the bot prompt addendum (see template below).

## Step 5 — Compose per-engineer report sections

Save the full report to `docs/git-hygiene-report-<YYYY-MM-DD>.md` (create `docs/` if it does not exist). One H2 section per assignee, plus bot and departed sections at the bottom.

Per-engineer structure:

```markdown
## <Display Name> (<github-login>)

**Totals:** N open PR(s), N active branch(es), N stale branch(es)

### Open PRs

**Likely active — keep:**

- [#NNN](<PR URL>) <title> — updated Xd ago

---

**Recommend triage (idle ≥<STALE_DAYS>d):**

- [#NNN](<PR URL>) <title> — idle Xd, branch `<branch>`

### Orphan branches (no open PR)

**Likely active — keep:**

- [`<branch>`](<branch URL>) — committed Xd ago — _<commit subject>_

---

**Recommend cleanup (idle ≥<STALE_DAYS>d):**

- [`<branch>`](<branch URL>) — idle Xd — _<commit subject>_

### Cleanup prompt

Copy-paste this into Claude Code from your project checkout. Claude will walk through each item with you and run deletes only on your explicit OK.

\`\`\`\`text
<prompt body — see standard template below>
\`\`\`\`
```

If `BOT_MODE` is `grouped`, the bot section at the bottom should cover all authors matching the `[bot]` pattern; if the repo has no bot activity, omit the section entirely.

If `ISSUE_TRACKER` is not `none`, append a ticket block to each engineer section:

- **GitHub Issues:** include a `gh issue create --title "Git hygiene: <login>" --body "<cleanup list>"` snippet
- **Jira / Linear:** include a generic "create a new issue in <tracker> with the following description:" block followed by the cleanup list

### Standard cleanup-prompt template

```text
I'm cleaning up stale git branches and PRs in this repo. Below is the list of items I own that have been idle for <STALE_DAYS>+ days. Walk me through them ONE AT A TIME and ask me what to do. For each item I confirm I want to drop, run the appropriate command:

- Branch I want to delete: `git push origin --delete <name>` (and prune any local copy with `git branch -D <name>` if it exists)
- PR I want to close (and delete branch): `gh pr close <number> --delete-branch`
- PR I want to convert to draft: `gh pr ready --undo <number>`
- PR I want to keep (just bump activity): leave a short comment via `gh pr comment <number> --body "<reason>"`

Rules:
1. Confirm with me before EACH destructive action — never batch.
2. If I say "keep" without explanation, just skip it.
3. If a branch tip looks like work-in-progress I might want, point that out before suggesting delete.
4. If I'm unsure on a PR, default to converting to draft — never auto-close.
5. After each action, confirm it succeeded before moving on.

Here are my items:

<bullet list of stale PRs and branches with URLs>
```

### Inherited-bot prompt addendum (only when `BOT_MODE` is `inherit`)

Append to `BOT_INHERITOR`'s standard prompt:

```text
ADDITIONALLY, I've inherited these active bot-created PRs for triage (dependency bumps or automated fixes). For each, do this:

1. Run `gh pr view <number> --json mergeable,mergeStateStatus,statusCheckRollup` to see CI state.
2. If the change is a patch or minor dependency bump AND CI is green: ask me to confirm, then `gh pr merge <number> --squash --auto`.
3. If it's a major-version bump (e.g. `5.x → 6.x`): summarize the changelog/breaking changes before recommending action.
4. If CI is failing: show me the failure summary; I'll decide whether to fix or close.
5. Default for ambiguous cases: leave a `gh pr comment` flagging the concern — do NOT close.

Inherited bot PRs:

<bullet list of non-stale bot PRs>
```

## Step 6 — Report summary

After saving the file, output:

- Path to the saved report (`docs/git-hygiene-report-<YYYY-MM-DD>.md`)
- Total engineers with stale items
- Total stale PRs and orphan branches found
- Whether a bot section was included (omitted if no `[bot]` authors found)
- Whether a departed-engineers section was included (only if `DEPARTED_LOGINS` was non-empty)
