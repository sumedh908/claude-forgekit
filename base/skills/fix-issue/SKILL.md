---
name: forgekit:fix-issue
description: >
  Fix a tracked issue end-to-end: understand the requirement, create a branch, implement
  the fix, write tests, and open a PR. Works with any issue tracker (GitHub, GitLab, Jira,
  Linear, Notion, plain description). Invoke as /forgekit:fix-issue <identifier-or-description>.
  Triggers on: "/forgekit:fix-issue", "fix issue #N", "implement ticket N", "work on PROJ-123",
  "fix this bug: <description>", "implement this feature: <description>".
  Do NOT invoke for: code review, refactoring without a task, debugging with no change needed.
disable-model-invocation: true
model: claude-sonnet-5-5
effort: high
argument-hint: '[issue-id | description]'
context: fork
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
  - Grep
  - Glob
  - Skill
---

## Step 0 — Require argument

If `$0` is absent, output the following usage block and stop — do not proceed further:

```
No issue provided. Re-invoke with one of the following:

  /forgekit:fix-issue <GitHub-issue-URL>    e.g. https://github.com/org/repo/issues/42
  /forgekit:fix-issue <issue-number>        e.g. #42
  /forgekit:fix-issue <ticket-ID>           e.g. PROJ-123, ABC-456
  /forgekit:fix-issue "<plain description>" e.g. "Add rate limiting to the auth endpoint"
```

---

## Step 1 — Understand the task

`$0` may be an issue identifier or a plain description. Handle each case:

**GitHub (`#N` or numeric):**

```bash
gh issue view $0 --json title,body,labels 2>/dev/null
```

**GitLab:**

```bash
glab issue view $0 2>/dev/null
```

**Jira / Linear / other tracker:**
Ask the user to paste the ticket title and acceptance criteria if not already in the conversation.

**Plain description (no tracker):**
Use `$0` directly as the task description. Ask one clarifying question if acceptance criteria are ambiguous.

Extract and confirm:

- **What to change** — the specific behaviour to add or fix
- **Acceptance criteria** — how to verify it is done
- **Scope** — which files or subsystems are likely involved

If `$0` is empty, use `AskUserQuestion`:

```
Question : "What issue or task would you like to fix?"
Option 1 : label="GitHub / GitLab issue"
           description="Provide an issue number (e.g. #123 or PROJ-42)"
Option 2 : label="Jira / Linear ticket"
           description="Provide the ticket ID — I will ask for title and acceptance criteria"
Option 3 : label="Plain description"
           description="Describe the bug or feature directly in your own words"
```

- **"GitHub / GitLab issue"** → reply with `"Enter the issue number or ID:"` and wait; set `$0=<response>` and re-enter Step 1
- **"Jira / Linear ticket"** → reply with `"Enter the ticket ID:"` and wait; ask for title and acceptance criteria
- **"Plain description"** → reply with `"Describe the task:"` and wait; use the response as `$0`

---

## Step 2 — Create a branch

Derive a short slug from the task title or description:

```bash
SLUG=$(echo "$TASK_TITLE" \
  | tr '[:upper:]' '[:lower:]' \
  | sed 's/[^a-z0-9]/-/g' \
  | sed 's/--*/-/g' \
  | cut -c1-40)

# Use identifier prefix when available (e.g. fix/123-slug or fix/PROJ-42-slug)
BRANCH="fix/${IDENTIFIER}-${SLUG}"
git checkout -b "$BRANCH" 2>/dev/null || git switch -c "$BRANCH"
```

If no identifier exists, use `fix/<slug>` without a prefix.

---

## Step 3 — Understand the codebase context

Before touching any code:

1. Glob the directory most likely to contain the affected code (use task title as hints)
2. Read the relevant files
3. Check existing tests for the affected area:

```bash
find . -type f \( -name "*.test.*" -o -name "*.spec.*" \) \
  ! -path "*/node_modules/*" ! -path "*/.git/*" | head -20
```

Form a clear hypothesis about what change is needed and where.

---

## Step 3b — Plan & confirm

Call `EnterPlanMode`. Present the implementation plan before writing any code:

- Root cause or requirement summary
- Files to modify (relative paths + one-line description of each change)
- Tests to add or update

Do not write any code until the user confirms. Call `ExitPlanMode` after confirmation.

---

## Step 4 — Implement

Apply the minimum change needed to satisfy the acceptance criteria:

- Do NOT refactor unrelated code
- Do NOT fix unrelated bugs spotted along the way — note them for a separate task
- Do NOT add optional improvements beyond the stated scope

Use Edit tool for all code changes.

---

## Step 5 — Write or update tests

For every changed function or code path, check whether a test file exists:

```bash
BASENAME=$(basename "$MODIFIED_FILE" | sed 's/\.[^.]*$//')
find . -name "${BASENAME}.test.*" -o -name "${BASENAME}.spec.*" \
  | grep -v node_modules | head -5
```

If no test exists, create one. If one exists, add cases covering the change:

- One test for the happy path from the acceptance criteria
- One test for the edge case that triggered the bug (for bug fixes)
- Update snapshots if applicable

---

## Step 6 — Verify

```bash
if [ -f package.json ]; then
  if grep -q '"jest"' package.json 2>/dev/null; then
    npx jest --testPathPattern="<affected_file>" --no-coverage 2>&1 | tail -30
  elif grep -q '"vitest"' package.json 2>/dev/null; then
    npx vitest run <affected_file> 2>&1 | tail -30
  fi
elif [ -f pytest.ini ] || [ -f pyproject.toml ]; then
  python -m pytest <affected_file> -v 2>&1 | tail -30
elif [ -f go.mod ]; then
  go test ./... 2>&1 | tail -30
elif [ -f Cargo.toml ]; then
  cargo test 2>&1 | tail -30
fi
```

All tests must pass before continuing (only if the tests are defined in the project).

---

## Step 7 — Commit & open PR [Ask for approval before proceeding]

Invoke the `pull-request` command using the Skill tool:

- **skill**: `pull-request`
- **args**: `"fix: <task title in lowercase>"` — passed as the commit message hint

The command owns the full flow: staging confirmation → conventional commit → push with `--force-with-lease` → PR creation or update. It will ask the user for approval at each stage. Do not run any `git` or `gh` commands manually alongside it.

If `$0` is a plain description with no tracker identifier, pass only the title without a `Refs:` trailer — the pull-request command's generated PR body covers the description.

---

## Rules

- Never push directly to `main`, `master`, or `production`
- Always create the branch before making any code changes (if not manually created. ask the user first)
- If the task cannot be reproduced or is ambiguous, ask one clarifying question before implementing
- If the fix requires a database migration, warn the user explicitly before proceeding
- If tests don't exist for the affected area, write them as part of this task
- Ask to proceed for committing the code or PR/MR creation. Otherwise skip.

> **Production bug or incident?** After the PR is merged, consider filing a Root Cause Analysis — run `/project:generate-rca` (or pass the bug description / error log as an argument).
