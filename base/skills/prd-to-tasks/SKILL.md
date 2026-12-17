---
name: forgekit:prd-to-tasks
description: >
  Converts a Product Requirements Document (PRD) into vertical tracer-bullet tasks.
  Each task is a thin vertical slice that cuts through ALL integration layers end-to-end
  (UI → API → Service → DB) and is independently implementable by an AI agent — not
  horizontal groupings. Optionally explores the codebase to anchor tasks in real file
  paths and naming patterns. Quizzes the user to validate slice boundaries, then
  publishes a structured task breakdown to docs/tasks/.
  Triggers on: "break down this PRD", "slice this PRD into tasks", "create tasks from PRD",
  "turn PRD into issues", "vertical slices from PRD", "/forgekit:prd-to-tasks",
  "convert requirements to tasks", "PRD to issues", "task breakdown from requirements".
  Do NOT invoke for: general planning without a PRD (use brainstorm or task-planner),
  code review (use review-code), or implementing tasks (use code-gen or fix-issue).
disable-model-invocation: true
effort: high
argument-hint: '[prd-file-path]'
allowed-tools:
  - Read
  - Write
  - Glob
  - Grep
  - Bash
  - Agent
  - AskUserQuestion
---

## HARD CONSTRAINTS

**This skill writes ONE file: the tasks document in `docs/tasks/`. Nothing else.**

- DO NOT implement any code.
- DO NOT delegate to `code-gen`, `fix-issue`, or any implementation skill.
- Vertical slices must be end-to-end — never horizontal (no "build all UI" or "build all API" tasks).
- Each task must be independently implementable — one AI-agent-sized unit of work.
- Task IDs (`T1`, `T2`, …) are stable — never renumber; splits keep the original ID on the original concept and new tasks take the next unused number.

---

## Step 0 — Require PRD input

`$0` may be a path to a PRD file (e.g. `docs/prd/feature.md`, `PRD.md`) or absent.

**If `$0` is present**, read the file immediately. Confirm the title and scope before proceeding.

**If `$0` is absent**, check whether a PRD is already quoted or summarised in the conversation. If one is, use it.
Otherwise, use `AskUserQuestion`:

```
Question : "Where is the PRD you want to slice into tasks?"
Option 1 : label="Provide a file path"
           description="Enter the path to your PRD file (e.g. docs/prd/feature.md)"
Option 2 : label="Paste the PRD inline"
           description="I will use the PRD content already in the conversation"
Option 3 : label="Provide a URL or issue"
           description="Enter a GitHub issue URL, Notion link, or Confluence page"
```

- **"Provide a file path"** → reply with `"Enter the PRD file path:"` and wait; read that file.
- **"Paste the PRD inline"** → reply with `"Paste the PRD now:"` and wait; use the response as PRD content.
- **"Provide a URL or issue"** → fetch/read the content; use as PRD.

Output a one-line confirmation: `PRD loaded: "<title>" — <sentence summary>`. Stop and ask if content is unclear.

---

## Step 1 — Optionally explore the codebase

Use `AskUserQuestion`:

```
Question : "Should I explore the codebase to anchor tasks in real file paths and patterns?"
Option 1 : label="Yes, explore codebase"
           description="Scan key directories to ground tasks in actual paths and naming conventions"
Option 2 : label="Skip — greenfield or not needed"
           description="Draft tasks from the PRD only"
```

**If "Yes, explore codebase":**

Delegate to the `architect` agent. Compose the prompt dynamically — substitute `[PRD_TITLE]`
and `[PRD_SUMMARY]` with the title and 1-sentence summary confirmed in Step 0. Include a
3–5 sentence excerpt of the most feature-relevant section of the PRD so the architect knows
exactly what patterns to surface (the architect starts with a fresh context window and receives
ONLY what is in this prompt string).

```
PRD: [PRD_TITLE]
Feature scope: [PRD_SUMMARY]
Key PRD excerpt: [paste the 3–5 most relevant sentences from the PRD here]

Scan the codebase and return:

SECTION A — FACTS (no recommendations)
1. Tech stack: frontend framework, backend framework, DB/ORM, language
2. Key directory layout: where routes/controllers/handlers, services, repositories, and models live
3. Naming conventions: file naming pattern, class/function naming style
4. Existing patterns that this PRD feature will extend or touch (list actual file paths)

SECTION B — PREFACTORING OPPORTUNITIES
Apply Kent Beck's rule: "Make the change easy, then make the easy change."
List any targeted refactors (1–3 max) that would significantly simplify implementing the PRD
feature — e.g. extracting a shared helper, splitting an overloaded service, adding a missing
interface. For each: file path, what to change, why it reduces implementation friction.
Skip this section if no clear prefactoring win exists.

Keep the total response under 500 words.
```

Wait for the architect's response. Store it as `CODEBASE_CONTEXT`.
If the architect surfaces prefactoring opportunities in Section B, create T0-prefactor tasks
at the top of the slice list (before T1) so they are implemented first.

**If "Skip":** Set `CODEBASE_CONTEXT=""` and proceed.

---

## Step 2 — Draft vertical slices

Study the PRD and `CODEBASE_CONTEXT`. Produce a draft list of tracer-bullet tasks.

<vertical-slice-rules>
- **End-to-end, not horizontal**: each slice delivers a narrow but COMPLETE path through every layer (DB → Service → API → UI, with tests).
- **Walking skeleton first**: T1 (or T0-prefactor if architect flagged one) is the thinnest possible end-to-end path that exercises all integration layers — limited in scope but fully working.
- **Demoable / verifiable in isolation**: a completed slice can be shown to a stakeholder or verified by a test without needing other slices merged.
- **Prefactoring comes first**: if `CODEBASE_CONTEXT` Section B listed refactors, create those as T0-prefactor tasks before T1 so the implementation lands on clean foundations.
- **AI-agent-sized**: roughly 1–5 files per task. Tasks estimated Large (L) must be flagged for splitting in Step 3.
</vertical-slice-rules>

Ask the user with `AskUserQuestion` whether to group backend and frontend tasks separately. This STEP is very important!, since a team is combination of multiple engineers.
**If "NO"**: Never group "all UI tasks" or "all endpoints". Use this as part of `vertical-slice-rules`.

### Layer vocabulary (adapt to the detected stack)

| Layer             | Examples                                                                             |
| ----------------- | ------------------------------------------------------------------------------------ |
| UI                | Component, page, form, route (React / Vue / Next.js / Angular / Svelte / CLI output) |
| API               | Endpoint, controller, handler, resolver (REST / GraphQL / gRPC / tRPC)               |
| Service           | Business logic, validation, orchestration, use-case class                            |
| Repository / DAO  | Data access, ORM queries, DB client calls                                            |
| DB                | Migration, schema change, index, seed                                                |
| Infra             | Queue producer/consumer, cron job, background worker, webhook                        |
| Auth / Middleware | Guards, interceptors, auth checks, rate-limiting                                     |

List only the layers each task actually touches.

Produce the complete draft before proceeding to Step 3.

## Vertical Slices

<!-- one block per task, in T-number order -->

---

### T{N} — <Title>

**Parent**: <issue tracker link or "none">

**What to build**
<Concise end-to-end description — what the user sees or system does when this slice is done.
Describe behaviour, not layer-by-layer implementation. Avoid file paths (they go stale fast);
exception: paste a prototype snippet only if it encodes a decision prose cannot — trim to the
decision-rich parts only.>

**Type**: `[Backend`] or `[Frontend]`

**Layers touched**
`[UI]` → `[API]` → `[Service]` → `[Repository]` → `[DB]`

**Acceptance criteria**

- [ ] <Given … When … Then … or a direct, independently verifiable assertion>
- [ ] <2–5 checks>

**Blocked by**: — | T{N}

**Estimated size**: XS (1 file) | S (2–3 files) | M (3–5 files) | L (5+ files — flag for split)

---

---

## Step 3 — Quiz the user

Present the full draft as a numbered summary. For each slice show one line:
`T{N} — <Title> | Layers: [...] | Size: {XS/S/M/L} | Blocked by: {— or T{N}} | Stories: {R-ID list if available}`

Then immediately use `AskUserQuestion` (multiSelect: true):

```
Question : "Review the draft task breakdown — which of the following apply?"
(multiSelect: true)
Option 1 : label="Looks good"
           description="The slices are correct and complete — proceed to publish"
Option 2 : label="Some tasks are too large"
           description="Flag which ones and I will split them"
Option 3 : label="Tasks are missing"
           description="There are PRD requirements not covered by any task"
Option 4 : label="Dependencies are wrong"
           description="The Blocked by links need adjustment"
```

Handle each selection:

- **"Looks good"** — proceed to Step 4. (Can be combined with other selections that were already resolved.)
- **"Some tasks are too large"** — ask `"Which task IDs (e.g. T3, T5) should be split, and how?"` and wait; revise those tasks, keeping the original T-ID on the original concept; add new tasks with the next unused numbers; re-present the full list; re-run the quiz.
- **"Tasks are missing"** — ask `"Describe each missing behaviour:"` and wait; add new tasks at the end (next unused T-IDs); re-present the full list; re-run the quiz.
- **"Dependencies are wrong"** — ask `"Describe the correct dependency changes:"` and wait; update `Blocked by` fields; re-present; re-run the quiz.

Loop until the user selects only **"Looks good"** (or confirms no remaining issues after resolving other options).

---

## Step 4 — Publish tasks

**Output location.** First check whether the project's `CLAUDE.md` (or `AGENTS.md`) names a spec/task location and template. If so, use that directory (instead of `docs/tasks/`) and follow that template's shape. Then check `.gitignore` (Read it, or `git check-ignore <dir>`): if the output directory is ignored, warn the user that the tasks will not reach teammates and ask where to write instead.

Create the output directory and determine the file name:
Publish issues in dependency order (blockers first) so you can reference real issue identifiers in the "Blocked by" field.

```bash
mkdir -p docs/tasks
```

File: `docs/tasks/YYYY-MM-DD-<prd-slug>-tasks.md`
where `<prd-slug>` is a lowercase hyphenated slug of the PRD title, max 40 chars.

Use this exact structure:

```markdown
# Tasks: <PRD Title>

**Date**: YYYY-MM-DD
**Source**: <PRD file path | inline | URL>
**Status**: ready
**Stack**: <stack from CODEBASE_CONTEXT, or "unknown">

## Summary

| Task | Title | Size | Blocked by |
| ---- | ----- | ---- | ---------- |
| T1   | ...   | S    | —          |
| T2   | ...   | M    | T1         |

<!-- repeat the ### T{N} block above for every task in T-number order -->

_Generated by `/forgekit:prd-to-tasks` from <source>._
_To implement: `/forgekit:task-planner docs/tasks/<filename> T1` or `/forgekit:code-gen docs/tasks/<filename>`_
```

After writing the file, output this summary and **STOP**:

```
Tasks written: docs/tasks/YYYY-MM-DD-<prd-slug>-tasks.md
Slices: T1 … T{N}

To implement a task:
  /forgekit:fix-issue docs/tasks/<filename> T1   — full end-to-end workflow for one task
  /forgekit:code-gen docs/tasks/<filename>       — generate code for all tasks
  /forgekit:task-planner docs/tasks/<filename>   — deepen a task into an implementation plan
```

**This skill's work is done. Await the user's next command.**
