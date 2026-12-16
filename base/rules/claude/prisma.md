---
paths:
  - '**/prisma/schema.prisma'
  - '**/prisma/migrations/**'
  - '**/prisma/seed.ts'
  - '**/prisma/seed.js'
  - '**/*.repository.ts'
  - '**/*.repository.js'
---

# Prisma Coding Conventions

> ForgeKit coding standards for Prisma ORM. Applies to schema, migrations, seed files, and repository layer code.

## Layer Ownership

- The repository layer exclusively owns all Prisma client calls — no `prisma.*` calls in controllers, services, or middleware
- Services import domain types, not `PrismaClient`; they call repository methods and never touch the ORM directly
- When a repository method must participate in an existing transaction, accept `tx: Prisma.TransactionClient` as a parameter — never call `prisma.$transaction` from the service layer
- HTTP error types (`HttpError`, `HttpStatusCode`) must never appear in a repository — throw domain errors or re-throw Prisma errors; let the controller or service translate to HTTP

## Query Methods

- `findUnique` for lookups on `@id` or `@unique` columns — never `findFirst` on a column with a uniqueness constraint; `findUnique` signals the invariant to the query planner and is statically typed to return `T | null` without a `LIMIT 1` scan
- `findFirst` only when there is no uniqueness guarantee on the filter column
- `upsert` over a `findFirst` + conditional `create`/`update` sequence when the operation is idempotent

## Pagination — Every `findMany` Is Bounded

- Every repository `findMany` must accept `page: number` and `limit: number` and return `{ items: T[]; total: number }` — never return an unbounded array:
  ```ts
  async findMany(filters: IFilters, page = 1, limit = 50): Promise<{ items: T[]; total: number }>
  ```
- Cap `limit` inside the repository (`Math.min(limit, 200)`) — never trust the caller's value
- Pair every paginated query with a `count()` in a `Promise.all`; never fetch then `.length`
- Passing `take: undefined` to Prisma silently returns all rows — always pass an explicit numeric `take`

## Field Selection

- Add explicit `select` or `include` projections to any query that feeds an API response — never fetch columns that the response does not need (large JSON blobs, deleted-at timestamps, internal audit columns)
- Autocomplete and lookup endpoints: restrict to `{ id: true, [labelField]: true }` — point consumers at a `/minimal` endpoint rather than exposing full rows

## Database Indexes

- Every column used in a `WHERE` clause, `ORDER BY`, or as a foreign key must have an index
- Soft-delete patterns: include `deletedAt` in composite indexes alongside every other filter column — a query `WHERE status = 'ACTIVE' AND deletedAt IS NULL` needs `@@index([status, deletedAt])`, not two separate indexes
- Add `@@index([col])` for single-column filters; composite `@@index([col1, col2, ...])` when columns always appear together in filters or sorts
- Never add an unindexed column as the primary filter axis in a list endpoint

## Migrations

- Migration files contain DDL only — no `INSERT`, `UPDATE`, or `DELETE` data statements in migration SQL
- Seed data belongs exclusively in `prisma/seed.ts` (or `seed.js`) — never in migration files; migration SQL runs against every environment including production
- Never hand-edit a committed migration file — Prisma checksums migrations and throws a drift error on any environment where the original was already applied
- Adding indexes to tables that receive production traffic: use `CREATE INDEX CONCURRENTLY IF NOT EXISTS` to avoid the full write-blocking `AccessExclusiveLock` during deployment
- Irreversible data migrations (enum value renames, column drops that rewrite existing rows): require explicit written confirmation in the PR that no environment has existing affected rows before the migration runs

## Seed Data

- No PII in `seed.ts` or any file committed to git — use anonymous placeholders: `seed-admin@example.com`, `Seed User`, `+00-0000000000`
- Any environment-specific production bootstrap must live in a secrets-manager–backed script that is never committed to the repository
- Seed script must be idempotent — use `upsert` keyed on a stable unique field, never `create` which fails on re-run; the `IF NOT EXISTS (SELECT 1 FROM "Table" LIMIT 1)` guard only works when the table is completely empty and silently diverges once any real row exists

## Patterns to Avoid

- `prisma.$queryRaw` with string interpolation — always use tagged template literals: `` prisma.$queryRaw`SELECT * FROM "User" WHERE id = ${id}` ``
- `findFirst({ where: { id } })` when `id` is a primary key — use `findUnique`
- Unbounded `findMany()` with no `take` — every unguarded `findMany` is a latent full-table scan
- Embedding seed or fixture data in migration SQL — makes migrations non-idempotent and pollutes production on every `migrate deploy`
- `Partial<ICreateInput>` as an update-input type when some fields must be immutable — use `Omit<Partial<ICreateInput>, 'immutableField'>` to express the constraint at compile time
- Mixing HTTP error codes into the repository's Prisma error handler (e.g., catching `P2002` and throwing `HttpError(409)`) — the repository should throw a typed domain error; the service or controller maps it to an HTTP code
- A non-transactional check-then-act (`findFirst` then conditional `create`) as the only dedup guard — two concurrent callers can both observe no existing row and both insert; use `upsert()` on a unique key, or back the dedup key with a (partial) unique index and treat the resulting `P2002` as a no-op
- Discarding `create()`'s return value and re-querying by a non-primary-key field to get the new row's id — under concurrent load the re-query can return a different row; use the value `create()` already returned
