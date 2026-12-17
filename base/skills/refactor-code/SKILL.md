---
name: forgekit:refactor-code
description: >
  Orchestrates multi-file refactoring: extracting components, renaming symbols, migrating legacy
  syntax to modern standards. Delegates all AST-aware edits and import updates to refactor-agent.
  Triggers on: "/forgekit:refactor-code", "refactor this", "extract this component",
  "rename across files", "migrate from X to Y syntax", "modernise this code".
  Do NOT invoke for: fixing bugs (use fix-issue), reviewing code (use review-code),
  or scaffolding new features (use scaffold-feature).
disable-model-invocation: true
effort: medium
argument-hint: '[file | pattern | description of refactor]'
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Agent
  - AskUserQuestion
---

## Step 1 — Understand the refactor goal

`$0` describes what to refactor. If `$0` is absent, use `AskUserQuestion`:

```
Question : "What would you like to refactor?"
Option 1 : label="A specific file or directory"
           description="Enter the path(s) to refactor"
Option 2 : label="A symbol rename"
           description="Rename a function, class, or variable across the codebase"
Option 3 : label="Describe the refactor"
           description="Describe the transformation goal in your own words"
```

- **"A specific file or directory"** → reply with `"Enter the file or directory path(s):"` and wait; use the response as `$0`
- **"A symbol rename"** → reply with `"Enter the current and new symbol name (e.g. 'rename OldName to NewName'):"` and wait; use the response as `$0`
- **"Describe the refactor"** → reply with `"Describe the refactor goal:"` and wait; use the response as `$0`

Clarify from `$0` if needed:

- **Scope** — single file, a directory, or a cross-cutting concern
- **Type** — extract function/component, rename symbol, migrate syntax, split module
- **Boundary** — what must NOT change (public API, test contracts, database schema)

---

## Step 2 — Map the blast radius

Find all files affected by the refactor:

```bash
# Symbol rename — find all references
grep -rn "<symbol>" --include="*.ts" --include="*.tsx" --include="*.js" \
  --include="*.py" --include="*.go" \
  . | grep -v node_modules | grep -v .git | head -40
```

Report:

- Number of files to change
- Whether the symbol is exported from a public API (breaking change risk)
- Whether tests exist for affected code

---

## Step 3 — Snapshot current tests

```bash
find . -type f \( -name "*.test.*" -o -name "*.spec.*" \) \
  ! -path "*/node_modules/*" ! -path "*/.git/*" | head -30
```

Record which tests cover the affected files. The refactor must not break them.

---

## Step 3b — Plan & confirm

Call `EnterPlanMode`. Present the refactor plan before any edits are made:

- Refactor type and scope
- Affected files (count + paths from Step 2)
- Breaking change risk and public API impact
- Tests at risk

Do not delegate to refactor-agent until the user confirms. Call `ExitPlanMode` after confirmation.

---

## Step 4 — Delegate to refactor-agent

Pass to `@agents/refactor-agent`:

- Exact refactor description from `$0`
- List of files to modify (from Step 2) — maximum 40 files; the Step 2 grep is already capped at 40
- Existing conventions observed in Step 1
- Test files that must remain green (from Step 3) — maximum 30 files

The agent handles all edits and import updates.

---

## Step 5 — Verify

Run the test suite over affected files after the agent completes:

```bash
if [ -f package.json ]; then
  npx jest --passWithNoTests 2>&1 | tail -20 \
    || npx vitest run 2>&1 | tail -20
elif [ -f pyproject.toml ] || [ -f pytest.ini ]; then
  python -m pytest -x -q 2>&1 | tail -20
elif [ -f go.mod ]; then
  go test ./... 2>&1 | tail -20
fi
```

Report PASS / FAIL. If any test broke, surface the failure to the user.
