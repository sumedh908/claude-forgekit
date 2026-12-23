---
paths:
  - '**/*.ts'
  - '**/*.tsx'
  - '**/*.js'
  - '**/*.jsx'
  - '**/*.java'
  - '**/*.php'
  - '**/*.py'
  - '**/*.rs'
  - '**/*.go'
---

# Clean Code Conventions

> ForgeKit clean-code standards, applied at generation time. Read alongside the stack-specific
> rule file for the language/framework in scope. Audited post-hoc by `/forgekit:clean-code-audit`.

## Naming

- Descriptive names; no abbreviations except `id`, `url`, `ctx`, `err`, `req`, `res`, `i`, `j`
- No type encoding in names (`strName`, `bIsValid`, `IFoo` prefix); booleans prefixed `is`/`has`/`can`/`should`
- Constants `UPPER_SNAKE_CASE`; classes/types `PascalCase`; no single-letter names outside loop indices
- A name must match actual behavior, not just look descriptive — if it implies a condition, filter, or attribution the implementation doesn't apply, rename it to match what it does

## Function Design

- ~25–30 line function bodies; extract a helper before exceeding this
- One function, one responsibility — if the name needs "and", split it
- Max 4–5 parameters, else a parameter object; no boolean flag parameters — write two functions instead
- Early returns over nesting deeper than 3 levels

## Comments

- Don't restate what the code does; never commit commented-out code or unresolved TODO/FIXME/HACK (file a ticket instead)
- Document exported functions, classes, and key types; when needed, explain WHY (a constraint, workaround, non-obvious invariant), not WHAT

## Formatting

- Consistent indentation (never mixed tabs/spaces); no more than 2 consecutive blank lines
- Lines under 120 characters; no unused imports, unused variables, or unreachable code

## Error Handling

- Never leave an empty catch/rescue/except block — handle or explicitly rethrow
- Don't use exceptions for control flow in non-exceptional paths; re-raise with added context rather than swallowing
- Clean up resources (files, connections, locks) deterministically (`finally`, `try-with-resources`)

## SOLID

- **SRP** one reason to change; **OCP** extend rather than modify stable code; **LSP** subtypes honor the base contract
- **ISP** small interfaces, no forced unused-method dependencies; **DIP** business logic depends on abstractions, not concretions

## DRY / Duplication

- Extract identical/near-identical logic (3+ lines, 2+ places) into a shared function
- Name repeated string literals as constants; pull config values (timeouts, limits, URLs) into config/env, not inline

## Code Structure

- No magic numbers in logic — name them as constants (0, 1, −1 are fine as-is)
- Extract repeated string literals into constants/enums; remove dead feature flags and unused imports
- An optional parameter/field must have at least one call site that omits it — if every caller always supplies it, make it required; optional-in-name-only misleads callers about the real contract

## Precedence

Where these defaults conflict with project `CLAUDE.md` conventions or a stack-specific rule file
(`typescript.md`, `express.md`, etc.), the more specific convention wins.

Follow these defaults in all code you write. In a review, breaking one is reported as `MEDIUM` or `LOW` and does
not block, unless it causes a concrete defect. To make a rule blocking, state it in the project's `CLAUDE.md`.
