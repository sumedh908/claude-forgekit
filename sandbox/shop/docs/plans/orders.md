# Plan: list orders of a user

## Implementation Units

- U1. **Find orders of a user**
  - Depends on: —
  - execution: sequential
  - Files: `src/order-repository.mjs`, `test/order-repository.test.mjs`
  - Scope: add `findByUser(db, userId, { limit = 50, afterId = 0 })`. Returns the rows with id and total, ordered by id, only ids above `afterId`. Limit is capped at 100. A limit that is not a positive integer throws a RangeError.
  - Test scenarios: binds user, afterId and limit; caps the limit; rejects limit 0
- U2. **Count orders of a user**
  - Depends on: U1
  - execution: sequential
  - Files: `src/order-repository.mjs`, `test/order-repository.test.mjs`
  - Scope: add `countByUser(db, userId)`. Returns the number as a Number.
  - Test scenarios: returns a Number; binds the user
