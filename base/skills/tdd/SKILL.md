---
name: forgekit:tdd
description: >
  Test-driven development using red-green-refactor and tracer-bullet cycles. Reads project
  context and stack conventions first, then builds one behavior at a time: write a failing
  test, make it pass with minimal code, refactor only once green.
  Triggers on: "test-first", "red-green-refactor", "TDD", "write tests before code",
  "tracer bullet test", "write a test then implement", "test-driven", "failing test first".
  Do NOT invoke for: reviewing existing code (use review-code), implementing without tests
  (use code-gen), style-only cleanup (use clean-code-audit), or multi-file refactoring
  without tests.
model: claude-sonnet-5-5
effort: high
argument-hint: '[description | plan path [unit-id]]'
context: fork
allowed-tools:
  - Read
  - Glob
  - Grep
  - Edit
  - Write
  - Bash
  - AskUserQuestion
---

# Test-Driven Development

## Step 0 — Read Project Context First (MANDATORY)

Before detecting stack or writing any test, you MUST:

1. **Read `CLAUDE.md`** (or `.claude/CLAUDE.md`, or any nested `<subdir>/CLAUDE.md`) to understand
   declared tech stack, naming patterns, and any explicit testing rules or conventions.
2. **Read `AGENTS.md`** if present, for additional project constraints.
3. Use the stack/testing information from CLAUDE.md as the **authoritative source** for all
   subsequent steps.

---

## Step 1 — Understand what to build test-first

`$0` may be a plain feature/bug description, or a path to a plan document (optionally followed
by a unit ID, e.g. `docs/plans/foo-plan.md U3`).

If `$0` is absent, use `AskUserQuestion`:

```
Question : "What would you like to build test-first?"
Option 1 : label="Feature description"
           description="Describe the feature or bug to build test-first in plain text"
Option 2 : label="Plan document"
           description="Provide a path to a docs/plans/*-plan.md and optional unit ID (e.g. U3)"
```

- **"Feature description"** → reply with `"Describe what to build test-first:"` and wait; use the
  response as `$0`
- **"Plan document"** → reply with `"Enter the plan document path (and optional unit ID):"` and
  wait; set `$0=<response>` and proceed to plan handling below

**Plan document** (`docs/plans/*-plan.md [unit-id]`): do a targeted read — if a unit ID is given,
locate and extract only that unit's block (from its `- U<N>.` heading to the next `- U<N+1>.` or
end of `## Implementation Units`); otherwise extract the whole `## Implementation Units` section.
Do not load the full plan document.

**Plain description**: use `$0` directly; ask one clarifying question if scope is ambiguous.

Extract: the behaviors/acceptance criteria to test, and any `Test scenarios:` already listed for
the unit.

---

## Step 2 — Detect stack (for context slice)

If stack is explicit in CLAUDE.md or the plan, use it. Otherwise run the standard detection
from `skills/shared/stack-detection.md`. That file contains the detection script and also
covers test runner and DB layer detection (both are needed for the context slice in Step 3).

---

## Step 3 — Inspect testing conventions

```bash
find . -type f \( -name "*.test.*" -o -name "*.spec.*" -o -path "*__tests__*" \) \
  | grep -v node_modules | grep -v .git | head -10
```

Read a couple of matches to record: co-location pattern (colocated `*.test.*` vs a separate
`__tests__/` folder), file naming convention, and assertion/mocking style already in use. Also
read `CONTEXT.md` (if it exists) so test names and interface vocabulary match the project's
domain language, and respect ADRs in the area you're touching.

---

## Philosophy

**Core principle**: Tests should verify behavior through public interfaces, not implementation details. Code can change entirely; tests shouldn't.

**Good tests** are integration-style: they exercise real code paths through public APIs. They describe _what_ the system does, not _how_ it does it. A good test reads like a specification - "user can checkout with valid cart" tells you exactly what capability exists. These tests survive refactors because they don't care about internal structure.

**Bad tests** are coupled to implementation. They mock internal collaborators, test private methods, or verify through external means (like querying a database directly instead of using the interface). The warning sign: your test breaks when you refactor, but behavior hasn't changed. If you rename an internal function and tests fail, those tests were testing implementation, not behavior.

**Tautological tests** restate the implementation inside the assertion, so they pass by construction and give zero confidence. When the expected value is computed the way the code computes it — `expect(add(a, b)).toBe(a + b)`, snapshotting a figure you derived by hand the same way the code does, asserting a constant equals itself — the test can never disagree with the code: break the code wrong and the assertion breaks wrong with it. The expected value must come from an independent source of truth — a known-good literal, a worked example, the spec.

See [tests.md](tests.md) for examples and [mocking.md](mocking.md) for mocking guidelines.

## Anti-Pattern: Horizontal Slices

**DO NOT write all tests first, then all implementation.** This is "horizontal slicing" - treating RED as "write all tests" and GREEN as "write all code."

This produces **crap tests**:

- Tests written in bulk test _imagined_ behavior, not _actual_ behavior
- You end up testing the _shape_ of things (data structures, function signatures) rather than user-facing behavior
- Tests become insensitive to real changes - they pass when behavior breaks, fail when behavior is fine
- You outrun your headlights, committing to test structure before understanding the implementation

**Correct approach**: Vertical slices via tracer bullets. One test → one implementation → repeat. Each test responds to what you learned from the previous cycle. Because you just wrote the code, you know exactly what behavior matters and how to verify it.

```
WRONG (horizontal):
  RED:   test1, test2, test3, test4, test5
  GREEN: impl1, impl2, impl3, impl4, impl5

RIGHT (vertical):
  RED→GREEN: test1→impl1
  RED→GREEN: test2→impl2
  RED→GREEN: test3→impl3
  ...
```

## Workflow

### 1. Planning

Before writing any code:

- [ ] Confirm with user what interface changes are needed
- [ ] Confirm with user which behaviors to test (prioritize)
- [ ] Identify opportunities for deep modules (small interface, deep implementation) — run the `architect` agent with the prompt below
- [ ] List the behaviors to test (not implementation steps)
- [ ] Get user approval on the plan

```
Advise on the interface for this work, before any code is written: <what will be built>
Files involved: <paths>
Behaviors to test: <list>
Return, in under 300 words:
1. The interface you recommend, and what it hides (module depth)
2. What would make it hard to test through that interface alone, and how to avoid it
3. Any existing module that should be extended instead
```

Ask: "What should the public interface look like? Which behaviors are most important to test?"

**You can't test everything.** Confirm with the user exactly which behaviors matter most. Focus testing effort on critical paths and complex logic, not every possible edge case.

### 2. Tracer Bullet

Write ONE test that confirms ONE thing about the system:

```
RED:   Write test for first behavior → test fails
GREEN: Write minimal code to pass → test passes
```

This is your tracer bullet - proves the path works end-to-end.

### 3. Incremental Loop

For each remaining behavior:

```
RED:   Write next test → fails
GREEN: Minimal code to pass → passes
```

Rules:

- One test at a time
- Only enough code to pass current test
- Don't anticipate future tests
- Keep tests focused on observable behavior

### 4. Refactor

After all tests pass, look for [refactor candidates](refactoring.md):

- [ ] Extract duplication
- [ ] Deepen modules (move complexity behind simple interfaces)
- [ ] Apply SOLID principles where natural
- [ ] Consider what new code reveals about existing code
- [ ] Run tests after each refactor step

**Never refactor while RED.** Get to GREEN first.

## Checklist Per Cycle

```
[ ] Test describes behavior, not implementation
[ ] Test uses public interface only
[ ] Test would survive internal refactor
[ ] Expected values are independent literals, not recomputed from the code
[ ] Code is minimal for this test
[ ] No speculative features added
```
