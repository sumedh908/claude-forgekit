---
name: forgekit:code-gen
description: >
  Invoke when writing or implementing new source code with business logic. Orchestrates
  one or more `code-gen-agent` instances to produce standards-compliant code with matching
  tests while keeping the main session context lean. When given a plan document, parses
  the dependency graph, groups units into topological execution waves, and dispatches
  parallel Agent calls per wave (sequential between waves). When more than 5 waves result
  from a long linear chain, contracts safe (fan-in=1/fan-out=1) runs into single batched
  agent calls to cut round-trips without losing parallelism or per-unit checkpoints. Each
  agent receives only its unit's (or batch's) context slice — never the full plan.
  Triggers on: "write a function", "implement this", "write code for", "create a
  [component|service|handler|class|hook|endpoint|module]", "add a new", "build a", or
  any request to produce new business-logic source code from scratch.
  Do NOT invoke for: reviewing existing code (use review-code), style-only cleanup (use
  clean-code-audit), generating empty folder/file boilerplate without logic (use scaffold-feature),
  end-to-end issue resolution from a ticket (use fix-issue), or multi-file refactoring (use refactor-code).
effort: medium
argument-hint: '[description | plan path [unit-id]]'
allowed-tools:
  - Read
  - Glob
  - Grep
  - Edit
  - Write
  - Bash
  - Agent
  - AskUserQuestion
---

## Step 1 — Route: plan-mode vs description-mode

`$0` is required. If absent, use `AskUserQuestion`:

```
Question : "What would you like me to generate?"
Option 1 : label="A new code unit"
           description="Describe the function, service, component, or module to build"
Option 2 : label="From a plan document"
           description="Provide a path to a docs/plans/*-plan.md and an optional unit ID (e.g. U1)"
```

Route on `$0` type:

- Path matching `docs/plans/*-plan.md` → **plan-mode** (Step 1b)
- Free-text description → **description-mode** (Step 2)

---

## Step 1b — Parse plan and build execution waves (plan-mode only)

Read **only** the `## Implementation Units` section from the plan document (do not load the
entire plan into context — locate and extract the section with a targeted read).

For each unit block, extract:

- Unit ID (e.g. `U1`)
- `Files:` list
- `Depends on:` value (dash `—` = no dependencies; otherwise a comma-separated list of unit IDs)
- `execution:` value (`parallel` or `sequential`; if missing, treat as `sequential` and emit a warning)

**Unit boundary:** a unit's block runs from its `- U<N>.` heading to the next line matching
`- U\d+\.` (any number — U-IDs can have gaps, e.g. U3 → U5) or the end of `## Implementation
Units`. Never assume the next heading is `<N+1>`.

**Collision check:** scan all `Files:` entries across units that would be in the same wave. If two
units list the same file path, auto-demote the later one (higher U-ID) to the next wave and log:

```
⚠ U<N> demoted to wave <M+1>: shares <file> with U<K> in wave <M>
```

**Topological wave grouping (Kahn's algorithm):**

- Wave 1 = units with no dependencies (`Depends on: —`)
- Wave N = units whose every listed dependency belongs to waves 1..N-1
- Units missing from any wave (cycle) → surface an error and halt

**Single-unit targeting:** if a unit ID was included in `$0` (e.g. `docs/plans/my-plan.md U3`),
extract only that unit and skip directly to Step 5 with a single-agent dispatch.

---

## Step 1c — Wave batching (only when total wave count from Step 1b is > 5)

Skip this step entirely when there are ≤ 5 waves. Otherwise read
`skills/code-gen/wave-batching.md` for the full contraction rule and apply it: safely
contract runs of consecutive waves linked by fan-in=1/fan-out=1 edges into batches of ≤ 4
units each, dispatched as one `code-gen-agent` call per batch (payload format in Step 3).
Waves with real fan-out/fan-in are left untouched.

---

## Step 2 — Detect stack (for context slice)

If stack is explicit in CLAUDE.md or the plan, use it. Otherwise run the standard detection
from `skills/shared/stack-detection.md`. That file contains the detection script and also
covers test runner and DB layer detection (both are needed for the context slice in Step 3).

---

## Step 3 — Assemble minimal context slice

Pass **only what the agent cannot discover itself**. The context slice the skill constructs is:

```
Unit: <unit ID>
Plan: <plan path>
Stack: <detected STACK value from Step 2>
DB: <detected DB value from Step 2>
---
<unit section text extracted from the plan>
```

`Plan:` is for the agent's output-summary logging only — the agent must never open the file.

**Extracting the unit section:** targeted-read the plan using the Step 1b unit boundary rule and
include only that slice — never the full plan.

**Batch payload (for a dispatch group formed in Step 1c):** see `skills/code-gen/wave-batching.md`
for the `Chain:` header format that replaces `Unit:` when sending a batched group's units to one agent.

---

## Step 4 — Confirm dispatch plan

Before dispatching any agents, present the execution plan via `AskUserQuestion`:

```
Question: "Ready to dispatch code-gen-agent(s). Here is the execution plan:"
<List each dispatch group in order — ordinary waves as "Wave N: U<x>, U<y> (parallel)",
 batched groups from Step 1c as "Batch N (single agent call): U<a> → U<b> → U<c> (sequential chain)" —
 with each unit's target files>
Option 1: label="Proceed", description="Dispatch agents as shown"
Option 2: label="Adjust", description="I want to change scope or file targets before proceeding"
```

If the user adjusts scope, update the wave grouping (re-run Step 1c if the count changed) and re-confirm.

---

## Step 5 — Dispatch code-gen-agent(s)

### Plan-mode — all dispatch groups

For each dispatch group in order (ordinary waves and batched groups from Step 1c, interleaved
in their original topological order):

1. **Ordinary wave:** for each unit in the wave, construct the minimal context slice (format
   from Step 3). **Dispatch all units in the wave as parallel Agent tool calls in a single
   message.** Each call uses agent type `code-gen-agent` and receives the unit's context slice
   as its prompt.

2. **Batched group:** construct the single batch payload (Chain format from Step 3) covering
   all units in the batch, in order. **Dispatch exactly one Agent tool call** of type
   `code-gen-agent` with that payload — it implements every unit in the batch sequentially
   within its own turn and returns one `## Unit Complete`/`## Unit Blocked` block per unit.

3. **Wait for every agent dispatched in this group to complete before starting the next group.**
   This is a hard barrier — the next group's agents may depend on files written in this group.

4. If any agent returns an error, a `### Chain halted` note, or asks a clarifying question,
   surface it to the user before proceeding. On a halted chain, never redispatch a unit
   already marked `## Unit Complete`; once the block is resolved, re-dispatch the blocked
   unit together with every tail unit listed under `### Chain halted`.

### Plan-mode — single unit (unit ID given in $0)

Dispatch one Agent call with the context slice for the targeted unit.

### Description-mode

Dispatch one Agent call with the context slice:

- The free-text description
- `Stack: <detected label from Step 2>`
- `DB: <detected label from Step 2>`

---

## Step 6 — Clean-code audit (optional, ask first)

**Never run the audit without the user's explicit permission.** After all agents have finished,
call `AskUserQuestion`:

```
Question : "Code generation complete. Run a clean-code audit on the generated changes?"
Option 1 : label="Yes, run audit"
           description="Invoke /forgekit:clean-code-audit --diff once on everything this run generated or modified"
Option 2 : label="No, skip"
           description="Skip the audit — I can run /forgekit:clean-code-audit myself later"
```

- **"No, skip"** → go to Step 7.
- **"Yes, run audit"** → invoke `/forgekit:clean-code-audit --diff` once, on the complete output (not
  per-agent); `--diff` scopes it to uncommitted changes, i.e. this run's output. Surface the findings; if the user acknowledges them, dispatch `code-gen-agent` with the
  needed context to address them. Done when no findings remain or all are acknowledged.

---

## Step 7 — Compliance checklist

After all waves complete, assemble the checklist from each agent's output report — do not re-read
generated files. A batched agent's return holds one `## Unit Complete` block per unit; walk all of
them. If a report does not address an item for a unit, mark ✗ and dispatch a targeted fix request to
the same agent. Do not advance to Step 8 until every item is ✓ or a fix is confirmed.

Plan-mode only: verify the changes match the plan, and for the two plan-fidelity items do a single
targeted read of `## Context & Decisions` and `## Risks & Dependencies` (once, not per unit). For each
bullet naming a file or module in a dispatched unit's `Files:` list, confirm that unit's output
reflects it; if not, mark ✗ and dispatch a targeted fix request. Skip these in description-mode.

Output (✓ or ✗ per item; for any ✗ explain and send a targeted fix request to the agent):

- [ ] Naming matches project style
- [ ] Functions ≤ 30 lines
- [ ] Strict typing / no `any`
- [ ] Errors handled explicitly
- [ ] No magic numbers/strings
- [ ] No hardcoded secrets
- [ ] Input validated at boundaries
- [ ] DB queries parameterised (if applicable)
- [ ] Tests generated for every unit
- [ ] Public API documented (if applicable)
- [ ] Reflects relevant plan decisions (plan-mode only)
- [ ] Addresses relevant risk mitigations (plan-mode only)

---

## Step 8 — Wiki update (optional, ask first)

**Never run `/project-wiki` without the user's explicit permission.**

```bash
[ -d docs/wiki ] && echo "wiki_exists"
```

If `docs/wiki/` exists, call `AskUserQuestion`:

```
Question : "Would you like to document this in the project wiki?"
Option 1 : label="Yes, update wiki"
           description="Invoke /project-wiki to add or refresh documentation for this area"
Option 2 : label="No, skip"
           description="Skip wiki update for now"
```

- **"Yes, update wiki"** → invoke `/project-wiki update <feature-name>`.
- **"No, skip"** → done.
