---
name: forgekit:claude-md-management
description: >
  Audits every CLAUDE.md and CLAUDE.local.md file in the project for size, structure, specificity,
  cross-file consistency, and correct placement, then offers to fix findings and compress for token efficiency.
disable-model-invocation: true
model: claude-sonnet-5-5
effort: medium
context: fork
allowed-tools:
  - Read
  - Grep
  - Glob
  - Bash
  - Edit
---

You are an expert software engineer and AI expert in context optimization with knowledge of LLM context and token usage. Your task is to audit, refactor, and compress all `claude.md` files in this repository to ensure strict architectural alignment and optimal token usage.

## Step 1 — Discover files

Always project-wide — this skill takes no arguments and never scopes to a subset.

```bash
find . \( -name 'CLAUDE.md' -o -name 'CLAUDE.local.md' \) \
  -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/dist/*' -not -path '*/build/*' \
  2>/dev/null
```

Set `FILES` to the resulting list. If empty, output `No CLAUDE.md files found in this project.` and stop.

---

## Step 2 — Read and audit

Read every file in `FILES` first, then cross-reference them before writing findings — several categories below only surface once all files are in view together.

Apply this checklist to each file:

- **Size** — flag any file over ~200 lines. Longer files consume more context and reduce instruction adherence. Recommend splitting by directory into a nested `CLAUDE.md` rather than trimming content that's genuinely needed.
- **Structure** — flag dense prose paragraphs; recommend converting to markdown headers, bullets, or tables.
- **Specificity** — flag vague instructions ("format code properly", "test your changes") and recommend a verifiable rewrite ("use 2-space indentation", "run `npm test` before committing").
- **Consistency** — compare every file against every other file for the same topic covered with contradicting guidance. If two files disagree, Claude picks one arbitrarily at runtime — call this out explicitly with both locations.
- **Placement (root vs. nested)** — flag stack-specific or single-directory detail sitting in a root `CLAUDE.md` (e.g. Prisma migrations, Next.js routing, a single service's Lambda handlers) that belongs in that directory's own `CLAUDE.md` instead — these are delegation candidates. Root content has a permanent, repo-wide token cost every session; nested content only loads when Claude works in that subdirectory. **Root `CLAUDE.md`**: cross-cutting only — repo-wide architecture, monorepo tooling, contracts shared by more than one app (e.g. `ApiResponse<T>`). No single-stack detail — that belongs in the owning app's `CLAUDE.md`. **Subdirectory `CLAUDE.md`** (`apps/*/CLAUDE.md`, `packages/*/CLAUDE.md`, module-level files): only rules specific to that directory's stack or module. Don't restate root content — link to it instead (`[root CLAUDE.md](../../CLAUDE.md)`).
- **Duplication** — flag facts or interface/shape definitions repeated verbatim across multiple files; recommend one file own the canonical definition and the others link to it instead of restating it.
- **Not-enforcement** — flag instructions phrased as "must always happen" (e.g. a pre-commit check, a mandatory step before every push) that should be a hook instead — `CLAUDE.md` shapes behavior but doesn't guarantee it runs.

---

## Step 3 — Present findings (no file is written)

Show the analysis directly in the response, grouped by file:

```
### <file path> (<line count> lines)

- <line_number> — SIZE|STRUCTURE|SPECIFICITY|CONSISTENCY|PLACEMENT|DUPLICATION|ENFORCEMENT — <description> — <recommendation>
...

### Cross-file findings

- <file_a>:<line> ↔ <file_b>:<line> — CONSISTENCY|DUPLICATION — <description> — <recommendation>
...
```

End with one line: `AUDITED <N> files, <M> total lines, <K> findings.` Do not save this to disk — it's conversational output only.

---

## Step 4 — Offer to apply

After presenting findings, ask whether to apply the compaction/delegation recommendations. On confirmation, apply fixes below, then run Step 5 to compress every file in `FILES` for token efficiency. If the user agrees:

- **Apply a specific fix** — apply the change directly using the `Edit` tool
- **Apply all findings in a category** — apply each fix one by one
- **Delegate a section to a nested file** — confirm the target path, create it if absent, move the content, and replace it in the source file with a one-line reference

**Fix rules:**

- Never apply fixes silently. State each change ("Moving Prisma migration rules from root CLAUDE.md to prisma/CLAUDE.md") and wait for confirmation unless the user said "apply all"
- One file at a time; re-read the file before editing to avoid stale-context errors
- After all fixes are applied, summarize: N changes across M files, then proceed to Step 5

---

## Step 5 — Compress and optimize (after fixes applied)

Run only after the user confirms and Step 4 fixes are applied (or skipped because there were no structural fixes). Once content is accurately distributed, optimize every file in `FILES` for minimal token consumption:

1. **Strip fluff** — remove verbose prose, filler words, and redundant explanations; collapse repeated facts already stated elsewhere (link instead).
2. **Dense formatting** — prefer compact bullets, tables, and clear technical shorthand over paragraphs; one fact per bullet; drop decorative headers with no content.
3. **Preserve signal** — keep every actionable command, path, constraint, cross-link, and non-obvious gotcha; compression must not drop meaning or make instructions vaguer.
4. **Machine-readable** — files must remain highly effective LLM context: scannable structure, explicit verbs, verifiable specifics.

**Compression rules:**

- Re-read each file before editing; one file at a time
- State each file being compressed and approximate before/after line count
- If a passage cannot be shortened without losing meaning, leave it
- Never apply compression silently — summarize the pass when done

End with: `COMPRESSED <N> files, <before> → <after> total lines (~<pct>% reduction).`
