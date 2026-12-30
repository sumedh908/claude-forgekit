# Plan: refund an order

- U1. **Refund table**: add `db/migrations/003_refunds.sql` with a `refunds` table. Tests: migration runs.
- U2. **Refund repository**: `src/refund-repository.mjs`, insert a refund, then set `orders.status` to `refunded`. Depends on: U1. Tests: it works.
- U3. **Payment provider call**: call the provider's refund API, then U2. Depends on: U2. Tests: happy path.

Decisions: partial refunds are to be decided. Amounts are in cents.
Risks: a client may send the same refund request twice.
