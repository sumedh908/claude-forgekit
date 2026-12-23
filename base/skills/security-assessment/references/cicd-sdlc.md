# CI/CD and delivery

- **Pipeline permissions:** workflows declare the least `permissions` they need; `write-all` or a missing block with a permissive default is a problem. Deployment credentials are short-lived (OIDC) and scoped to one environment.
- **Unpinned code:** third-party actions pinned to a full commit SHA; images pinned by digest; no `curl | sh`.
- **Forks and untrusted input:** `pull_request_target` or `workflow_run` that checks out pull request code; titles, branch names or bodies interpolated into `run:` steps; secrets reachable by such jobs; self-hosted runners on public repositories.
- **Secrets:** not echoed, not written to artifacts or caches.
- **Gates:** tests, static analysis, dependency and secret scanning before release.
- **Branch protection and review:** usually not visible in the repository. Mark `Not Verified` and ask.
