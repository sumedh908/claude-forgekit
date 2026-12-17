---
name: forgekit:brainstorm
description: >
  Interactive requirements-gathering session before planning. Asks targeted clarifying
  questions, captures scope, actors, and acceptance criteria with structured IDs, and
  writes a requirements doc that feeds directly into /forgekit:task-planner.
  Triggers on: "brainstorm", "define requirements", "think through this", "help me scope",
  "what should we build", "requirements for", or any request to define a feature before
  implementation.
  Do NOT invoke for: implementing code (use code-gen or fix-issue), reviewing code
  (use code-review), or planning when requirements are already clear (use task-planner directly).
disable-model-invocation: true
effort: medium
argument-hint: '[feature idea or topic]'
allowed-tools:
  - Read
  - Write
  - Glob
  - Agent
  - AskUserQuestion
  - WebFetch
  - WebSearch
---

## Step 1 — Understand the topic

`$0` is the feature idea or topic. If absent, use `AskUserQuestion`:

```
Question : "What would you like to brainstorm?"
Option 1 : label="A new feature idea"
           description="Start from scratch with a concept you have in mind"
Option 2 : label="An existing issue or ticket"
           description="Provide a GitHub issue URL or ticket ID to brainstorm around"
Option 3 : label="A rough concept to define"
           description="Describe something vague and I will help structure it into requirements"
```

- **"A new feature idea"** → reply with `"Describe the feature idea:"` and wait; use the response as the topic
- **"An existing issue or ticket"** → reply with `"Paste the issue URL or ticket ID:"` and wait; read the issue as context
- **"A rough concept to define"** → reply with `"Describe your concept:"` and wait; use the response as the topic

Read any referenced files (design doc, GitHub issue, ticket) if a path or URL is provided in `$0`. Identify what is already known vs. unknown.

---

## Step 1.5 — Light codebase grounding

Skip this step if the topic is purely conceptual (e.g. a greenfield idea with no existing code to relate to).

Otherwise, dispatch one `Explore` agent (thoroughness: quick) to check whether something related already exists — grep for the topic's likely feature name, route, model, or class name; read only the files that match; do not go deeper than needed to answer "does this already exist, and if so, where." Return a short brief, not a research report.

Use the brief to ground Step 2's questions in reality (e.g. "extend the existing X" vs. "build separately") instead of asking generic questions in a vacuum.

---

## Step 2 — Ask clarifying questions (interview mode)

Interview across these three dimensions in order, one `AskUserQuestion` call per dimension — not one batched call. Each call should reflect what was learned from the previous answer and from the Step 1.5 brief. Ask only the questions where the answer is genuinely unknown — skip a dimension entirely if it's already clear from Step 1 or the Step 1.5 brief.

**1. Goal & problem:**

- What user problem does this solve? (Avoid solution framing — focus on the pain.)
- Who are the primary actors? (End user, admin, background job, external service?)

**2. Scope** (informed by the goal answer and the grounding brief):

- What is explicitly OUT of scope for this iteration?
- Are there constraints to honour? (Existing APIs, data models, auth rules, performance budgets)
- If Step 1.5 found a related existing feature, ask directly: extend it, or build separately?

**3. Success** (informed by the scope answer):

- What does "done" look like? (3–5 concrete acceptance examples: given X, when Y, then Z)

At most 4 questions across the whole interview — stop asking once every dimension is resolved, even if that's before round 3.

---

## Step 3 — Write requirements document

**Output location.** Before writing, check whether the project's `CLAUDE.md` (or `AGENTS.md`) names a spec location and template. If so, write there and follow that template's shape instead of the defaults below (substitute that directory for `docs/brainstorms/`). Then Read `.gitignore`: if the output directory is ignored, warn the user that the document will not reach teammates and ask where to write instead.

Create `docs/brainstorms/YYYY-MM-DD-<topic-slug>-requirements.md`.

Use this structure exactly:

```markdown
# Requirements: <Feature Name>

**Date:** YYYY-MM-DD
**Status:** draft

## Problem Statement

[One paragraph: the pain being solved and why it matters.]

## Requirements

- R1. [Concrete requirement — what the system must do]
- R2. ...

## Actors

- A1. [Actor name] — [role in this feature]
- A2. ...

## Acceptance Examples

- AE1. Given [A1] does [action], [expected outcome]
- AE2. ...

## Out of Scope

- [Explicitly excluded item]

## Open Questions

- [ ] [Question that needs resolution before or during planning]
```

Rules:

- Every requirement starts with `R<N>.` — never renumber existing IDs.
- Every actor starts with `A<N>.`
- Every acceptance example starts with `AE<N>.` and follows given/when/then form.
- Minimum: 2 requirements, 1 actor, 3 acceptance examples.

---

## Step 4 — Handoff to task-planner

After writing the doc, present the path and suggest next step:

```
Requirements doc written: docs/brainstorms/YYYY-MM-DD-<topic>-requirements.md

Next: run `/forgekit:task-planner docs/brainstorms/YYYY-MM-DD-<topic>-requirements.md`
```
