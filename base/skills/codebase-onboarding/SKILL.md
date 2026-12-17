---
name: forgekit:codebase-onboarding
description: >
  Invoke ONLY when the user explicitly requests a codebase overview, orientation guide,
  project map, or onboarding summary. Triggers on: "explain this codebase", "onboard me",
  "give me an overview of the project", "map the project structure", "/forgekit:codebase-onboarding".
  Do NOT invoke for: explaining individual files or functions (use explain-code), architecture
  advice for new features (use architect agent), general code questions, or bug fixes.
  Do NOT auto-trigger from incidental mentions of "understand" or "overview" in unrelated context.
context: fork
agent: Explore
disable-model-invocation: true
model: claude-sonnet-5-5
effort: medium
allowed-tools:
  - Read
  - Grep
  - Glob
---

## Step 0 — Read CLAUDE.md (MANDATORY)

Before any scanning, read CLAUDE.md (or `.claude/CLAUDE.md`) and any nested `<subdir>/CLAUDE.md`.
Use documented stack, conventions, and architecture as the authoritative baseline.

## Stack detection (fallback when CLAUDE.md does not fully describe the stack)

Use `Glob` to find which manifests exist (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, `*.csproj`, `*.sln`, `global.json`) and `Read` the first 40 lines of each one found.

## Entry points

Read `main`, `module`, `exports` and `scripts` from `package.json` if present. Use `Glob` for `**/main.{go,py,rs}`, `**/app.py`, `**/server.ts` and `**/index.ts`.

## Directory structure

Use `Glob` to list directories up to three levels deep. Ignore `node_modules`, `.git`, `dist`, `build`, `__pycache__`, `.cache`, `coverage`, `.next` and `target`.

## Key configuration files

Use `Glob` in the project root for `*.json`, `*.toml`, `*.yaml`, `*.yml`, `*.env.example`, `.env.example`, `docker-compose*`, `Dockerfile*` and `Makefile`.

---

## Onboarding output format

Using the Explore agent, produce a structured codebase map in this format:

### 1. What this project is

One paragraph: product purpose, primary users, and the business problem it solves.

### 2. Tech stack

Table of: Layer → Technology → Version (if detectable)

### 3. How to run locally

List commands from README or package.json scripts: install, dev/start, test, build, migrate.

### 4. Directory map

For each top-level directory: name and one-line description of what lives there.

### 5. Entry points

Where the application starts: main file, server bootstrap, primary routes/controllers.

### 6. Data layer

What databases are used, how they are accessed (ORM / raw), where the models/schemas live.

### 7. Key abstractions

3–5 central concepts a new developer must understand to be productive (e.g. "all business logic lives in `services/`; controllers are thin").

### 8. Non-obvious conventions

Things that deviate from the framework default or would surprise a new developer.

### 9. What to read first

Ordered list of 3–5 files a new developer should read before touching any code.
