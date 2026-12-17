---
name: forgekit:i18n-sync
description: >
  Extracts hardcoded strings from UI files and manages translation locale files.
  Replaces raw strings with i18n function calls and writes key-value pairs to JSON/YAML
  locale files. Delegates all edits to i18n-agent.
  Triggers on: "/forgekit:i18n-sync", "extract hardcoded strings", "add i18n support",
  "internationalise this file", "sync locale files", "add translations for".
  Do NOT invoke for: general refactoring (use refactor-code) or doc generation (use generate-api-docs).
disable-model-invocation: true
model: claude-haiku-5-5
effort: medium
argument-hint: '[file | directory | --check]'
context: fork
allowed-tools:
  - Bash
  - Read
  - Glob
  - Grep
---

## Step 0 — Require argument

If `$0` is absent, output the following usage block and stop — do not proceed further:

```
No target provided. Re-invoke with one of the following:

  /forgekit:i18n-sync <file>         e.g. src/components/Login.tsx
  /forgekit:i18n-sync <directory>    e.g. src/components/
  /forgekit:i18n-sync --check        Report hardcoded strings without making any edits
```

---

## Step 1 — Detect i18n library

```bash
[ -f package.json ] && grep -E '"react-i18next"|"next-intl"|"i18next"|"vue-i18n"|"@angular/localize"|"@lingui/core"' package.json
[ -f pyproject.toml ] && grep -E 'babel|gettext' pyproject.toml
```

Determine:

- **Library**: react-i18next / next-intl / vue-i18n / Angular i18n / lingui / custom
- **Translation function**: `t()`, `$t()`, `i18n.t()`, `_()`, etc.
- **Locale directory**: `public/locales/`, `src/locales/`, `i18n/`, `translations/`
- **Format**: JSON, YAML, or PO files

If no i18n library is detected, ask the user which they want to add.

---

## Step 2 — Find target files

`$0` may be a file path, a directory, or `--check` (report only, no edits).

If `$0` is absent, use `AskUserQuestion`:

```
Question : "What would you like to internationalise?"
Option 1 : label="Scan the entire UI"
           description="Automatically scan all component and page files"
Option 2 : label="Specific file or directory"
           description="Enter the path to process"
Option 3 : label="Check only (no edits)"
           description="Report hardcoded strings without making any changes"
```

- **"Scan the entire UI"** → proceed with no path (scan default UI directories below)
- **"Specific file or directory"** → reply with `"Enter the file or directory path:"` and wait; set `$0=<response>`
- **"Check only (no edits)"** → set `$0=--check`; proceed with full scan

If not provided, scan common UI directories:

```bash
find . \( -name "*.tsx" -o -name "*.jsx" -o -name "*.vue" -o -name "*.svelte" \) \
  ! -path "*/node_modules/*" ! -path "*/.git/*" | head -40
```

---

## Step 3 — Inventory existing locale keys

```bash
find . \( -name "*.json" -o -name "*.yaml" \) \
  \( -path "*/locale*" -o -path "*/i18n*" -o -path "*/translations*" \) \
  | grep -v node_modules | head -10
```

Read the primary locale file (usually `en.json` or `en/common.json`) to avoid duplicate keys.

---

## Step 4 — Delegate to i18n-agent

Pass to `@agents/i18n-agent`:

- i18n library and translation function detected above
- Target files from Step 2 (or `--check` flag) — maximum 40 files; the Step 2 scan is already capped at 40
- Existing locale file paths and key list from Step 3
- Locale directory path

The agent replaces hardcoded strings and writes new keys to locale files.

---

## Step 5 — Confirm output

```bash
git diff --stat HEAD 2>/dev/null | head -20
```

Report files updated and new locale keys added. If `--check`, report strings found without patching.
