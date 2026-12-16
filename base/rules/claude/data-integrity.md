---
paths:
  - '**/services/**'
  - '**/*service*.py'
  - '**/*service*.ts'
  - '**/*service*.js'
  - '**/*Service*.java'
  - '**/*_service.go'
  - '**/*Service*.cs'
  - '**/jobs/**'
  - '**/tasks/**'
  - '**/workers/**'
---

# Data-Integrity & Resilience Conventions

> ForgeKit language-agnostic standards for business-logic-layer data integrity and external-call resilience. Applies to service files and scheduled/background jobs.
> Complements the language rule (e.g. `python.md`), `security.md` and `performance.md` — a service/job file may need several. Per-stack examples are illustrative; map them to your ORM/runtime.

## Non-Atomic Multi-Step Mutations

- A method with 2+ related writes (or a check-then-write) must run in one transaction, or explicitly handle partial completion — never assume all steps succeed together with no rollback path
- Reuse the caller's transaction/session when one exists. Never unconditionally open a new transaction from a method that may be called inside an outer one; that silently breaks atomicity and wastes a connection. Use a savepoint/nested transaction when partial rollback is intended
  - TS/Prisma: accept an optional `tx` param instead of calling `prisma.$transaction`
  - Python/SQLAlchemy: use the passed `AsyncSession`; `session.begin_nested()` for a SAVEPOINT (`Session.commit()` always commits the outermost transaction)
  - This repo: services never commit; the `get_app_db_session` dependency commits or rolls back
- Batch writes that can partially fail must aggregate failures, or run sequentially with per-item error capture — fail-fast primitives surface only the first error while earlier writes may already have committed
  - TS: `Promise.allSettled`, not bare `Promise.all`
  - Python: `asyncio.gather(..., return_exceptions=True)` for independent items; `asyncio.TaskGroup` (raises `ExceptionGroup`, cancels siblings) only when the items form one all-or-nothing unit
- When locking or writing across multiple tables in one transaction, acquire them in the same order at every call site (e.g. always `accounts` before `ledger_entries`) — inconsistent lock ordering across concurrent methods is a deadlock source that only surfaces under production load

## Retry Classification for External Calls

- Classify before retrying. Retry only transient failures: HTTP 429 (respecting `Retry-After`), transport-level failures (DNS, connection reset, timeout), and 503 where the API documents it as transient. Every other 4xx/5xx fails fast
- Retry only idempotent operations, or ones protected by an idempotency key. Cap attempts and use exponential backoff with jitter
- A generic catch-all that retries on any error retries auth/validation failures like rate limits — introduce a typed non-retryable error (or equivalent) and check it before retrying; only retryable failures consume an attempt
  - Python: catch specific transport exceptions (e.g. `httpx.TransportError`), not `Exception`; wrap final failures in the project's integration error with `raise ... from`
- Best-effort side effects non-critical to the caller (auto-generated notes, cache warms, notification dispatch) should not be awaited on the user-facing path if they add multiple sequential round-trips — run them in the background with logged error handling
  - Python: keep a reference to any `asyncio.create_task` result and add a done-callback that logs, or use framework background tasks

## Reuse Write Results

- After a create/insert, use its return value (or the flushed primary key) for any immediately-following step (e.g. an audit log referencing the new row's id) — never discard it and re-query by a non-primary-key field; under concurrent load the re-query can resolve to a different row
  - TS/Prisma: use the value returned by `create(...)`
  - Python/SQLAlchemy: `session.add(obj)`, `await session.flush()`, then read `obj.id`
