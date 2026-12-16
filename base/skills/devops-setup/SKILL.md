---
name: forgekit:devops-setup
description: >
  Configures deployment pipelines, containerisation, CI/CD, and infrastructure-as-code for the detected stack.
  Writes Dockerfiles, Kubernetes manifests, GitHub Actions / GitLab CI YAML, Jenkins pipelines, and Terraform modules.
  Delegates all file writes to devops-agent.
  Triggers on: "/forgekit:devops-setup", "set up CI", "add GitHub Actions", "create Dockerfile",
  "configure Kubernetes", "set up deployment pipeline", "add GitLab CI", "add Jenkins",
  "create Jenkinsfile", "write Terraform", "set up infrastructure as code", "add IaC", "configure Terraform".
  Do NOT invoke for: dependency security auditing (use dependency-audit), patching packages
  (use patch-security), or application scaffolding (use scaffold-feature).
disable-model-invocation: true
effort: medium
argument-hint: '[docker | ci | k8s | terraform | jenkins | all]'
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Agent
  - AskUserQuestion
---

## Step 1 — Detect stack and target

`$0` may be `docker`, `ci`, `k8s`, `terraform`, `jenkins`, or `all` (default).

If `$0` is absent, use `AskUserQuestion`:

```
Question : "What infrastructure would you like to set up?"
Option 1 : label="All (full DevOps stack)"
           description="Docker + CI/CD + Kubernetes + Terraform for this project (Recommended)"
Option 2 : label="Docker only"
           description="Dockerfile and docker-compose configuration"
Option 3 : label="CI/CD pipeline only"
           description="GitHub Actions, GitLab CI, or Jenkinsfile"
Option 4 : label="Kubernetes / Terraform / Jenkins"
           description="Enter the specific target: k8s, terraform, or jenkins"
```

- **"All"** → set `$0=all`
- **"Docker only"** → set `$0=docker`
- **"CI/CD pipeline only"** → set `$0=ci`
- **"Kubernetes / Terraform / Jenkins"** → reply with `"Enter the target (k8s, terraform, or jenkins):"` and wait; set `$0=<response>`

Read CLAUDE.md (or `.claude/CLAUDE.md`) first — use declared stack, cloud target, and CI platform as the authoritative source.
If not specified, detect from manifests as fallback:

```bash
[ -f package.json ] && node -e "const p=require('./package.json'); console.log(p.scripts?.start||p.main||'node app')" 2>/dev/null
[ -f pyproject.toml ] && grep -E 'tool.poetry|build-backend' pyproject.toml | head -3
[ -f go.mod ] && head -3 go.mod
[ -f Cargo.toml ] && grep '^name' Cargo.toml | head -1
[ -f pom.xml ] && grep -E '<groupId>|<artifactId>' pom.xml | head -4
ls *.csproj 2>/dev/null | head -1
```

Detect existing CI/CD and infrastructure files:

```bash
ls .github/workflows/ 2>/dev/null | head -10
ls .gitlab-ci.yml 2>/dev/null
ls Dockerfile* docker-compose* 2>/dev/null | head -5
ls k8s/ kubernetes/ manifests/ deploy/ 2>/dev/null | head -5
ls Jenkinsfile jenkins/ 2>/dev/null | head -5
ls terraform/ infra/ *.tf 2>/dev/null | head -10
```

---

## Step 2 — Understand the deployment target

Ask the user if not clear:

- **Container registry**: GitHub Container Registry, Docker Hub, ECR, GCR, ACR
- **Deploy target**: Kubernetes, ECS, Cloud Run, Railway, Fly.io, bare VM
- **Environments**: dev / staging / prod branch mapping

If `$0` includes `terraform` or `all`, also ask:

- **Cloud provider**: AWS, GCP, or Azure
- **Terraform backend**: local, S3 (AWS), GCS (GCP), or Azure Blob Storage
- **Environment structure**: Terraform workspaces or separate directories per environment

If `$0` includes `jenkins` or `all`, also ask:

- **Jenkins agent**: `any`, `docker`, or `kubernetes`
- **Credential IDs**: names of Jenkins credentials for registry push and deployment (never values)
- **Pipeline type**: declarative (recommended) or scripted

---

## Step 3 — Delegate to devops-agent

Pass to `@agents/devops-agent`:

- Stack and runtime detected above
- Target scope from `$0` (`docker` / `ci` / `k8s` / `terraform` / `jenkins` / `all`)
- Deployment target and registry from Step 2
- Terraform provider, backend, and environment structure (if applicable)
- Jenkins agent type, credential IDs, and pipeline type (if applicable)
- Existing CI/CD and infrastructure files discovered in Step 1

The agent writes all infrastructure files.

---

## Step 4 — Confirm output

```bash
git status --short | grep '^?' | head -20
git diff --stat HEAD 2>/dev/null | head -10
```

List created/modified files and remind the user to add required secrets to their CI provider.

---

## Step 4b — Create infrastructure subdirectory CLAUDE.md

For each **new top-level infrastructure directory** created (e.g. `k8s/`, `terraform/`, `.github/workflows/`, `infra/`, `deploy/`), write a `CLAUDE.md` inside that directory.

**Only trigger when:**

- A new infrastructure directory was created in this session (not an existing one that was modified)
- The directory contains more than one file or represents a distinct concern (CI pipelines, k8s manifests, Terraform modules) — skip for single-file additions to existing directories

**Content to include** (based on official Claude Code guidance for nested CLAUDE.md files):

- **Purpose** — 1–2 sentences: what this directory manages and which environment/target it covers
- **Key files** — bullet list mapping file name / pattern → what it does (e.g. `deploy.yml` → production deploy on push to `main`)
- **Environments** — which branches map to which environments (dev / staging / prod), if applicable
- **Secrets / variables required** — names only (never values) of CI/CD secrets or env vars this configuration depends on
- **Local conventions** — naming patterns for workflow jobs, Terraform module structure, Kubernetes namespace strategy — only rules specific to this directory that are not in the root CLAUDE.md

**Do NOT include:**

- Anything already in the root CLAUDE.md (project stack, global CI platform choice, top-level deployment strategy)
- Secret values of any kind
- Generic descriptions of what Docker/Terraform/Kubernetes is

**Target length:** under 80 lines. Every statement must be concrete and verifiable.

After writing the file(s), call `AskUserQuestion`:

```
Question : "A CLAUDE.md was created at <relative/path/CLAUDE.md>. Would you like to review or adjust it?"
Option 1 : label="Looks good, done"
           description="Accept the generated CLAUDE.md — setup complete"
Option 2 : label="Let me review it"
           description="Pause here — I'll confirm when I'm happy with the content"
```

- **"Looks good, done"** → task complete
- **"Let me review it"** → wait for explicit user confirmation
