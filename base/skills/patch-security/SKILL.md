---
name: forgekit:patch-security
description: >
  Acts on a dependency-audit report to apply secure package updates and remediate breaking API
  changes introduced by the upgrades. Delegates all manifest edits and compatibility fixes
  to sec-patch-agent.
  Triggers on: "/forgekit:patch-security", "patch vulnerabilities", "remediate CVEs",
  "upgrade vulnerable packages", "apply security patches", after running dependency-audit.
  Do NOT invoke for: fixing source-code bugs or tracked issues (use fix-issue), routine upgrades
  without CVEs (run dependency-audit first), code refactoring (use refactor-code), or CI setup (use devops-setup).
disable-model-invocation: true
model: claude-sonnet-5-5
effort: high
argument-hint: '[--dry-run | package-name]'
context: fork
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
---

## Step 0 — Parse argument

If `$0` is absent, output the following usage block and stop — do not proceed further:

```
No argument provided. Re-invoke with one of the following:

  /forgekit:patch-security                  — Patch all CRITICAL and HIGH vulnerabilities (recommended)
  /forgekit:patch-security --dry-run        — Preview what would change without writing any files
  /forgekit:patch-security <package-name>   — Scope the patch to a specific package
```

---

## Step 1 — Gather vulnerability report

Check CLAUDE.md (or `.claude/CLAUDE.md`) for declared package manager before running audit commands.
Check for an existing audit report from `dependency-audit`, or run a fresh audit:

**npm / pnpm / yarn:**

```bash
npm audit --json 2>/dev/null | head -200
```

**Python:**

```bash
pip-audit --format=json 2>/dev/null | head -200 \
  || safety check --json 2>/dev/null | head -200
```

**Go:**

```bash
govulncheck ./... 2>/dev/null | head -100
```

**Rust:**

```bash
cargo audit --json 2>/dev/null | head -100
```

**Maven (Java):**

```bash
mvn dependency:analyze -Dmaven.dependency.fail=true 2>/dev/null | head -100
```

**Gradle (Java):**

```bash
./gradlew dependencyCheckAnalyze 2>/dev/null | head -100
```

**NuGet (.NET):**

```bash
dotnet list package --vulnerable 2>/dev/null | head -100
```

---

## Step 2 — Triage findings

Classify each vulnerability:

- **CRITICAL / HIGH** — must patch before merge
- **MODERATE** — patch if a non-breaking fix exists
- **LOW** — note, patch in follow-up

If `$0` is a specific package name, scope to that package only.
If `$0` is `--dry-run`, report what would be changed without writing files.

---

## Step 3 — Delegate to sec-patch-agent

Pass to `@agents/sec-patch-agent`:

- Full vulnerability list from Step 1 (CRITICAL + HIGH at minimum)
- Ecosystem (npm / pip / go / cargo)
- `$0` argument (package filter or `--dry-run`)
- Manifest files that exist in this project only (use Glob to check presence before including): `package.json`, `go.mod`, `pyproject.toml`, `Cargo.toml`, `pom.xml`, `build.gradle`, `*.csproj`, `Gemfile`

The agent bumps versions, resolves conflicts, and patches breaking API changes.

---

## Step 4 — Verify

Run tests after patching:

```bash
if [ -f package.json ]; then
  npm install 2>&1 | tail -10
  npx jest --passWithNoTests 2>&1 | tail -20 \
    || npx vitest run 2>&1 | tail -20
elif [ -f pyproject.toml ]; then
  pip install -e . 2>&1 | tail -10
  python -m pytest -x -q 2>&1 | tail -20
elif [ -f go.mod ]; then
  go mod tidy 2>&1
  go test ./... 2>&1 | tail -20
elif [ -f Cargo.toml ]; then
  cargo update 2>&1 | tail -10
  cargo test 2>&1 | tail -20
elif [ -f pom.xml ]; then
  mvn test 2>&1 | tail -30
elif [ -f build.gradle ] || [ -f build.gradle.kts ]; then
  ./gradlew test 2>&1 | tail -30
elif ls *.csproj 2>/dev/null | head -1 | grep -q .; then
  dotnet restore 2>&1 | tail -10
  dotnet test 2>&1 | tail -30
fi
```

Report packages patched, tests PASS/FAIL, and any remaining unfixed CVEs.

> **Security vulnerabilities warrant documentation.** Run `/project:generate-rca <CVE-ID-or-description>` to file a Root Cause Analysis covering exposure window, blast radius, and remediation.
