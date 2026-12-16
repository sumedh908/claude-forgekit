---
name: forgekit:dependency-audit
description: >
  Scan package manifests for security vulnerabilities, unused packages, and outdated versions.
  Runs in a fork to keep verbose output out of the main context.
  Invoke manually as /forgekit:dependency-audit.
  Triggers on: "scan dependencies", "check packages for vulnerabilities", "unused dependencies",
  "outdated packages", "check npm/pip/go modules", "/forgekit:dependency-audit".
  Do NOT invoke for: adding or updating a specific package, database schema/query review (use db-review),
  or general code review.
disable-model-invocation: true
user-invocable: true
model: claude-haiku-5-5
effort: medium
context: fork
allowed-tools:
  - Bash
---

## Step 1 — Detect package manager and language

Check CLAUDE.md (or `.claude/CLAUDE.md`) first for declared stack and package manager.
Otherwise detect from lock files and manifests:

```bash
if [ -f package-lock.json ]; then echo "npm"
elif [ -f yarn.lock ]; then echo "yarn"
elif [ -f pnpm-lock.yaml ]; then echo "pnpm"
elif [ -f bun.lockb ]; then echo "bun"
elif [ -f requirements.txt ] || [ -f pyproject.toml ]; then echo "pip"
elif [ -f go.mod ]; then echo "go"
elif [ -f Cargo.toml ]; then echo "cargo"
elif [ -f pom.xml ]; then echo "maven"
elif [ -f build.gradle ] || [ -f build.gradle.kts ]; then echo "gradle"
elif ls *.csproj 2>/dev/null | head -1 | grep -q .; then echo "nuget"
elif [ -f Gemfile ]; then echo "bundler"
else echo "unknown"
fi
```

---

## Step 2 — Security audit

Run the appropriate audit tool and capture output. Limit to 30 lines.

**npm / yarn / pnpm / bun:**

```bash
npm audit --audit-level=moderate 2>&1 | tail -30
```

**pip:**

```bash
pip-audit 2>&1 | tail -30 || safety check 2>&1 | tail -30
```

**Go:**

```bash
govulncheck ./... 2>&1 | tail -30
```

**Cargo:**

```bash
cargo audit 2>&1 | tail -30
```

**Maven:**

```bash
mvn dependency:analyze 2>&1 | grep -E "WARNING|ERROR|vulnerability" | tail -30
```

**Gradle:**

```bash
./gradlew dependencyInsight 2>&1 | tail -30
```

**NuGet (.NET):**

```bash
dotnet list package --vulnerable 2>&1 | tail -30
```

**Bundler (Ruby):**

```bash
bundle audit check --update 2>&1 | tail -30
```

---

## Step 3 — Unused dependencies

**Node.js:**

```bash
npx depcheck --ignores="@types/*,eslint-*,prettier,husky,lint-staged" 2>&1 | tail -30
```

**Python:**

```bash
pip-autoremove --list 2>&1 | tail -20
```

---

## Step 4 — Outdated packages (top 15)

**npm:**

```bash
npm outdated 2>&1 | head -20
```

**pip:**

```bash
pip list --outdated 2>&1 | head -20
```

**Go:**

```bash
go list -u -m all 2>&1 | grep "\[" | head -15
```

**Cargo:**

```bash
cargo outdated 2>&1 | head -20
```

**Maven:**

```bash
mvn versions:display-dependency-updates 2>&1 | grep -E "\[INFO\].*->|\[WARNING\]" | head -20
```

**NuGet (.NET):**

```bash
dotnet list package --outdated 2>&1 | head -20
```

---

## Step 5 — Report

Output this structure exactly:

```
DEPENDENCY AUDIT REPORT
=======================
Project: <package name from manifest>
Audited: <date>

SECURITY VULNERABILITIES
------------------------
<CRITICAL|HIGH|MODERATE> <package@version> — <CVE or advisory> — fix: <command>

(None found if clean)

UNUSED DEPENDENCIES
-------------------
<package> — remove with: npm uninstall <package>

(None found if clean)

OUTDATED PACKAGES (major version behind)
-----------------------------------------
<package> — current: <x.y.z> — latest: <a.b.c> — update: <command>

ACTION ITEMS
------------
1. CRITICAL: <exact fix command for any critical/high CVEs — do these first>
2. CLEANUP: <removal commands for unused packages>
3. OPTIONAL: <update commands for outdated packages>
```

---

## Rules

- Do NOT automatically run `install`, `update`, `uninstall`, or `upgrade` — report and list commands only
- Do NOT flag `@types/*` packages as unused — they are dev-only type augmentations
- Do NOT flag `peerDependencies` as unused
- Severity classification:
  - `BLOCK` — critical or high CVE
  - `WARN` — moderate CVE, or package 2+ major versions behind
  - `INFO` — low CVE, or 1 major version behind
