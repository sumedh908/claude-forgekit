---
paths:
  - '**/*.ts'
  - '**/*.tsx'
  - '**/*.js'
  - '**/*.jsx'
  - '**/*.vue'
  - '**/*.svelte'
  - '**/*.py'
  - '**/*.go'
  - '**/*.rs'
  - '**/*.java'
  - '**/*.cs'
  - '**/*.rb'
  - 'README*'
  - 'CLAUDE.md'
  - 'AGENTS.md'
  - '**/openapi*.yaml'
  - '**/openapi*.json'
  - '**/swagger*.yaml'
  - '**/swagger*.json'
---

# Documentation Conventions

> ForgeKit documentation-accuracy standards, applied at generation time. Covers doc-artifact
> completeness and sync — comment style/WHY-vs-WHAT is owned by `clean-code.md`

## Docstrings / JSDoc

- Every exported function, class, and public type documents its parameters, return value, and
  any error/exception it can raise — generate this alongside the function, not as a follow-up pass
- A docstring's `@param`/`@returns` (or language equivalent) must match the actual signature —
  update the doc in the same change that changes the signature
- Non-obvious public APIs (unusual defaults, side effects, ordering requirements) get a short
  `@example` or usage note
- Never write two consecutive `/** */` (or language-equivalent) comment blocks immediately before
  the same declaration — TypeScript, TSDoc tooling, and IDE hover only attach the _last_ block to
  the declaration, so the earlier one (often the fuller design-rationale prose) is silently
  invisible everywhere except the raw source. Merge into a single block: description first,
  `@param`/`@returns` tags last. This applies equally to a plain `/* */` block stacked before a
  JSDoc block, or a stacked SCSS/CSS comment before a rule — a reader stops at the first one and
  may never see the block that actually explains the gotcha

## README & Feature Docs

- Installation/setup steps, usage examples, and configuration options in `README*` stay in sync
  with the current implementation — update them in the same change that adds/removes/renames a
  feature or config option
- Never leave a feature listed after removing it, or omit a newly added one, from the feature list

## API Spec Accuracy

- OpenAPI/Swagger response schemas, security declarations, and parameter lists must match the
  actual route/handler at generation time — see `api-conventions.md`'s "OpenAPI / API Spec
  Accuracy" section for the full rule set (schema shape, `security:` vs. actual middleware, enum
  sync); this file only flags that the spec is a generation-time deliverable, not an afterthought

## No Debug Statements

- No `console.log`/`console.debug`, bare `print()`, or `fmt.Println` left in committed
  business-logic code — use the project's structured logger, or remove before committing
- Remove any temporary debugging comment or commented-out code block before committing (see
  `clean-code.md` § Comments for the full rule)

## Precedence

Where these defaults conflict with project `CLAUDE.md` conventions or a stack-specific rule file,
the more specific convention wins.
