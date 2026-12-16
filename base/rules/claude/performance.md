---
paths:
  - '**/*.ts'
  - '**/*.tsx'
  - '**/*.js'
  - '**/*.jsx'
  - '**/*.py'
  - '**/*.go'
  - '**/*.rs'
  - '**/*.java'
  - '**/*.cs'
  - '**/*.prisma'
  - '**/*.sql'
  - '**/*.graphql'
---

# Performance Conventions

> ForgeKit performance standards, applied at generation time. Cross-cutting — covers algorithmic, database, async/I-O, memory, and rendering hot paths.

## Algorithmic Complexity

- No nested loops over the same collection when a map/set lookup replaces the inner loop — O(n²) where O(n) or O(n log n) is available is a defect on any hot path
- No linear search inside a loop — build a `Map`/`Set`/index once outside the loop, then look up
- Sort once and reuse; never re-sort the same collection across sequential operations

## Database & Query Efficiency

- No DB call inside a loop, `.map()`, or `.forEach()` — batch with `IN`, a bulk method, or eager-load the relation
- Explicit eager loading (`include`/`joinedload`/`Preload`) for every relation accessed in a hot path — never rely on lazy loading to "just work"
- Every unbounded query paginated (`take`/`limit`/`top_k`); every new `WHERE`/`ORDER BY`/`JOIN` column has a matching index
- Stack-agnostic baseline

## Async & I/O

- No synchronous/blocking I/O (`fs.readFileSync`, blocking DB drivers) inside a request handler or other async context
- Every `Promise`/`async` call is awaited or explicitly handled — no fire-and-forget that silently swallows a rejection
- Independent awaited calls run concurrently (`Promise.all` / `asyncio.gather`) — never sequential `await` for operations with no data dependency between them

## Memory & Resource Management

- Every event listener, timer, or subscription registered has a matching cleanup (`removeEventListener`, `clearTimeout`/`clearInterval`, unsubscribe) on teardown
- Closures capturing large objects/collections are scoped narrowly — don't hold a reference longer than the operation needs
- Streams, file handles, and DB connections closed deterministically (`finally`, `using`, `with`, `defer`) — never left to GC

## Rendering & UI Performance

- Memoize expensive derived values and callbacks (`useMemo`, `useCallback`, `React.memo`) only where referential-equality churn causes a measurable re-render — see `react.md` for the framework-specific patterns and thresholds
- No state updates or side effects performed directly in a render/component body — derive during render, mutate in an effect or event handler

## Concurrency

- Shared mutable state accessed by concurrent operations is protected by a lock, transaction, or atomic operation — never assume single-threaded execution in a handler that can run concurrently per-request
- Consistent lock/acquisition ordering across code paths that take multiple locks — flag any path that could acquire the same locks in a different order

## Precedence

Where these defaults conflict with project `CLAUDE.md` conventions or a stack-specific rule file
(`prisma.md`, `react.md`, etc.), the more specific convention wins.
