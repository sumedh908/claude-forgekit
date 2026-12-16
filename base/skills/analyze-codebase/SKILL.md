---
name: forgekit:analyze-codebase
description: >
  Run a comprehensive codebase health analysis covering three dimensions: dependency security
  and staleness, test coverage percentage and gaps, and code quality metrics (complexity,
  duplication, lint violations, lines of code). Produces a weighted health score (0–100) and
  prioritised action items. Delegates each dimension to a parallel inline Agent call so that
  verbose CLI output never pollutes the main context — interactive follow-up works after the report.
  Triggers on: "analyze the codebase", "codebase health", "health check", "code quality report",
  "check test coverage", "dependency scan", "run analysis", "/forgekit:analyze-codebase".
  Do NOT invoke for: reviewing a specific PR diff (use code-review), explaining individual files
  (use explain-code), debugging a failure (use debug-mode), or fixing a bug (use fix-issue).
user-invocable: true
model: claude-sonnet-5-5
effort: high
argument-hint: '[path] [--deps|--coverage|--quality|--all]'
context: fork
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
  - Agent
  - AskUserQuestion
---

## FIRST: Parse arguments — do this before anything else

**If `$0` is empty, call `AskUserQuestion` immediately before running any commands.**

```
Question : "What would you like to analyse?"
Option 1 : label="Full codebase"
           description="Scan the entire working directory across all three dimensions"
Option 2 : label="Specific path"
           description="Enter a directory or file path to scope the analysis"
Option 3 : label="Choose dimensions"
           description="Select which aspects to analyse: dependencies, test coverage, and/or code quality"
```

- **"Full codebase"** → `SCOPE=.`, `DIMENSIONS=all`; proceed to Phase 1
- **"Specific path"** → reply `"Enter the directory or file path:"` and wait; treat the response as `SCOPE`; set `DIMENSIONS=all`; proceed to Phase 1
- **"Choose dimensions"** → call a second `AskUserQuestion`:
  ```
  Question    : "Which dimensions should I analyse?"
  MultiSelect : true
  Option 1    : label="Dependencies"   description="Security CVEs, unused packages, outdated versions"
  Option 2    : label="Test coverage"  description="Coverage percentage and uncovered files"
  Option 3    : label="Code quality"   description="Complexity, duplication, lint violations, lines of code"
  ```
  Set `SCOPE=.` and `DIMENSIONS=<selected>`; proceed to Phase 1.

**Token parsing when `$0` is non-empty:**

- Extract `--` flag tokens → `DIMENSIONS` (values: `deps`, `coverage`, `quality`, `all`; default `all`)
- Remaining non-flag token(s) → `SCOPE` (default `.`)

---

## Phase 1 — Stack detection (inline, quick)

Output the status line: `Detecting stack…`

**First: read CLAUDE.md** (or `.claude/CLAUDE.md`) for declared stack/package manager. If found, use those values and skip the manifest checks below.

Run manifest checks only as fallback when CLAUDE.md does not declare the stack:

```bash
# Language and package manager
STACK=""
PKG_MGR=""

[ -f package.json ]       && STACK="node"
[ -f pyproject.toml ] || [ -f requirements.txt ] && STACK="python"
[ -f go.mod ]             && STACK="go"
[ -f Cargo.toml ]         && STACK="rust"
[ -f pom.xml ] || [ -f build.gradle ] || [ -f build.gradle.kts ] && STACK="java"
ls *.csproj 2>/dev/null | head -1 | grep -q . && STACK="dotnet"
[ -f Gemfile ]            && STACK="ruby"

[ -f package-lock.json ]  && PKG_MGR="npm"
[ -f yarn.lock ]          && PKG_MGR="yarn"
[ -f pnpm-lock.yaml ]     && PKG_MGR="pnpm"
[ -f bun.lockb ]          && PKG_MGR="bun"
[ -f pom.xml ]            && PKG_MGR="maven"
[ -f build.gradle ]       && PKG_MGR="gradle"
ls *.csproj 2>/dev/null | head -1 | grep -q . && PKG_MGR="nuget"

echo "STACK=$STACK PKG_MGR=$PKG_MGR"
```

```bash
# Test runner
[ -f package.json ] && grep -E '"jest"|"vitest"|"mocha"' package.json 2>/dev/null | head -2
[ -f pytest.ini ] || ([ -f pyproject.toml ] && grep -q pytest pyproject.toml 2>/dev/null) && echo "pytest"
[ -f go.mod ] && echo "go test"
[ -f Cargo.toml ] && echo "cargo test"
[ -f pom.xml ] && echo "junit"
ls *.csproj 2>/dev/null | head -1 | grep -q . && echo "xunit/nunit/mstest"
```

```bash
# Linter config present?
ls .eslintrc* eslint.config* biome.json .flake8 .pylintrc .golangci* .editorconfig 2>/dev/null | head -4
```

Output a one-line stack summary (e.g. `Stack: node (npm) | Test: jest | Linter: eslint`) before proceeding to Phase 2.

---

## Phase 2 — Delegate analysis dimensions (parallel Agent calls)

**Launch all enabled Agent calls in a single message — do NOT wait for one before starting another.**

Each Agent receives a self-contained prompt with the detected `STACK`, `PKG_MGR`, and `SCOPE`. Each agent runs its own shell commands in isolation, then returns only a **structured summary** — never raw verbose output. This keeps the main context clean and the session responsive.

---

### Agent A — Dependency analysis (when `DIMENSIONS` includes `deps` or `all`)

Prompt to pass verbatim:

```
You are performing the dependency dimension of a codebase health analysis.
STACK: <STACK>   PKG_MGR: <PKG_MGR>   SCOPE: <SCOPE>

Run audit command based on the detected tech stack. Capture output. Limit every command to 30 lines max (head/tail).
Never run install, update, uninstall, or upgrade — report only.
If a tool is not installed, output "⚠ <tool> not available" and skip that check.

## Security vulnerabilities

npm/yarn/pnpm:
  npm audit --audit-level=moderate 2>&1 | tail -30

pip:
  pip-audit --format=columns 2>&1 | tail -30
  (fallback) safety check 2>&1 | tail -20

Go:
  govulncheck ./... 2>&1 | grep -E "Vulnerability|Found|Fixed" | head -20

Rust:
  cargo audit 2>&1 | grep -E "error\[|warning\[|ID:" | head -20

## Outdated packages (top 10 major-version gaps)

npm:   npm outdated 2>&1 | head -15
pip:   pip list --outdated --format=columns 2>&1 | head -15
Go:    go list -u -m all 2>&1 | grep "\[" | head -10
Cargo: cargo outdated 2>&1 | head -15

## Unused dependencies

Node.js: npx depcheck --ignores="@types/*,eslint-*,prettier,husky,lint-staged" 2>&1 | grep -E "Unused|unused" | head -15
Python:  pip-autoremove --list 2>&1 | head -10

## Return this exact structure — no other output:

DEPENDENCY_SUMMARY
==================
Security:
  CRITICAL: <count> | HIGH: <count> | MODERATE: <count> | LOW: <count>
  <package> — <severity> — <CVE/advisory> — fix: <exact command>
  (or: ✅ No vulnerabilities found)

Outdated (major behind):
  <package> — current: <x.y.z> — latest: <a.b.c>
  (or: ✅ All packages up to date)

Unused:
  <package> — remove: <uninstall command>
  (or: ✅ No unused dependencies found)

SCORE_DEPS: <0-100>
  Scoring: start at 100; deduct 20/critical CVE, 10/high CVE, 5/moderate CVE, 2/unused package, 1/outdated major
```

---

### Agent B — Test coverage (when `DIMENSIONS` includes `coverage` or `all`)

Prompt to pass verbatim:

```
You are performing the test coverage dimension of a codebase health analysis.
STACK: <STACK>   PKG_MGR: <PKG_MGR>   SCOPE: <SCOPE>

Run the appropriate coverage command. Limit output to 40 lines. Do not run build commands.
If the coverage tool is not installed or the run fails (e.g. missing .env), note why and skip.

## Return this exact structure — no other output:

COVERAGE_SUMMARY
================
Tool: <tool used or "not available">

Statements : <XX>% (or N/A)
Branches   : <XX>% (or N/A)
Functions  : <XX>% (or N/A)
Lines      : <XX>%  ← primary metric

Lowest-coverage files (top 5):
  <file> — <XX>%
  (or: ✅ All files above 80%)

SCORE_COVERAGE: <0-100>
  Score = line coverage % directly (e.g. 73% lines → score 73).
  If tool not available → score -1 (will be excluded from weighted average).
```

---

### Agent C — Code quality metrics (when `DIMENSIONS` includes `quality` or `all`)

Prompt to pass verbatim:

```
You are performing the code quality dimension of a codebase health analysis.
STACK: <STACK>   PKG_MGR: <PKG_MGR>   SCOPE: <SCOPE>

Run each check. Cap every command at 30 lines. Skip gracefully if tool absent.

## Lines of code
Try in order — use first that works:
  cloc "$SCOPE" --quiet --exclude-dir=node_modules,dist,build,.git,coverage,target 2>/dev/null | tail -5
  tokei "$SCOPE" 2>/dev/null | tail -5
  find "$SCOPE" -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.js" -o -name "*.py" -o -name "*.go" -o -name "*.rs" -o -name "*.java" \) ! -path "*/node_modules/*" ! -path "*/.git/*" ! -path "*/dist/*" | xargs wc -l 2>/dev/null | tail -3

## Cyclomatic complexity
Node.js/TypeScript:
  npx ts-complexity . 2>/dev/null | sort -t: -k2 -rn | head -10
  (fallback) npx cr --format plain . 2>/dev/null | grep -E "complexity" | sort -rn | head -10
Python:
  radon cc "$SCOPE" -s -a -n C 2>/dev/null | tail -15
  (fallback) python -m radon cc "$SCOPE" -s -a -n C 2>/dev/null | tail -15
Go:
  gocyclo -over 10 "$SCOPE" 2>/dev/null | head -10
Rust:
  cargo clippy --message-format=short 2>&1 | grep "warning:" | head -15

## Code duplication
  npx jscpd "$SCOPE" --ignore "node_modules,dist,build,coverage,.git" --reporters console --threshold 0 --min-lines 5 2>&1 | grep -E "duplicat|Clone|%" | head -10
  (Python fallback) pylint "$SCOPE" --disable=all --enable=duplicate-code 2>&1 | grep -E "similar|duplicate" | head -10

## Lint violations count
Node.js: npx eslint "$SCOPE" --format compact 2>&1 | tail -5
         (biome fallback) [ -f biome.json ] && npx biome check "$SCOPE" 2>&1 | grep -E "error|warning|found" | tail -5
Python:  pylint "$SCOPE" 2>&1 | grep -E "rated at|error|warning" | tail -5
         (flake8 fallback) flake8 "$SCOPE" --count --statistics 2>&1 | tail -5
Go:      golangci-lint run "$SCOPE" 2>&1 | tail -10
         (fallback) go vet ./... 2>&1 | head -10
Rust:    cargo clippy --message-format=short 2>&1 | grep -cE "^warning:|^error:" | head -3

## Return this exact structure — no other output:

QUALITY_SUMMARY
===============
Lines of code: <N> code / <N> comment / <N> blank  (tool: cloc|tokei|wc)

Complexity:
  Tool: <tool used or "not available">
  Average: <N> (threshold: 10)
  High-complexity functions (>15):
    <function> in <file> — <N>
  (or: ✅ No functions exceed complexity threshold)

Duplication:
  <N>% duplicate (<N> clones detected)
  (or: ✅ No significant duplication detected)

Lint:
  Errors: <N> | Warnings: <N>
  (or: ✅ No lint issues)

SCORE_QUALITY: <0-100>
  Scoring: start at 100
  Deduct 2 per lint error (cap -30), 1 per lint warning (cap -15)
  Deduct 5 per function with complexity > 15 (cap -20)
  Deduct 10 if duplication > 5%, deduct 5 if > 2%
```

---

## Phase 3 — Aggregate and render report

Wait for all launched agents to return before proceeding.

Compute weighted health score:

| Dimension     | Weight | Notes                                                    |
| ------------- | ------ | -------------------------------------------------------- |
| Dependencies  | 30%    | Always included                                          |
| Test coverage | 35%    | Excluded and weight redistributed if `SCORE_COVERAGE=-1` |
| Code quality  | 35%    | Always included                                          |

If `SCORE_COVERAGE=-1`: redistribute → deps 46%, quality 54%.

Render:

```
╔══════════════════════════════════════════════════════════════╗
║               CODEBASE HEALTH REPORT                         ║
╠══════════════════════════════════════════════════════════════╣
║  Project : <name from manifest, or directory name>           ║
║  Path    : <SCOPE>                                           ║
║  Stack   : <STACK> (<PKG_MGR>)                               ║
║  Date    : <today>                                           ║
╚══════════════════════════════════════════════════════════════╝

OVERALL HEALTH SCORE: XX/100
  [████████████████░░░░] XX%

  Dependencies  : XX/100
  Test Coverage : XX/100  (XX% line coverage)
  Code Quality  : XX/100

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
DEPENDENCY ANALYSIS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Security:
  🔴 CRITICAL : <package> — <CVE> — fix: <command>
  🟠 HIGH     : <package> — <CVE> — fix: <command>
  ✅ No critical/high vulnerabilities

Outdated (major behind):
  📅 <package> — <current> → <latest>

Unused:
  📦 <package> — remove: <command>

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TEST COVERAGE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Statements : XX%
  Branches   : XX%
  Functions  : XX%
  Lines      : XX%

  Lowest-coverage files:
    <file> — XX%

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
CODE QUALITY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  Lines of code  : <N> (code) / <N> (comments) / <N> (blank)
  Lint           : <N> errors, <N> warnings
  Avg complexity : <N>  (threshold: 10)
  Duplication    : <N>%

  High-complexity functions (>15):
    <function> in <file> — complexity <N>

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ACTION ITEMS  (by priority)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

🔴 CRITICAL (fix first):
  1. <exact command — e.g. npm audit fix --force for specific CVE>

🟠 HIGH:
  2. <action with command>

🟡 MEDIUM:
  3. <action>

💡 OPTIONAL:
  4. <action>

(Omit any priority level that has no items)
```

---

## Rules

- Output `Detecting stack…`, `Launching analysis agents…`, then `Building report…` as status lines before each phase — never silently process
- Every Bash command inside Agent prompts is capped at `head/tail -30` — no exceptions
- When a tool is missing, emit `⚠ <tool> not available — skipping` and continue; never abort the whole analysis
- Never run `install`, `update`, `uninstall`, `upgrade`, `build`, or any command that modifies the project
- If a coverage run fails (e.g. missing `.env`, broken test suite), note the error and set `SCORE_COVERAGE=-1`
- Dimension scores are integers 0–100; negative scores mean "not available" and are excluded from the weighted average

---

## Interactive session

After the report is shown, remain active for follow-up. Do not close the skill.

The user may:

- **Drill down** — "explain the highest-complexity function", "which files have no tests?", "show me the critical CVEs"
- **Prioritise** — "what should I fix first?", "only security findings"
- **Fix guidance** — "how do I remove unused deps?", "what test should I write for `<file>`?"
- **Re-run a dimension** — "re-run coverage now that I've set up `.env`"

Answer using only the analysis context already collected. Do not re-run all agents unless the user explicitly asks to re-run a dimension. For re-run requests, spawn a single new Agent call for that dimension only and update the relevant section of the report.

**End the session** when the user says "done", "exit", "close", "thanks", or any equivalent closing phrase. Reply with one closing line and stop.
