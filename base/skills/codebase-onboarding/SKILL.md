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

!if [ -f package.json ]; then echo "=== package.json ==="; cat package.json | head -40; fi
!if [ -f pyproject.toml ]; then echo "=== pyproject.toml ==="; cat pyproject.toml | head -40; fi
!if [ -f go.mod ]; then echo "=== go.mod ==="; cat go.mod | head -20; fi
!if [ -f Cargo.toml ]; then echo "=== Cargo.toml ==="; cat Cargo.toml | head -20; fi
!if [ -f pom.xml ]; then echo "=== pom.xml (excerpt) ==="; head -30 pom.xml; fi
!ls *.csproj *.sln global.json 2>/dev/null | head -5 && echo "=== .NET project detected ==="

## Entry points

!if [ -f package.json ]; then grep -E '"main"|"module"|"exports"|"scripts"' package.json | head -10; fi
!find . -maxdepth 3 -name "main.go" -o -name "main.py" -o -name "main.rs" -o -name "app.py" -o -name "server.ts" -o -name "index.ts" 2>/dev/null | grep -v node_modules | head -10

## Directory structure

!find . -maxdepth 3 -type d | grep -v -E 'node_modules|\.git|dist|build|**pycache**|\.cache|coverage|\.next|target' | sort | head -60

## Key configuration files

!ls -1 _.json _.toml _.yaml _.yml _.env.example .env.example docker-compose_ Dockerfile\* Makefile 2>/dev/null | head -20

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
