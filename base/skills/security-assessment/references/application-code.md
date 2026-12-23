# Application code

Start at the entry points (routes, handlers, resolvers, queue consumers, CLI arguments) and follow input inwards.

- **Authorization:** every entry point checks what this user may do. Object level: a record fetched by an id from the request is filtered by owner or tenant. Property level: responses do not leak fields, and updates do not accept fields such as `role` or `ownerId`. Function level: admin routes check the role on the server. Multi-tenant: the tenant comes from the session, not the request, in queries, caches, files and jobs.
- **Authentication:** credential checks, password reset, account recovery, token signature and expiry verification, default accounts.
- **Sessions:** cookie flags, rotation at sign-in, logout and password change invalidate, lifetime.
- **Input and injection:** SQL and NoSQL, OS commands, templates, LDAP, XPath, path traversal, unsafe deserialization, dynamic `eval`. Parameters or an allow-list are the control; blocklists and escaping by hand are weak.
- **XSS:** raw HTML sinks, unsafe template output, user data in URLs or script blocks, content security policy.
- **CSRF:** state-changing requests authenticated by cookie need a token or a strict SameSite policy and origin check.
- **SSRF:** server requests to a URL or host the user influences, redirects, cloud metadata addresses.
- **File upload:** type and size limits, stored outside the web root, random names, never executed or served inline.
- **Errors:** anything that fails open, such as a `catch` that continues after an authorization check failed. Messages that reveal internals.
- **Business logic:** skipped steps, negative amounts, replay, race conditions on balances, stock or coupons.
- **Rate limiting:** login, reset, OTP, expensive queries, anything that costs money.
