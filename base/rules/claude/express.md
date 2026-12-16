---
paths:
  - '**/routes/**/*.ts'
  - '**/routes/**/*.js'
  - '**/controllers/**/*.ts'
  - '**/controllers/**/*.js'
  - '**/middleware/**/*.ts'
  - '**/middleware/**/*.js'
  - '**/app.ts'
  - '**/app.js'
---

# Express.js Coding Conventions

> ForgeKit coding standards for Express.js. Applies to route files, controllers, middleware, and app setup.
> Chains to `node.md` for runtime conventions and `api-conventions.md` for URL design/status codes/response shape.

## Layer Architecture (Controller → Service → Repository)

| Layer      | Owns                                             | Must NOT contain                                             |
| ---------- | ------------------------------------------------ | ------------------------------------------------------------ |
| Controller | Input parsing, HTTP status codes, response shape | Business decisions, `PrismaClient` imports, database calls   |
| Service    | Business logic, validation, orchestration        | `PrismaClient` imports, `req`/`res` objects, HTTP types      |
| Repository | All ORM/SQL calls, query construction            | HTTP error types (`HttpError`, status codes), business rules |

- Never import `PrismaClient` directly in a controller or service — add a repository method
- Never import `HttpError`/HTTP status codes into the repository — throw domain errors, let the controller translate
- Cross-cutting helpers (client IP, audit context, pagination parsing) belong in `src/common/` — never copy-pasted per controller
- Controllers call only the service directly below them, never a repository

## Application Setup

- `express.Router()` per resource, mounted onto the app in `app.ts`
- Middleware order (enforced by Express): body parsers → `helmet()`+`cors()` → rate limiting → auth/request-ID → feature routers → 404 handler → global error handler (last)
- `app.set('trust proxy', 1)` behind a reverse proxy — required for accurate IP detection/rate limiting
- Gate dev-only endpoints (Swagger UI, internal health details) behind `authenticate` or an explicit env flag defaulting to disabled in production

## Routing

- `router.param('id', handler)` for centralised param loading — never duplicated per handler
- Validation colocated with the route; business logic delegated to controller/service
- `router.route('/path').get(...).post(...)` chaining over separate calls for the same path

## Async Error Handling

- Wrap every async handler with `asyncHandler` (Express 4 doesn't catch rejected promises automatically); Express 5 catches natively — wrappers can be removed on upgrade
- Always `next(err)` on caught errors — never both `res.json(...)` and `next(err)` in the same catch

## Global Error Handler

- Exactly one, registered last in `app.ts`; map known domain errors to HTTP codes there, unmapped → 500
- Log the full error (with stack) before responding; never expose stack traces or internal messages to the client

## Request and Response

- `res.json(body)` always, not `res.send(body)`; `res.sendStatus(204)` for empty success, never `res.json(null)`
- Chain status+body: `res.status(201).json(data)`
- Extract only needed fields from `req` before passing to services — never pass `req`/`res` into the service layer

## Validation

- Validate all incoming data at the route boundary (Zod/Joi/`express-validator`) before handler logic runs; reject with 400/422 before any DB call
- Type the validated body explicitly — never untyped `req.body`
- Parse pagination with Zod coercion, not `parseInt` (`parseInt('1e3')` → `1`):
  ```ts
  const page = z.coerce.number().int().min(1).default(1).parse(req.query.page);
  ```
- Validate enum query params with `z.nativeEnum(...).parse(...)` — never cast raw strings with `as MyEnum`
- Cap free-text search params (`z.string().max(200)`) to prevent oversized regex evaluation in the DB

## Security Middleware

- `helmet()` with no overrides unless a header must be relaxed for a documented reason
- `cors()` with an explicit `origin` allowlist — never `'*'` for credentialed requests in production
- `express-rate-limit` with a conservative default, tighter on auth/mutation endpoints
- `express.json({ limit })` with an explicit body-size limit — the default 100kb is often too large

## Authorization Defense-in-Depth

- Blanket permission check at router mount AND per-route — a future unguarded route stays protected at the mount point
- A permission-code check alone isn't sufficient for scoped/limited roles — add a resource-ownership check on every READ and WRITE route
- Apply ownership guards to every access pattern for a resource (single-item GET/PATCH/DELETE, nested sub-resources) — a scoped role reaching a resource via `GET /owners/:id/items` bypasses per-item guards if those are left unguarded
- When a resource is reachable via multiple relationships (e.g. two owner-type FKs), the scope guard must check every one — checking only the first silently empties results for roles related through another column
- Document intentionally-unrestricted routes explicitly with a comment
- After `authenticate` runs, `req.user` is guaranteed non-null — use `req.user!.id`, never `req.user?.id` (optional chaining silently records `undefined` as the actor)
- Never accept a provenance field (audit source, creator, actor) from client input — strip it and set it server-side from the actual code path

## Patterns to Avoid

- Business logic or DB calls inside route handler closures
- Multiple `res.json()`/`res.send()` calls in one handler ("headers already sent")
- `app.use(express.static(...))` without a path prefix in API-only servers — silently serves CWD files
- Synchronous middleware blocking the event loop; global error handler registered before feature routers
