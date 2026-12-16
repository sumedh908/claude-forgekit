---
paths:
  - '**/*.ts'
  - '**/*.tsx'
  - '**/*.js'
  - '**/*.jsx'
  - '**/*.java'
  - '**/*.php'
  - '**/*.py'
  - '**/*.rs'
  - '**/*.go'
---

# Security Conventions

> ForgeKit application-security standards, applied at generation time. Baseline is OWASP Top 10
> (2021 categories, plus the 2025 revisions — Broken Access Control remains #1; Security
> Misconfiguration moved from #5 to #2). Cross-cutting — covers vulnerability classes not already
> owned by a framework-specific file. Express security middleware specifics are owned by
> `express.md`; XSS via `dangerouslySetInnerHTML` and DOM sanitization are owned by `react.md`.

## Injection

- Never string-interpolate user input into a SQL/NoSQL query, shell command, or file path — parameterized queries, typed ORM query builders, or `execFile`-style argument arrays only
- Tagged-template/bound-parameter form for raw-SQL escape hatches (e.g. Prisma `` $queryRaw`...${value}` ``, never `$queryRawUnsafe` with interpolation)
- Never pass a raw user-supplied object as a DB filter (e.g. `find(req.body)`) — operators like MongoDB `$where` accept attacker-controlled logic through an unvalidated filter shape
- Validate file paths built from user input against a fixed base directory; reject `..` segments
- Never interpolate unsanitized user input into a server-side template's source itself

## Authentication

- Hash passwords with a modern adaptive algorithm (bcrypt, argon2, scrypt) — never MD5, SHA1, or plaintext
- Session tokens/JWTs in headers or httpOnly cookies only, never URLs or query strings
- Enforce token expiry with rotation/refresh; pin the accepted JWT algorithm on verification (e.g. `algorithms: ['HS256']`) — never accept `alg: none`

## Access Control

- Never trust a client-supplied user/tenant/resource ID as sufficient authorization — verify the
  requesting principal actually owns or is scoped to the resource before returning or mutating it
- A scoped-role or permission flag (e.g. `isLimited`, a plan tier, an org-scope claim) must be
  evaluated at the point of access, not merely checked for presence on the token/session
- Every route that mutates data or reads a non-public resource sits behind
  authentication/authorization middleware — never rely on a route being "not linked from the UI"
  as an access control
- Return 404 (not 403) for a resource the caller isn't authorized to know exists, so probing
  predictable IDs can't distinguish "not found" from "forbidden" — see `api-conventions.md` for
  the full status-code convention

## Sensitive Data & Secrets

- Never hardcode API keys/passwords/credentials in source — read from environment/secrets manager, validated at startup
- Never log PII or credentials at any level, including `debug`
- Mask or omit sensitive fields (password hashes, tokens, payment details) from API responses — select only what the consumer needs

## CSRF

- State-changing endpoints (`POST`/`PUT`/`PATCH`/`DELETE`) relying on cookie sessions need a CSRF token or `SameSite=Strict`/`Lax` — never authorize a mutation on cookie presence alone

## Insecure Deserialization

- Never deserialize untrusted input with a format that can execute code as a side effect (`yaml.load` vs `safe_load`, `pickle`, Java `ObjectInputStream` on external data)
- Validate/type-check deserialized shapes at the trust boundary (Zod/Joi) — not a bare `JSON.parse` cast

## Unvalidated Redirects

- Never redirect to a URL taken directly from a query parameter or request body — validate against an allowlist of known-safe paths/domains

## Security Misconfiguration

- Never enable debug mode, verbose stack traces, or introspection endpoints in production paths — gate behind an explicit env flag defaulting to disabled
- Never return a raw exception message or stack trace in an HTTP response — log server-side, return a generic error body
- Never set `Access-Control-Allow-Origin: *` (or reflect the request `Origin` unchecked) on an endpoint that accepts credentials/cookies — configure CORS with an explicit allowlist
- Set standard security headers centrally via middleware, not per-route: `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`/`frame-ancestors`

## Server-Side Request Forgery (SSRF)

- Never fetch or proxy a user-supplied URL server-side without validating host/scheme against an allowlist — block requests to internal/private IP ranges and cloud metadata endpoints
- Re-validate the target after following a redirect — don't trust only the first-hop URL; disable automatic redirect-following on outbound requests built from user input where the library allows it

## Input Validation

- Validate type, format, and length at the system boundary before business logic runs — reject rather than sanitize-and-continue on failure
- File uploads: validate content-type and enforce a size limit before accepting the payload

## Precedence

Where these defaults conflict with project `CLAUDE.md` conventions or a stack-specific rule file
(`express.md`, `react.md`, etc.), the more specific convention wins.
