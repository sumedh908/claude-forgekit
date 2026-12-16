# Wave batching reference (Step 3 / Step 5 / Step 1c)

This file covers two independent batching passes that both feed the same shared unit cap:

- **Intra-wave batching (`Batch:` payload, unconditional):** every ordinary wave with more
  than one unit is dispatched as a single `code-gen-agent` call, since units placed in the
  same topological wave are independent by construction (no unit in a wave depends on another
  unit in that wave — Step 1b's collision check even demotes same-file conflicts out of the
  wave). Read the "Intra-wave batching" section below any time Step 5 handles a multi-unit
  ordinary wave.
- **Cross-wave chain contraction (`Chain:` payload, only when Step 1b produced more than 5
  waves):** merges consecutive _waves_ linked by a strict fan-in=1/fan-out=1 dependency into
  one call, to cut down the number of sequential round-trip barriers on long linear plans.
  Read the "Chain contraction" section below only when Step 1b's wave count is > 5.

Both passes share the same **4-unit-per-call cap** (see below) and both dispatch exactly one
`code-gen-agent` call per resulting batch/chain — they differ only in whether the grouped
units are independent (`Batch:`) or dependent-in-order (`Chain:`).

## Shared cap: 4 units per agent call

Whether contracting a dependency chain across waves or batching an independent wave, no single
`code-gen-agent` call carries more than 4 units. A wave or chain longer than 4 splits into
consecutive calls of ≤ 4 units — split boundaries only need to satisfy the cap, nothing else.

---

## Intra-wave batching — independent units, same wave

Applies to **every** ordinary wave from Step 1b that contains more than one unit, regardless
of total wave count (no >5 gate — this isn't about round-trip count, it's about not paying a
full agent dispatch per unit for work that has no ordering dependency).

**Why this is safe:** a wave's units, by the Kahn's-algorithm grouping in Step 1b, have no
dependency edges between them — if U<i> depended on U<j> in the same wave, U<i> would have
been placed in a later wave. Bundling them into one agent's turn changes nothing about
correctness; it only removes the redundant per-agent fixed cost (re-reading CLAUDE.md/AGENTS.md,
re-loading stack conventions) that today gets paid once per unit instead of once per wave.

**Payload (Step 3 context slice for an intra-wave batch):**

Extract each member unit's section using the unit boundary rule (`code-gen/SKILL.md` Step 1b:
next `- U\d+\.` heading or end of `## Implementation Units`), then concatenate the slices in
the wave's listed order under one `Batch:` header:

```
Batch: <N units, independent>
Plan: <plan path>
Stack: <detected STACK value from Step 2>
DB: <detected DB value from Step 2>
---
### Unit 1: <U-ID>
<unit section text>
---
### Unit 2: <U-ID>
<unit section text>
---
...
```

**Failure semantics — the key difference from `Chain:`:** because these units are independent,
one unit hitting `## Unit Blocked` must **not** halt the others. The agent processes every unit
in the batch regardless of a sibling's outcome and returns one `## Unit Complete`/`## Unit
Blocked` block per unit — never a `### Chain halted` note (that block is `Chain:`-only).

**Splitting an oversized wave:** if a wave has more than 4 units, split it into consecutive
`Batch:` payloads of ≤ 4 units each (order doesn't matter within the split, since the units are
independent) and dispatch each split's Agent call in parallel — e.g. an 8-unit wave becomes 2
parallel Agent calls of 4 units, not 8 calls of 1 or 1 call of 8.

**Trivial case:** a wave with exactly one unit is not wrapped in `Batch:` machinery — dispatch
it with the plain `Unit:` payload as usual.

---

## Chain contraction — safe linear chains only (Step 1c, only when Step 1b produced more than 5 waves)

Same safety condition `task-planner` Step 3b uses to consolidate units, applied per edge
between consecutive waves: contract the edge between unit A (earlier wave) and unit B (later
wave) only when it is a pure 1-in/1-out link — B's only dependency is A, and A has no other
unit depending on it (fan-in=1, fan-out=1 on that edge). This is lossless: a fan-out=1 edge
was never enabling parallelism, so contracting it never removes real concurrency.

Build a maximal run by walking forward from any wave and adding the next wave only while its
contraction edge qualifies. Each wave in the run (except the run's first wave) must itself
have exactly one unit — but the run's _first_ wave may follow any wave, single- or
multi-unit; only the A→B edge into the first wave's unit is checked, never that unit's own
upstream. Example: waves `W1(U1)`, `W2(U2,U3)`, `W3(U4)`, `W4(U5)`, `W5(U6)`, `W6(U7)` where
U4→U5→U6→U7 is a strict chain — U4 depends on U2 (a fan-out=1 edge from U2's perspective is
irrelevant here; what matters is U5/U6/U7 each having exactly one upstream dependency that is
the immediately preceding unit) so `W3-W6` still contracts into one batch even though `W2` is
a 2-unit wave.

Waves containing more than one unit (real fan-out) are never absorbed _into_ a run beyond
being its non-contracting predecessor, and a unit with more than one upstream dependency
(fan-in) never starts or continues a run. Those waves instead go through intra-wave batching
above — one `Batch:` call (or split calls, if > 4 units) per wave. Never contract across a
fan-out or fan-in boundary; doing so couples independent units and destroys isolation for the
sake of a smaller number.

Each contracted run is capped at the shared 4-unit limit above and becomes one dispatch group,
assigned to a single `code-gen-agent` call carrying all its units' slices in order (`Chain:`
payload format below) — replacing what would have been N separate wave round-trips with one
agent turn.

## If the count is still > 5

If the number of dispatch groups (batches + untouched multi-unit waves) is still > 5 after
contraction, leave it as-is — the plan has genuine parallel branches. Log:

```
⚠ N dispatch groups remain after chain contraction — remaining waves have real fan-out/fan-in
```

## Logging every batch formed

```
⚠ Waves W<i>-W<j> batched into one code-gen-agent call (U<a>..U<b>, sequential chain)
```

## Batch payload (Step 3 context slice for a batched dispatch group)

Extract each member unit's section using the same boundary rule as the single-unit payload
(`code-gen/SKILL.md` Step 1b: next `- U\d+\.` heading or end of `## Implementation Units`),
then concatenate the slices, in dependency order, under one `Chain:` header instead of one
`Unit:` header per agent:

```
Chain: <N units, sequential>
Plan: <plan path>
Stack: <detected STACK value from Step 2>
DB: <detected DB value from Step 2>
---
### Unit 1: <U-ID>
<unit section text>
---
### Unit 2: <U-ID>
<unit section text>
---
...
```
