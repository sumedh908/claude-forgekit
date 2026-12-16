---
paths:
  - 'infra/terraform/**'
  - '**/*.tf'
  - '**/*.tfvars'
  - '.github/workflows/**'
  - '**/Jenkinsfile'
  - '**/jenkins/**'
  - '.gitlab-ci.yml'
  - 'k8s/**'
  - 'helm/**'
---

# Infrastructure & CI/CD Conventions

> ForgeKit standards for Terraform, GitHub Actions, GitLab CI, and Jenkins, applied at generation time.

## Terraform

- Every `variable` block has a `description`; resources carry the project's required tags (check `CLAUDE.md`)
- Never hardcode a secret/password/access key in a `.tf` file — a secrets manager or a variable marked `sensitive = true`
- `for_each` over `count` when list order/membership can change — `count` re-indexes and can force unintended replacement
- `lifecycle { prevent_destroy = true }` on critical stateful resources (databases, durable-data buckets)
- Provider version constraints pinned with both bounds — never an unbounded `>= X`; remote state backend only, never local
- A shared module consumed by multiple environments must not have a default that silently changes behavior in one environment but not another — make environment-specific values explicit at the call site

## GitHub Actions

- Reference secrets only via `${{ secrets.NAME }}` — never echo, log, or pass as a plaintext CLI arg
- Never use `pull_request_target` without an explicit `if` restricting it to trusted actors — it grants secret access even to forked-PR workflows
- Pin third-party actions to a full commit SHA in security-sensitive workflows, not a mutable tag
- Scope `permissions:` per job (least privilege) — never leave the default `write-all`
- Production deployment jobs reference a named `environment:` with required reviewers; set `timeout-minutes` on jobs that could hang; cleanup/notification steps use `if: always()`
- `actions/cache` keys include a hash of the lockfile (e.g. `${{ hashFiles('**/package-lock.json') }}`) plus a restore-keys fallback — never a static key that never invalidates
- Set an explicit `retention-days` on `actions/upload-artifact` — don't rely on the repo default for artifacts containing build output or logs
- Required status checks referenced by branch protection must match actual job names in the workflow — a renamed job silently stops being enforced

## GitLab CI

- CI/CD variables marked `Protected`/`Masked` for secrets — never echoed with `echo $VAR` or exposed via `script:` output
- Jobs that deploy or touch production gated with `rules:`/`only`/`except` restricting to protected branches and trusted actors — never open to any branch or MR from a fork
- Production deployment jobs reference an `environment:` with a manual gate (`when: manual`) requiring explicit approval

## Jenkins

- Credentials via `withCredentials([...])` binding, never a plaintext environment variable
- Never interpolate a variable directly into a `sh`/`bat` step string — environment binding or a parameterized call avoids shell injection
- `timeout` block on stages that could hang; `post { always { ... } }` for cleanup/notifications
- Production-deployment stages gated behind an `input` approval step
- Sensitive/credentialed stages pin a specific labeled `agent`, never `agent any`, so they run on a trusted, dedicated node
- Parallel stages set `failFast: true` when one branch's failure means the others should abort rather than run to completion

## Kubernetes / Helm

- Resource `requests`/`limits` on every container; liveness and readiness probes on every deployment
- Secrets mounted via `Secret`/external-secrets integration — never inlined as plaintext env values in a manifest

## Precedence

Where these defaults conflict with project `CLAUDE.md` conventions, the project convention wins.
