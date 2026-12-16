---
description: >
  Creates and maintains a project-scoped wiki in docs/wiki/.
  Invoke with 'init' to bootstrap the full wiki structure, 'update <feature-name>' to
  refresh a specific feature, 'update domain:<name>' for a domain area, 'update runbooks'
  for operational docs, or without arguments for interactive mode.
  Triggers on: "create a wiki", "set up project docs", "document this feature",
  "update the wiki", "add wiki entry", "project documentation".
argument-hint: '[init | update <feature-name> | update domain:<name> | update runbooks]'
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - Agent
  - AskUserQuestion
model: claude-sonnet-5-5
---

## Step 0 — Read Project Context First (MANDATORY)

Before any wiki operations, read project context if not already in context:

1. Read `CLAUDE.md` (or `.claude/CLAUDE.md` if present) to extract:
   - Project name, tech stack, frameworks
   - Declared architectural boundaries, modules, or domain names
   - Any existing documentation conventions
2. Read `AGENTS.md` if present, for additional project constraints.
3. Use CLAUDE.md as the authoritative source — it overrides anything else.

---

## Step 1 — Detect Mode

Parse `$ARGUMENTS`:

- **`$ARGUMENTS` contains `init`** → init mode — but if `docs/wiki/README.md` exists, refuse: say the wiki is already bootstrapped and offer an update
- **`$ARGUMENTS` contains `update <name>`** → update mode:
  - `update auth` → update feature named `auth`
  - `update domain:payments` → update domain named `payments`
  - `update runbooks` → update runbooks section
- **`$ARGUMENTS` is empty AND `docs/wiki/` does not exist** → init mode
- **`$ARGUMENTS` is empty AND `docs/wiki/` exists** → interactive mode (Step 1b)

Check for wiki existence:

!`[ -d docs/wiki ] && echo "exists" || echo "missing"`

---

## Step 1b — Interactive Mode (no args + wiki exists)

Call `AskUserQuestion`:

```
Question : "What would you like to do with the project wiki?"
Option 1 : label="Update a feature"
           description="Refresh documentation for a specific feature after code changes"
Option 2 : label="Update a domain"
           description="Update business logic or data model for a domain area"
Option 3 : label="Update runbooks"
           description="Refresh deployment, onboarding, or operational runbook pages"
Option 4 : label="Initialize from scratch"
           description="Bootstrap the full wiki structure (only when docs/wiki/README.md does not exist)"
```

If the user picks "Initialize from scratch" and `docs/wiki/README.md` exists, refuse: say the wiki is already bootstrapped and offer an update instead.

Use the response to set the target and continue to the appropriate step.

---

## Step 2 — Init Mode: Gather Context

Call `AskUserQuestion`:

```
Question : "How should I discover the project's features and domains?"
Option 1 : label="Detect from codebase"
           description="Scan the project structure to discover features and domains automatically"
Option 2 : label="I'll describe them"
           description="I'll list the features and domains to document"
```

- **"Detect from codebase"** → run and analyse output:

!`find . -type d \( -name "features" -o -name "modules" -o -name "domains" -o -name "services" \) | grep -v node_modules | grep -v .git | head -10`

!`find . -type d -maxdepth 4 | grep -v node_modules | grep -v .git | grep -v '^\./\.' | head -30`

Also re-read CLAUDE.md for declared modules, services, or domain names.

- **"I'll describe them"** → prompt: `"List your key features (e.g. auth, payments, notifications) and domain areas (e.g. user-management, billing):"` and wait for the response.

Resolve: **feature list** (for `docs/wiki/features/`) and **domain list** (for `docs/wiki/domains/`).

---

## Step 3 — Init Mode: Create Wiki Structure

Delegate to `@agents/wiki-agent` with:

- Project name (from CLAUDE.md or user input)
- Feature list and domain list
- Stack details from CLAUDE.md
- Mode: `INIT`

The agent creates this full structure, writing all files:

```
docs/wiki/
├── README.md                        — Master index with navigation links to all sections
├── project/
│   ├── overview.md                  — Goals, stakeholders, scope, current status
│   ├── architecture.md              — System design, component map, key decisions (ADRs)
│   └── setup.md                     — Dev environment prerequisites, quick start, common issues
├── features/
│   ├── README.md                    — Feature index table (auto-updated when features are added)
│   └── <feature-name>/
│       ├── overview.md              — Business value, user stories, acceptance criteria
│       └── technical.md             — Implementation, data flow, key files, edge cases
├── domains/
│   ├── README.md                    — Domains index table (auto-updated when domains are added)
│   └── <domain-name>/
│       ├── business-logic.md        — Rules, invariants, workflows
│       └── data-model.md            — Entities, relationships, key constraints
└── runbooks/
    ├── deployment.md                — Deploy steps, environments, rollback procedure
    └── onboarding.md                — New team member guide, key contacts, useful commands
```

After the agent finishes, proceed to Step 5.

---

## Step 4 — Update Mode: Targeted Refresh

Determine target path from `$ARGUMENTS`:

- Feature update (e.g. `update auth`) → `docs/wiki/features/auth/`
- Domain update (e.g. `update domain:payments`) → `docs/wiki/domains/payments/`
- Runbooks update → `docs/wiki/runbooks/`

Read every existing page in the target directory (Glob `<target>/*.md`, then Read each), plus the target's row in the wiki index's code-to-page map when one exists.

Delegate to `@agents/wiki-agent` with:

- Target directory path and existing page contents
- Mode: `UPDATE`
- Feature or domain name
- The source and test paths for that area, passed explicitly
- Instruction to read every file the page's rules, API or data sections describe, and refresh the content

The agent updates the specific page(s) and also updates the parent `README.md` index if a new entry was added.

---

## Step 5 — Confirm

Output a summary:

```
✓ Wiki operation complete
  Mode    : [init | update]
  Created : [list of new files, one per line]
  Updated : [list of modified files, one per line]

Next steps:
  • Commit docs/wiki/ to version control
  • Keep wiki updated as features evolve: /project-wiki update <name>
  • For domain changes: /project-wiki update domain:<name>
```

---

## Content Guidelines (for wiki-agent and direct writes)

- **`project/overview.md`** — project description, goals, stakeholders, scope (in/out), status
- **`project/architecture.md`** — system shape, component map, external dependencies, data flow, locked decisions
- **`project/setup.md`** — prerequisites with versions, numbered quick-start using CLAUDE.md commands, env vars (names only, no values), common first-run issues
- **`features/*/overview.md`** — business value, 2–3 user stories, acceptance criteria, feature dependencies
- **`features/*/technical.md`** — how it works, data flow, key files table, edge cases, how to run tests
- **`domains/*/business-logic.md`** — rules and invariants the code enforces, workflows (numbered steps), exceptions
- **`domains/*/data-model.md`** — entities table with key fields and constraints, relationships, key query patterns
- **`runbooks/deployment.md`** — environment list, numbered deploy steps using CLAUDE.md commands, rollback, post-deploy checks
- **`runbooks/onboarding.md`** — welcome paragraph, first-day checklist, key contacts (use placeholders), command cheat sheet, where to find things

**Writing rules:**

- Honour project templates: if the project's `CLAUDE.md` or wiki names a page template, follow its shape instead of the built-in one

- Overview files: plain language for a new team member
- Technical files: detail for the implementing engineer
- Never invent facts — write `[TBD — fill in after reviewing <source>]` when information is unavailable
- Use relative links for cross-references between wiki pages
- Keep each page self-contained; H1 for title, H2 for sections, H3 for sub-sections
- Tables for structured data (entities, key files, environments); code blocks for commands
