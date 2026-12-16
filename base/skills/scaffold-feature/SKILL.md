---
name: forgekit:scaffold-feature
description: >
  Translates a spec, ticket, or plain description into boilerplate code, folder structure,
  and wiring. Detects the project stack and delegates all file writes to scaffolder-agent.
disable-model-invocation: true
effort: medium
argument-hint: '[spec | ticket-id | feature description]'
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Agent
  - WebFetch
  - WebSearch
  - AskUserQuestion
---

## Step 0 — Read Project Context First (MANDATORY)

Before any stack detection or scaffolding, you MUST:

1. **Read `CLAUDE.md`** (or `.claude/CLAUDE.md`, or any nested `<subdir>/CLAUDE.md`) to understand:
   - Declared tech stack, frameworks, and language versions
   - Naming patterns, folder conventions, and architectural decisions
   - Any explicit rules about feature structure or code organization
2. **Read `AGENTS.md`** if present, for additional project constraints.
3. Use the stack/framework information from CLAUDE.md as the **authoritative source** for all subsequent steps.

---

## Step 1 — Understand the spec

`$0` may be a GitHub issue ID, spec file path, plain description, or a path to a plan document.

If `$0` is absent, use `AskUserQuestion`:

```
Question : "What would you like to scaffold?"
Option 1 : label="Feature description"
           description="Describe the feature to scaffold in plain text"
Option 2 : label="GitHub issue"
           description="Provide an issue number (e.g. #123) to fetch the spec from GitHub"
Option 3 : label="Plan document"
           description="Provide a path to a docs/plans/*-plan.md to use as the spec"
```

- **"Feature description"** → reply with `"Describe the feature to scaffold:"` and wait; use the response as `$0`
- **"GitHub issue"** → reply with `"Enter the issue number (e.g. #123):"` and wait; set `$0=<response>` and proceed to issue handling
- **"Plan document"** → reply with `"Enter the plan document path:"` and wait; set `$0=<response>` and proceed to plan handling

- **Plan document** (`docs/plans/*-plan.md`): read it, extract implementation units (U-IDs) as the scaffold spec, skip Steps 2–3 (stack and conventions are in the plan).
- Issue: `gh issue view $0 --json title,body 2>/dev/null`
- Plain / spec: use `$0` directly; ask for clarification if boundaries are ambiguous.

Extract: feature name (for folder/file names), entry point (route/page/CLI/job), dependencies (services, DB tables, SDKs).

---

## Step 2 — Confirm or detect stack

If Step 0 identified the stack from CLAUDE.md, use it directly and skip this step.
Otherwise, follow `skills/shared/stack-detection.md` to detect language, framework, test runner, and DB layer.

---

## Step 3 — Inspect conventions

```bash
find . -type d \( -name "features" -o -name "modules" -o -name "services" \) \
  | grep -v node_modules | grep -v .git | head -5
```

For each discovered feature folder, read at least one complete module (component/handler + test + index/barrel); record the folder structure, test co-location pattern, and import alias style before proceeding.

---

## Step 3b — Plan & confirm

Call `EnterPlanMode`. Present a **high-level approval summary only** — do NOT generate any file content or code during this step:

- Feature name and target folder path
- Files to create (relative paths, one per line) — names only, no content
- Entry point type, routing wiring, and DI registrations — one line each
- Any dependencies to install

Call `ExitPlanMode` after the user confirms. **Stop here — do not write, edit, or generate any files or code at this stage.**

---

## Step 4 — Delegate to scaffolder-agent

> **CRITICAL:** This skill has no `Write` or `Edit` tools. All file creation MUST go through `scaffolder-agent` via the `Agent` tool. Never generate file content inline.

After `ExitPlanMode` confirmation, immediately call the `Agent` tool with `scaffolder-agent` and pass:

- Target folder path and the approved file list from Step 3b — the exact paths the user just approved, verbatim
- Entry point wiring / DI registration lines approved in Step 3b
- Feature name and stack (language + framework)
- Entry point type
- Dependencies
- Folder conventions discovered in Step 3
- Raw `$0`

Pass the plan exactly as approved — do not let the agent silently deviate from the confirmed file list. The agent handles all file writes. Do not proceed to Step 5 until the agent completes.

---

## Step 5 — Confirm output

```bash
git status --short | grep '^?' | head -20
```

Summarise created files and suggest next steps (implement logic, run tests).

---

## Step 5b — Create subdirectory CLAUDE.md

Since scaffolding always produces a new feature directory, write a `CLAUDE.md` inside the newly created feature folder.

**Content to include** (based on official Claude Code guidance for nested CLAUDE.md files):

- **Purpose** — 1–2 sentences: what this feature directory contains and what problem it solves
- **Entry point** — the primary file users of this feature interact with (route, component, handler, job)
- **Key files** — bullet list mapping file name → its role (only non-obvious entries; skip if self-explanatory from filename)
- **Local conventions** — only rules that differ from or extend the root CLAUDE.md (e.g. folder structure specific to this feature, local state management pattern, API contract notes)
- **Dependencies** — external services, DB tables, or SDKs this feature directly depends on
- **Test location** — where tests live relative to source and how to run this module's tests in isolation

**Do NOT include:**

- Anything already in the root CLAUDE.md (global stack, project-wide naming, build commands)
- Generic scaffolding boilerplate descriptions (those are self-evident from file names)
- Multi-step workflows or procedures (those belong in skills)

**Target length:** under 40 lines. Every statement must be concrete and verifiable.

After writing the file, call `AskUserQuestion`:

```
Question : "A CLAUDE.md was created at <relative/path/CLAUDE.md>. Would you like to review or adjust it?"
Option 1 : label="Looks good, continue"
           description="Accept the generated CLAUDE.md and proceed"
Option 2 : label="Let me review it"
           description="Pause here — I'll confirm when I'm happy with the content"
```

- **"Looks good, continue"** → proceed to Step 6
- **"Let me review it"** → wait for explicit user confirmation before continuing

---

## Step 6 — Clean-code audit (optional, ask first)

**Never run the audit without the user's explicit permission.** Call `AskUserQuestion`:

```
Question : "Scaffolding complete. Run a clean-code audit on the scaffolded files?"
Option 1 : label="Yes, run audit"
           description="Invoke /forgekit:clean-code-audit --diff on the files created in this run"
Option 2 : label="No, skip"
           description="Skip the audit — I can run /forgekit:clean-code-audit myself later"
```

- **"Yes, run audit"** → invoke `/forgekit:clean-code-audit --diff`; surface the findings.
- **"No, skip"** → continue to Step 7.

---

## Step 7 — Wiki update (optional, ask first)

**Never run `/project-wiki` without the user's explicit permission.**

After confirming output, check whether a project wiki exists:

```bash
[ -d docs/wiki ] && echo "wiki_exists"
```

If `docs/wiki/` exists, call `AskUserQuestion`:

```
Question : "Scaffolding complete. Would you like to update the project wiki for this feature?"
Option 1 : label="Yes, update wiki"
           description="Invoke /project-wiki to document this feature"
Option 2 : label="No, skip"
           description="Skip wiki update for now"
```

- **"Yes, update wiki"** → invoke `/project-wiki update <feature-name>` where `<feature-name>` is the feature name identified in Step 1.
- **"No, skip"** → done.
