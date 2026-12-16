---
paths:
  - '**/api/**'
  - '**/routes/**'
  - '**/controllers/**'
  - '**/handlers/**'
  - '**/endpoints/**'
  - '**/*.controller.ts'
  - '**/*.router.ts'
  - '**/*.handler.ts'
  - '**/*.controller.js'
  - '**/*.router.js'
---

# API Conventions

> ForgeKit standards for HTTP API design, routing, and handler implementation. Applies to REST endpoints and route handlers.

## URL Design

- Plural nouns for resource collections: `/users`, `/orders`, `/products`
- Kebab-case for multi-word path segments: `/payment-methods`, `/access-tokens`
- Hierarchical nesting for owned sub-resources: `/users/:id/addresses` — cap at two levels of nesting
- No verbs in URLs; the HTTP method carries the action (`GET /reports`, not `GET /getReports`)
- Version in the URL path prefix, not headers: `/v1/users`, `/v2/orders`

## HTTP Methods

| Intent            | Method   | Notes                                               |
| ----------------- | -------- | --------------------------------------------------- |
| Fetch collection  | `GET`    | Idempotent; no body                                 |
| Fetch single item | `GET`    | Returns 404 when not found                          |
| Create            | `POST`   | Returns 201 + `Location` header                     |
| Full replace      | `PUT`    | Idempotent; replaces entire resource                |
| Partial update    | `PATCH`  | Only the supplied fields change                     |
| Delete            | `DELETE` | Returns 204 No Content on success                   |
| Non-CRUD actions  | `POST`   | Use a sub-resource noun: `/orders/:id/cancellation` |

## Request Shape

- Accept `application/json` for all mutation endpoints; validate `Content-Type` on the server
- Validate and sanitize all input at the handler boundary before passing to business logic
- Use query params for filtering, sorting, and pagination; use path params for resource identity
- Pagination: cursor-based by default for large or live datasets, unless the project's CLAUDE.md or an ADR chooses otherwise (e.g. offset/page pagination); always cap `limit`
- All collection endpoints must paginate — never return an unbounded array; cap `limit` server-side regardless of what the caller requests. With cursor pagination accept `cursor` and `limit`; with offset pagination accept `page` and `limit` and return `{ data: T[], total: number, page: number, limit: number }`
- Boolean query params: `?active=true` not `?active=1`; coerce strings to booleans explicitly

## Response Shape

- Consistent envelope for collection responses:
  ```json
  { "data": [...], "meta": { "total": 100, "cursor": "..." } }
  ```
- Single resource responses: return the object directly or under a `data` key — pick one and stick to it
- `camelCase` field names in all JSON responses regardless of backend language
- Never expose internal identifiers, stack traces, or ORM error messages in responses
- Timestamps in ISO 8601 / RFC 3339 format with UTC offset: `2024-01-15T09:30:00Z`

## HTTP Status Codes

| Situation                     | Code |
| ----------------------------- | ---- |
| Successful read               | 200  |
| Resource created              | 201  |
| Async action accepted         | 202  |
| Delete / no body              | 204  |
| Validation / bad input        | 400  |
| Missing or invalid auth token | 401  |
| Authenticated but forbidden   | 403  |
| Resource not found            | 404  |
| Method not allowed            | 405  |
| Conflict (e.g. duplicate)     | 409  |
| Unprocessable entity          | 422  |
| Rate limited                  | 429  |
| Internal server error         | 500  |
| Upstream dependency failed    | 502  |
| Temporary unavailability      | 503  |

## Error Responses

- Consistent error body on all non-2xx responses:
  ```json
  { "error": { "code": "VALIDATION_FAILED", "message": "...", "details": [...] } }
  ```
- `code` is a machine-readable constant (screaming snake case); `message` is human-readable
- `details` array for field-level validation errors: `[{ "field": "email", "issue": "required" }]`
- Never return 200 with an error inside the body — use the correct HTTP status code
- Do not vary error status codes based on record ownership — return the same 403 whether the caller is the owner or not; returning 400 for "self" and 403 for "other" leaks structural information about the resource to attackers

## Authentication and Authorization

- Auth via `Authorization: Bearer <token>` header; never in query params or body
- Return 401 when the token is missing or invalid; return 403 when the identity is known but lacks permission
- Check authorization after validating the resource exists; return 404 before 403 for inaccessible private resources
- Never leak whether a resource exists to unauthorized callers — return 404 consistently for hidden resources

## Handler Responsibilities

- Handlers own: parsing input, calling service/use-case, mapping to response shape, setting status code
- Handlers do not own: business logic, database queries, external HTTP calls — delegate to a service layer
- Keep handlers thin — if a handler exceeds ~30 lines, extract the logic into a named service function
- Catch and translate domain errors to HTTP status codes at the handler boundary; never propagate raw exceptions

## Middleware and Cross-Cutting

- Authentication, logging, and rate limiting belong in middleware — not duplicated per handler
- Request IDs (`X-Request-Id`): generate at the edge if absent, propagate to all downstream calls, include in error responses
- CORS: configure centrally; never set `Access-Control-Allow-Origin: *` in production for credentialed requests
- Compression (`gzip`/`br`) at the reverse-proxy layer, not the application layer

## OpenAPI / API Spec Accuracy

- Response schemas must match the actual implementation shape — a paginated response must document the project's actual pagination envelope (e.g. `{ data, total, page, limit }` or `{ data, meta: { cursor } }`), not a bare array
- Security declarations must reflect runtime reality — if a route is behind `authenticate` middleware, do not declare `security: []`; if it is public, do not omit the `[]` override
- Enum values in the spec must be kept in sync with the source enum definition; stale values cause client-side deserialization failures
- Every query parameter accepted by the implementation must appear in the spec's `parameters` block — undocumented parameters are invisible to consumers
- Never define request or response schemas inline in an operation — declare them under `components/schemas` and reference with `$ref: '#/components/schemas/MySchema'`

## Patterns to Avoid

- Chatty APIs that require multiple round trips for a single user action — compose related data in one response
- `GET` endpoints that mutate state
- Returning 200 with `{ "success": false, "error": "..." }` envelopes
- Different error shapes per endpoint or per team — use the shared error contract
- Embedding auth tokens in URLs (logged by proxies and browsers)
- Silent `500` fallbacks that swallow errors without logging or alerting
