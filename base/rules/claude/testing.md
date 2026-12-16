---
paths:
  - '**/*.test.ts'
  - '**/*.test.tsx'
  - '**/*.spec.ts'
  - '**/*.spec.tsx'
  - '**/*.test.js'
  - '**/*.spec.js'
  - '**/*.test.py'
  - '**/*_test.go'
  - '**/tests/**'
  - '**/test/**'
  - '**/__tests__/**'
---

# Testing Conventions

> ForgeKit testing standards across languages and frameworks. Applies to all test files and test directories.

## Structure & Naming

- One test file per source module, mirroring the source tree (`src/auth/login.ts` → `tests/auth/login.test.ts`), named with a `.test.`/`.spec.` infix (or `_test` suffix for Go/Python)
- Group with `describe`/test class, nested one level deep; Arrange–Act–Assert structure per test
- Full-sentence test names describing behavior: `<unit> <scenario> <expected outcome>` (e.g. `login with invalid token returns 401`) — never `test1`, `testFoo`, `should work`

## Isolation

- No shared mutable state — reset in `beforeEach`/`setUp`/`t.Cleanup`; no ordering dependencies
- No file system side effects (use in-memory fakes or cleaned-up `tmp` dirs); no real network calls — test doubles at the boundary

## Mocking and Test Doubles

- Mock at the I/O boundary (DB, HTTP client, file system, clock), not deep inside business logic
- Typed mocks only — never `any` in test setup; prefer fakes over mocks for stable interfaces
- Verify mock calls only when call count/argument shape is the actual behavior under test; restore all stubs/spies via framework teardown hooks

## Assertions & Coverage

- One logical assertion focus per test; `toStrictEqual` over loose equality for object shape; assert on observable behavior, not internal calls
- Cover happy path, boundaries, and failure modes per public function — coverage % is a symptom, not a goal
- Fix or delete flaky tests immediately; add a regression test for every bug fix, named after the causing condition

## Test Data

- Minimal, explicit fixtures (only fields relevant to the test); factories/builders over large static JSON
- Never production data (even anonymized); deterministic seeds for random/time-dependent inputs — mock `Date.now()`/`time.Now()` at the boundary

## Coverage Policy at Generation Time

- Every new exported function/method/class ships with its test file in the same unit of work — never leave a new export for a later pass to cover
- Code touching authentication, payment, or permission/ownership checks always includes a test for its primary failure path — no exceptions
- A modified function's existing test file is updated in the same change, not left describing old behavior

## Patterns to Use

- Parameterized/table-driven tests for multiple input/output combinations
- `beforeEach` over `beforeAll` for shared fixtures; contract tests for external integrations over inline mocking
- Snapshot testing only for stable UI output — treat diffs as real review items

## Patterns to Avoid

- Vacuous assertions (`expect(true).toBe(true)`); testing private implementation details directly
- `skip`/`xit`/`@pytest.mark.skip` without a linked issue and date
- Assertions inside loops (parameterize instead); relying on console output as the test signal
