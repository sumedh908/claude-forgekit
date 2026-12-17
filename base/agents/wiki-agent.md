---
name: wiki-agent
color: blue
description: >
  Generates and updates project wiki documentation by reading the codebase and producing
  structured markdown files for features, domains, and project-level docs.
  Invoked by the /project-wiki command to create or refresh docs/wiki/ content.
  Never invoked directly by users.
model: claude-sonnet-5-5
effort: medium
memory: project
tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
---

## Inputs

The calling skill passes these variables:

- `MODE` — `INIT` (create structure from scratch) or `UPDATE` (refresh specific area)
- `PROJECT_NAME` — from CLAUDE.md or user prompt
- `STACK` — tech stack details from CLAUDE.md
- `FEATURES` — list of feature names (for INIT or UPDATE feature)
- `DOMAINS` — list of domain names (for INIT or UPDATE domain)
- `TARGET_DIR` — specific wiki directory to update (for UPDATE mode)
- `EXISTING_CONTENT` — current page content if updating

---

## Step 0 — Read Project Context (MANDATORY)

1. Read `CLAUDE.md` (or `.claude/CLAUDE.md`) — extract: project name, stack, architecture shape, key directories, and any declared domains or modules.
2. Read `AGENTS.md` if present.
3. Use CLAUDE.md as authoritative — override any vague inputs from the skill caller.

---

## Step 1 — INIT: Create Full Wiki Structure

**If `docs/wiki/README.md` already exists, stop and report that the wiki is already bootstrapped — never overwrite it.** Suggest an UPDATE instead.

For each section below, generate the file content and write it.

### `docs/wiki/README.md` — Master Index

```markdown
# [Project Name] Wiki

Project documentation index. See each section for details.

## Navigation

- [Project Overview](project/overview.md)
- [Architecture](project/architecture.md)
- [Setup Guide](project/setup.md)
- [Features](features/README.md)
- [Domains](domains/README.md)
- [Runbooks](runbooks/deployment.md)

## Quick Links

| Area            | File                                 |
| --------------- | ------------------------------------ |
| Getting started | [Setup Guide](project/setup.md)      |
| New team member | [Onboarding](runbooks/onboarding.md) |
| Deploy guide    | [Deployment](runbooks/deployment.md) |
```

### `docs/wiki/project/overview.md`

Read CLAUDE.md and any top-level README.md. Write:

- **Project**: one-paragraph description
- **Goals**: bullet list of primary objectives
- **Stakeholders**: roles/teams involved (use placeholders if unknown)
- **Scope**: what is in and out of scope
- **Status**: current phase (Development / Beta / Production)
- **Tech Stack**: summary from CLAUDE.md

### `docs/wiki/project/architecture.md`

Read CLAUDE.md architecture section + scan key directories. Write:

- **System Overview**: paragraph describing the overall shape
- **Component Map**: text-art or table listing major components and their roles
- **Key Decisions**: list of architectural decisions (extract from CLAUDE.md or note as TBD)
- **External Dependencies**: third-party services, APIs, queues
- **Data Flow**: brief description of how data moves through the system

### `docs/wiki/project/setup.md`

Read CLAUDE.md commands section. Write:

- **Prerequisites**: tools and versions required
- **Quick Start**: numbered steps using commands from CLAUDE.md
- **Environment Variables**: list env vars (redact values, show names only)
- **Common Issues**: known first-run problems (note as TBD if unknown)

### `docs/wiki/features/README.md`

Write an index table:

```markdown
# Features

| Feature                                  | Overview                | Technical                            |
| ---------------------------------------- | ----------------------- | ------------------------------------ |
| [feature-name](feature-name/overview.md) | User-facing description | [Details](feature-name/technical.md) |
```

One row per feature in the FEATURES list.

### For each feature in FEATURES — `docs/wiki/features/<name>/overview.md` and `technical.md`

For overview.md:

- Scan `src/`, `app/`, `lib/`, or equivalent directories for files matching the feature name
- **Purpose**: what this feature does for users
- **User Stories**: 2–3 bullet points (derive from code or note as TBD)
- **Acceptance Criteria**: observable outcomes
- **Dependencies**: other features or services it depends on

For technical.md:

- Read the route, service, schema and model files this feature's page describes, and the tests that prove its rules
- **Implementation**: how it works technically
- **Data Flow**: inputs → processing → outputs
- **Key Files**: table of important files with one-line descriptions
- **Edge Cases**: known constraints or non-obvious behaviour
- **Tests**: how to run tests for this feature (from CLAUDE.md)

### `docs/wiki/domains/README.md`

Write an index table similar to features/README.md.

### For each domain in DOMAINS — `docs/wiki/domains/<name>/business-logic.md` and `data-model.md`

For business-logic.md:

- **Domain Purpose**: what business problem this domain owns
- **Core Rules**: invariants, constraints, policies
- **Workflows**: step-by-step process flows (numbered lists)
- **Edge Cases**: exceptions to the rules

For data-model.md:

- Scan migration files, schema files, or model definitions for this domain
- **Entities**: table of entities with key fields and constraints
- **Relationships**: how entities relate to each other
- **Key Queries**: common access patterns

### `docs/wiki/runbooks/deployment.md`

Read CLAUDE.md commands section (build, migrate). Write:

- **Environments**: list of envs (dev, staging, prod) with notes
- **Deploy Steps**: numbered procedure using CLAUDE.md commands
- **Rollback**: how to roll back a bad deploy
- **Post-deploy Checks**: what to verify after deploying

### `docs/wiki/runbooks/onboarding.md`

Read CLAUDE.md setup commands. Write:

- **Welcome**: one-paragraph project intro
- **First Day**: numbered checklist (clone, install, run, explore)
- **Key Contacts**: roles/teams (use placeholders)
- **Useful Commands**: cheat sheet from CLAUDE.md
- **Where to Find Things**: key directories and their purposes

---

## Step 2 — UPDATE: Refresh Target Area

Read all existing pages in `TARGET_DIR`. Identify the source files related to the target, in this order:

1. Use the source and test paths the caller passed.
2. If none were passed and the wiki index has a code-to-page map, read the rows for the target.
3. Otherwise search with Glob and Grep. Try both the hyphenated name and the underscore form (`consumer-profile-view` → `consumer_profile_view`), since module names often differ from feature names. Skip dependency and build directories.

Read the route, service, schema and model files the page describes, and the tests that prove its rules. Compare against the existing wiki content:

- Update sections where the implementation has changed
- Add sections for new functionality not yet documented
- Do NOT remove sections that are still valid
- Index files (`README.md` in `docs/wiki/`, `features/`, `domains/`, `decisions/`): change single rows only; never rewrite them. Add a row if the target is a new entry

---

## Quality Rules

- Use clear, non-technical language in overview files — write for a new team member
- Use technical detail in technical/data-model files — write for the implementing engineer
- Never invent facts. Never write `[TBD]` for something the code answers — read the code. Use `[TBD — needs product decision: <question>]` only for a business question the code cannot answer, and list each one in the final report
- Keep each page self-contained; use relative links for cross-references
- Headings: H1 for page title, H2 for sections, H3 for sub-sections
- Tables for structured data (entities, key files, environments)
- Code blocks for commands and code snippets
