---
paths:
  - '**/*.ts'
  - '**/*.tsx'
---

# TypeScript Coding Conventions

> ForgeKit coding standards for TypeScript. Applies to `.ts`, `.tsx` files.

## Naming Conventions

- Variables and functions: `camelCase`
- Classes, interfaces, type aliases, enums: `PascalCase`
- Constants (module-level, immutable): `SCREAMING_SNAKE_CASE`
- Files: `kebab-case.ts`; React components: `PascalCase.tsx`
- Generic type parameters: single uppercase letter (`T`, `K`, `V`) or descriptive (`TItem`, `TError`)
- Boolean variables/functions: prefix with `is`, `has`, `should`, or `can`
- No Hungarian-style type encoding in interface/type names — `UserProfile`, not `IUserProfile`; the same PascalCase name works for both an interface and its implementing class without a prefix

## Code Style

- `strict: true` in `tsconfig.json` — non-negotiable; includes `noImplicitAny`, `strictNullChecks`
- Explicit return types on all exported functions and class methods; infer for internal helpers
- `const` by default; `let` only when reassignment is necessary; never `var`
- `async`/`await` over `.then()`/`.catch()` chains
- Template literals over string concatenation
- Optional chaining (`?.`) and nullish coalescing (`??`) over manual null guards
- Use `satisfies` operator to validate shape without widening the type; prefer over `as` casts

## Types and Interfaces

- `interface` for object shapes that may be implemented or extended
- `type` for unions, intersections, mapped types, conditional types, and function signatures
- No `any` — use `unknown` and narrow with type guards (`typeof`, `instanceof`, custom predicates)
- No `@ts-ignore` — use `@ts-expect-error` with a justification comment when unavoidable
- `readonly` on properties that must not be mutated after construction
- Utility types: `Partial<T>`, `Required<T>`, `Pick<T, K>`, `Omit<T, K>`, `Record<K, V>`, `ReturnType<F>`, `Parameters<F>`
- Discriminated unions for state modeling — use a `type` or `kind` literal field as the discriminant:
  ```ts
  type Result<T> =
    { status: 'ok'; data: T } | { status: 'error'; message: string };
  ```
- Prefer union types (`'a' | 'b' | 'c'`) over `const enum` for exported values (better tree-shaking and interop)
- Generic constraints: be specific (`T extends Record<string, unknown>`, not `T extends any`)

## Error Handling

- Return typed result objects (`Result<T, E>`) for expected failure paths rather than throwing
- Throw only for unexpected/unrecoverable errors (programming errors, invariant violations)
- Wrap `async` operations in `try/catch`; type caught errors as `unknown` and narrow before use:
  ```ts
  catch (err) { if (err instanceof AppError) { … } }
  ```
- Never silently swallow errors with empty `catch` blocks

## Testing

- Type your mocks — avoid `as any` in test setup; use `jest.Mocked<T>` or `vi.Mocked<T>`
- Test the interface, not the implementation (test exported types, not internal helpers)
- `it('returns null when input is empty', …)` — test names are complete sentences
- Use `expect(value).toStrictEqual(expected)` over `toEqual` when checking object shape

## Patterns to Use

- Named exports over default exports
- Barrel files (`index.ts`) only at module boundaries, not within feature folders
- Type narrowing with `in` operator: `if ('data' in result) { … }`
- Template literal types for string patterns: `type EventName = \`on${Capitalize<string>}\``
- `as const` for configuration objects and literal tuples

## Patterns to Avoid

- `any` (suppresses the entire type system for that value)
- Non-null assertion `!` on values that could legitimately be null — narrow instead
- `Object` or `object` as a type — use `Record<string, unknown>` or a specific interface
- `Function` as a type — use a typed signature `(arg: T) => R`
- Enum merging or ambient enum declarations
- Overloads that could be expressed as a union type parameter
- Importing the same domain enum from two different packages (e.g. an ORM-generated client and a hand-authored shared package) — pick one canonical source and import exclusively from there, since divergent definitions only surface as a runtime failure, not a compile error
