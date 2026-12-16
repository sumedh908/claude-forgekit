---
paths:
  - '**/*.js'
  - '**/*.mjs'
  - '**/*.cjs'
---

# JavaScript Coding Conventions

> ForgeKit coding standards for JavaScript. Applies to `.js`, `.mjs`, `.cjs` files.

## Naming Conventions

- Variables and functions: `camelCase`
- Classes and constructors: `PascalCase`
- Constants (module-level, immutable): `SCREAMING_SNAKE_CASE`
- Files: `kebab-case.js`
- Boolean variables/functions: prefix with `is`, `has`, `should`, or `can` (`isValid`, `hasError`)
- Event handlers: prefix with `on` or `handle` (`onClick`, `handleSubmit`)

## Code Style

- `const` by default; `let` only when reassignment is necessary; never `var`
- ESM (`import`/`export`) over CommonJS (`require`/`module.exports`)
- `async`/`await` over `.then()`/`.catch()` chains; always `await` inside `try/catch`
- Arrow functions for callbacks and short expressions; named `function` declarations for top-level functions
- Template literals over string concatenation (`\`Hello ${name}\``not`'Hello ' + name`)
- Optional chaining (`?.`) and nullish coalescing (`??`) instead of manual null/undefined guards
- Destructuring for function parameters and object access
- Spread and rest operators over `Object.assign()` / `arguments`
- `Array.from()`, `.map()`, `.filter()`, `.reduce()` over imperative `for` loops for transformations

## Error Handling

- Always `throw new Error('message')` — never throw strings or plain objects
- Wrap `async` operations in `try/catch`; never leave a rejected `Promise` unhandled
- Never silently swallow errors with empty `catch` blocks
- Use `Promise.allSettled()` when you need results from all promises regardless of failures
- Log meaningful context with errors; include operation name and relevant IDs

## Testing

- One test file per source file, colocated or in a mirrored `__tests__/` directory
- `describe` blocks for grouping; `it` or `test` for individual cases
- Test names complete the sentence: `it('returns null when input is empty', …)`
- Mock external dependencies (network, filesystem, timers) — never in unit tests
- Cover: happy path, null/undefined input, empty collections, error paths

## Patterns to Use

- Named exports over default exports (easier to refactor and search)
- `Promise.all()` for parallel async operations; `Promise.allSettled()` when partial failure is acceptable
- `Object.freeze()` or `as const` (in TS) for configuration objects
- Guard clauses (early returns) over nested `if/else` blocks
- `structuredClone()` for deep copies; spread (`{...obj}`) for shallow copies

## Patterns to Avoid

- `==` and `!=` — always use `===` and `!==`
- Mutable module-level state (singleton anti-pattern)
- Callback nesting deeper than 2 levels
- `new Promise()` wrapping already-promisified APIs
- `delete obj.prop` — use object spread to omit keys: `const { key, ...rest } = obj`
- `arguments` object — use rest parameters (`...args`)
- Synchronous `fs` methods in server code; use async variants
