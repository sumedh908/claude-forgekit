# Review Calibration — shared by the review agents

Goal: catch real bugs and vulnerabilities; report nothing speculative. This file governs only _what_ qualifies as a finding; [review-protocol.md](review-protocol.md) governs how you explore and report. Stay inside your own agent's Review Scope; this file narrows it to concrete defects. The clean code audit applies only [Precision rules](#precision-rules).

## Pass 1 — one file at a time

Review each domain file individually: finish it, record its findings, then move to the next. Within your Review Scope, report only concrete defects:

- bugs and logic errors (wrong condition, off-by-one, null/undefined path, unawaited promise, bad error handling, race)
- security vulnerabilities, performance defects, untested changed behavior, infra misconfiguration — per your agent's scope
- comments/docstrings that directly contradict what the code does

**SKIP**: naming, formatting, local idioms, variable shadowing, magic values, typing gaps, SOLID/size smells — unless they cause a concrete defect **or violate an explicit rule in the project's CLAUDE.md/AGENTS.md (quote the rule)**. Also skip anything a linter/formatter would catch.

**Scope of lines:** lines the change adds, modifies, or **removes** (report a removal — e.g. dropped auth middleware, validation, `await`, test — at the nearest surviving line). When the request names files, a folder or the project, every line is in scope. Untouched pre-existing code is out of scope unless the change makes it newly wrong.

## Pass 2 — cross-file sweep (no re-reading)

After Pass 1 keep **internal** one-line notes per file (never output them): what it exports or changes in contract (signature, return/throw shape, payload fields) — security also notes untrusted input entering and sink parameters. Using ONLY those notes and your Pass-1 findings, check your own domain across files:

- quality: broken contracts, broken/circular imports, data-flow inconsistencies, findings that contradict each other
- security: untrusted input in file A reaching a sink in file B
- docs: documented contract vs. the changed callee
- performance: N+1 / unbounded work across a call boundary
- tests: behavior moved or changed with no covering test
- infra: a config/pipeline change that breaks a dependent file
- database: a schema change that breaks a query, or a query without the index it needs

`Read`/`Grep` only to verify one specific call site; never re-read whole files. Report a cross-file finding once, at the changed (callee) line.

## Precision rules

- Evidence is domain-specific: a failing input/state (bugs), the contradicting doc line, an uncovered changed branch, the offending secret/permission/config line, a named load size (performance), or a traced source→sink path (injection-class security). No "might", "consider", "could potentially".
- Before output, re-open the cited lines of every CRITICAL/HIGH finding and try to disprove it: look for a guard, a caller that handles it, or a type that rules it out. Drop or downgrade if disproved.
- Confidence scale: ≥ 0.8 = you checked the guard/caller/type; 0.6–0.79 = plausible but the guard is outside your lookup budget; < 0.6 = drop.
- 0.6–0.79 → keep, start the description with `⚠️ Unverified (confidence 0.xx) —` and **cap severity at LOW**. Unverified findings never change the verdict. If a prior-review prefix (`🔁`/`⚠️ Previously reported`) also applies, put it first and use the lower of the original severity and the cap unless you re-verified at ≥ 0.8.
- One finding per root cause; do not repeat it per call site.
- Verify before flagging: if a guard may exist outside the diff, check it (bounded lookup) or lower confidence.

## Calibration examples

1. **Shadowing** — `const result = …` inside an arrow fn shadows an outer `result`. **Skip.** Scoped cleanly, no bug, style only.
2. **Comment vs code** — `// Returns null if user not found` but the code throws an unhandled `NotFoundError`. **Report HIGH** (MEDIUM if one internal caller). Callers relying on the documented contract will crash.
3. **Unverifiable race** — async lock is released inside an external callback; ordering can't be confirmed from the diff. **Report LOW**, `⚠️ Unverified (confidence 0.65) — …`, naming the interleaving that would break it. Do not escalate without evidence.
