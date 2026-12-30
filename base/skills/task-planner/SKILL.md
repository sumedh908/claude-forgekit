---
name: forgekit:task-planner
description: >
  Creates a structured implementation plan for any feature, fix, or refactor. Researches
  the codebase via the architect agent, writes a durable plan to docs/plans/ with stable
  U-IDs, test scenarios per unit, and a confidence check. Consolidates oversized unit sets
  (>10) via safe chain merging so execution stays fast. Also deepens an existing plan
  on request.
  Triggers on: "plan this", "deepen the plan", or when a brainstorm requirements doc is
  ready to be planned.
  Do NOT invoke for: implementing code (use code-gen or tdd), gathering requirements
  before planning (use brainstorm first), or one-step tasks that need no breakdown.
effort: medium
argument-hint: '[feature description | issue URL | requirements doc path | plan path to deepen]'
allowed-tools:
  - Read
  - Write
  - Glob
  - Grep
  - Bash
  - Agent
  - WebSearch
  - WebFetch
  - AskUserQuestion
---

## HARD CONSTRAINTS — read before any step

**This skill writes ONE file: the plan document in `docs/plans/`. Nothing else.**

- DO NOT call `EnterPlanMode` or `ExitPlanMode` — those trigger Claude's native planning mode and allow file edits; use `AskUserQuestion` for scope confirmation instead.
- DO NOT edit, create, or delete any source file, config, or test file.
- DO NOT implement any code, even as an example inside the plan.
- DO NOT delegate to `code-gen`, `tdd`, or any implementation skill.

## U-ID stability rule

Implementation units are labelled `U1`, `U2`, `U3`, etc. **Never renumber existing IDs.** Splits keep the original U-ID on the original concept; new units take the next unused number; deletions leave gaps. Gaps are fine — never backfill them.

---

## Step 0 — Parse input

Detect mode from `$0`:

| Input type                                   | Mode                                                       |
| -------------------------------------------- | ---------------------------------------------------------- |
| Path to `docs/plans/*-plan.md` (or "deepen") | **Deepen** — read the existing plan, skip to Step 3        |
| Path to `docs/brainstorms/*-requirements.md` | **Origin-sourced** — read R/A/AE IDs, use as primary input |
| GitHub issue URL or `#N`                     | **Issue-sourced** — `gh issue view $0 --json title,body`   |
| Plain description                            | **Bootstrap** — use `$0` directly                          |

If `$0` is empty, use `AskUserQuestion`:

```
Question : "What would you like to plan?"
Option 1 : label="Feature or task description"
           description="Describe the feature or fix in plain text — Bootstrap mode"
Option 2 : label="Requirements document"
           description="Provide a path to a docs/brainstorms/*-requirements.md — Origin-sourced mode"
Option 3 : label="GitHub issue"
           description="Provide an issue ID (e.g. #123) or URL — Issue-sourced mode"
Option 4 : label="Deepen an existing plan"
           description="Provide a path to a docs/plans/*-plan.md to extend"
```

- **"Feature or task description"** → reply with `"Describe the feature or task:"` and wait; use the response as `$0` in Bootstrap mode
- **"Requirements document"** → reply with `"Enter the requirements doc path:"` and wait; use the response as `$0` in Origin-sourced mode
- **"GitHub issue"** → reply with `"Enter the issue ID or URL:"` and wait; use the response as `$0` in Issue-sourced mode
- **"Deepen an existing plan"** → reply with `"Enter the plan document path:"` and wait; use the response as `$0` in Deepen mode

---

## Step 1 — Research the codebase

Discover incrementally before synthesizing. Dispatch 1 `Explore` agent for a narrow task, up to 3 in parallel for a wide-scope one — each with a specific search focus, narrow-first:

1. Grep for the function name, class name, error message, or route that anchors the task — this tells you which files are relevant.
2. Read only those files to understand structure; follow imports to discover related files.
3. Grep again to trace usage. If a wrapper or re-export turns up, grep for that name across the codebase to find all consumers.
4. Stop once the relevant file set is known — don't read files a previous step didn't point to.

Then fork the `architect` agent, passing the Explore brief(s) as known context so it doesn't re-derive file discovery:

```
Research the codebase for planning context. Known relevant files/patterns from prior discovery: <Explore brief(s)>
Return:
1. Architectural boundaries and constraints to honour
2. Any existing code that will be extended or replaced
3. Anything the prior discovery missed that changes the picture
Keep the response focused on facts — no recommendations yet.
```

Wait for the architect's research summary before proceeding.

---

## Step 2 — Confirm scope (interview mode)

Walk down each branch of the design tree with the user, one `AskUserQuestion` call per branch — not one batched summary — resolving dependencies between decisions one-by-one. For each question provide a recommended answer. If a branch can be resolved by exploring the codebase instead, dispatch `Explore` first and only ask the user if Explore can't resolve it.

Once every branch is resolved, call `AskUserQuestion` once more with a single question presenting the accumulated one-paragraph scope summary:

- What is in scope for this plan
- What is explicitly out of scope
- Any call-outs: forks where a reasonable engineer might choose differently

Offer two options: **"Looks good — write the plan"** and **"Let me adjust scope"**. If the user adjusts scope, incorporate the feedback and re-confirm before proceeding. Do not proceed to Step 3 until the user selects "Looks good — write the plan".

---

## Step 3 — Write the plan document

**Output location.** Before writing, check whether the project's `CLAUDE.md` (or `AGENTS.md`) names a spec/plan location and template. If so, write there and follow that template's shape instead of the defaults below (substitute that directory for `docs/plans/` throughout). Then Read `.gitignore`: if the output directory is ignored, warn the user that the plan will not reach teammates and ask where to write instead.

Determine the next available sequence number `NNN` in `docs/plans/`:

```bash
echo $(( $(ls docs/plans/ 2>/dev/null | grep "^$(date +%Y-%m-%d)" | wc -l) + 1 ))
```

Create `docs/plans/YYYY-MM-DD-NNN-<type>-<name>-plan.md` where `<type>` is `feat`, `fix`, `refactor`, or `chore`.

Use this structure exactly:

```markdown
# Plan: <Feature / Task Name>

**Date:** YYYY-MM-DD
**Status:** draft
**Origin:** <requirements doc path | issue URL | description>

## Context & Decisions

[Decisions that are locked in, with rationale. Written as statements, not questions.
Each decision should be actionable: "Use X because Y" not "Consider X".]

## Scope

**In scope:**

- ...

**Out of scope:**

- ...

## Implementation Units

- U1. **<Unit Name>** — <one-line description>
  - Files: `path/to/file`
  - Depends on: — (or U<N> if blocked by another unit)
  - execution: parallel | sequential ← `parallel` when `Depends on: —`; `sequential` when it lists any dependency
  - Test scenarios:
    - Happy path: [input → expected output]
    - Edge case: [boundary, nil, or concurrent input → expected handling]
    - Error path: [invalid input or downstream failure → expected response]

- U2. **<Unit Name>** — ...

## Risks & Dependencies

- [Risk + mitigation strategy]

## Open Questions

- [ ] [Question that needs resolution before or during implementation]
```

Rules:

- Every unit has at least one test scenario per category (happy path, edge case, error path).
- Decisions in "Context & Decisions" are statements, not options to consider.
- Do not write implementation code, method signatures, or shell steps in the plan — those belong at execution time.
- Minimum: 1 decision, 2 units, 1 risk.
- **Granularity — default to vertical slices, not horizontal layers.** A single unit's `Files:` list may legitimately span model + repository + service + controller for one capability when they're naturally built together — don't split a slice into one unit per architectural layer just for tidiness. Split into separate units only when a piece is independently useful in parallel with other work, or the slice is unreasonably large for one execution pass. Target 5-10 units for a typical feature-sized plan; treat drafting past 10 as a signal to consolidate (Step 3b), not as the normal outcome.

If deepening an existing plan: read current U-IDs, add new units from the next unused number, strengthen thin test scenarios, resolve open questions where possible.

---

## Step 3b — Consolidate oversized unit sets (only if drafted units > 10)

Skip this step entirely when the plan has ≤10 units.

**Merge condition — safe chain contraction only:** merge unit A into unit B only when their `Depends on:` edge is a pure 1-in/1-out link — B's _only_ dependency is A, and A has no other unit depending on it (fan-in=1, fan-out=1 on that edge). This is lossless: a fan-out=1 edge was never enabling parallelism, so contracting it never removes real concurrency. Never merge across a fan-out (A has other dependents) or fan-in (B has other dependencies) boundary — that would couple unrelated work and destroy legitimate parallel execution, trading isolation for a smaller number.

**Merge mechanics**, respecting the U-ID stability rule above:

- Keep the lower U-ID as the merged unit's ID; the higher U-ID is retired (leaves a gap, per the existing gap rule — never backfill).
- Union the `Files:` lists.
- Union test scenarios, deduping near-identical entries; keep at least one per category (happy/edge/error).
- Recompute `Depends on:` as (A's `Depends on:` ∪ B's `Depends on:`) minus A's own U-ID — mechanically: union both lists, then strip any entry equal to the retired U-ID. A retired U-ID must never appear in any surviving unit's `Depends on:`.
- Set `execution: sequential` if the merged unit still has any external dependency, `parallel` if `Depends on: —`.

**Repeat** until the unit count is ≤ 10 **or** no fan-in=1/fan-out=1 edge remains to contract — whichever comes first. Do not force-merge units connected by a fan-out or fan-in edge just to hit the target count; a plan with genuine parallel branches may legitimately stay above 10 units.

Record the outcome for the Step 5 summary, e.g.: `Units: U1 ... UN (consolidated from <original count>; merged U2+U3→U2, U6+U7+U8→U6)`. If no merge was possible or needed, omit the note.

---

## Step 4 — Confidence check

After writing the plan, re-invoke the `architect` agent with this prompt:

```
Review this plan for thin sections: docs/plans/<plan-path>
Identify:
1. Any implementation unit with missing or vague test scenarios
2. Any decision that is still open (not locked in)
3. Any risk that has no mitigation
4. Any unit that breaks a boundary, or leaves data ownership, a contract or a failure path undecided
Return a short list of findings — 5 items max.
```

Incorporate findings: strengthen identified test scenarios, lock open decisions, add missing mitigations. Update the plan file.

---

## Step 5 — Present next steps

After the plan is written and confidence-checked, output this summary and **STOP**. Do not invoke any other skill or make any further changes.

```
Plan written: docs/plans/YYYY-MM-DD-NNN-<type>-<name>-plan.md
Units: <comma-separated list of actual surviving U-IDs — gaps expected, never render as a
"U1 ... UN" contiguous range> (<count> total) [consolidated from <original count>; merged
U<a>+U<b>→U<a>, ... — only if Step 3b ran]

To implement, run one of:
  /forgekit:scaffold-feature docs/plans/<plan-path>   — scaffold the folder structure
  /forgekit:code-gen docs/plans/<plan-path> U1        — implement a specific unit
  /forgekit:tdd docs/plans/<plan-path> U1             — implement test-first (red→green→refactor per unit)
```

**This skill's work is done. Await the user's next command.**
