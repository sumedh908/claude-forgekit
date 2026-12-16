---
name: forgekit:generate-api-docs
description: >
  Automates generation of OpenAPI/Swagger specs and internal technical documentation.
  Scans routes, controllers, and schemas; delegates all file writes to doc-writer-agent.
  Triggers on: "/forgekit:generate-api-docs", "generate API docs", "write swagger spec",
  "create openapi.yaml", "generate technical docs", "document this API".
  Do NOT invoke for: code comments or docstrings (use clean-code-audit), PR descriptions
  (use pr-description), or codebase maps (use codebase-onboarding).
disable-model-invocation: true
model: claude-haiku-5-5
effort: medium
argument-hint: '[openapi | internal | all]'
context: fork
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - AskUserQuestion
---

## Step 0 — Read Project Context First (MANDATORY)

Read CLAUDE.md (or `.claude/CLAUDE.md`) to understand:

- API framework and routing conventions (Express, NestJS, FastAPI, Spring Boot, ASP.NET Core, etc.)
- Existing documentation format preferences (OpenAPI version, naming conventions)
- Auth scheme (Bearer, API Key, OAuth2) for security section generation

Use this context when identifying route and schema files in Step 2.

---

## Step 1 — Detect doc target

`$0` may be `openapi`, `internal`, or `all`. If absent, use `AskUserQuestion`:

```
Question : "What documentation would you like to generate?"
Option 1 : label="All documentation"
           description="Generate both OpenAPI spec and internal technical docs (Recommended)"
Option 2 : label="OpenAPI / Swagger only"
           description="Generate the machine-readable API spec file"
Option 3 : label="Internal docs only"
           description="Generate Markdown documentation for internal developer use"
```

Map the selected option to `$0`: `all` / `openapi` / `internal`, then proceed to Step 2.

---

## Step 2 — Locate source files

**API routes / controllers:**

```bash
find . \( -name "*.routes.*" -o -name "*.controller.*" -o -name "router.*" \
  -o -name "views.py" -o -name "routes.go" \
  -o -name "*Controller.java" -o -name "*Controller.cs" \
  -o -name "*Resource.java" -o -name "*Api.cs" \) \
  ! -path "*/node_modules/*" ! -path "*/.git/*" ! -path "*/target/*" ! -path "*/bin/*" | head -20
```

**Schemas / models:**

```bash
find . \( -name "schema.*" -o -name "*.model.*" -o -name "models.py" \
  -o -name "*.prisma" -o -name "*.graphql" \
  -o -name "*Dto.java" -o -name "*Dto.cs" -o -name "*Request.java" -o -name "*Response.java" \
  -o -name "*Request.cs" -o -name "*Response.cs" \) \
  ! -path "*/node_modules/*" ! -path "*/.git/*" ! -path "*/target/*" ! -path "*/bin/*" | head -20
```

**Existing docs (to update rather than overwrite):**

```bash
find . \( -name "openapi.yaml" -o -name "openapi.json" -o -name "swagger.yaml" \
  -o -name "swagger.json" -o -name "API.md" -o -name "docs/api.md" \) \
  ! -path "*/node_modules/*" | head -10
```

---

## Step 3 — Delegate to doc-writer-agent

Pass to `@agents/doc-writer-agent`:

- Doc target (`$0`: `openapi` / `internal` / `all`)
- Route and schema file list from Step 2
- Existing doc file paths (update vs create)

The agent scans the files and writes or updates all documentation.

---

## Step 4 — Confirm output

```bash
git diff --stat HEAD 2>/dev/null | head -20
```

Summarise files written or updated and their location.
