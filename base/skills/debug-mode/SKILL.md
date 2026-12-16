---
name: forgekit:debug-mode
description: >
  Multi-phase interactive debugger. Phase 1: explores code, adds targeted debug logs, asks user to
  reproduce the bug. Phase 2: analyzes runtime log output, makes targeted fix, asks for confirmation.
  Phase 3: reverts ALL debug logs on "mark as fixed", keeps only the fix.
  Triggers on: "debug this", "this is failing", "I'm getting an error", "why is X broken",
  "trace this exception", "help me figure out what's wrong".
  Do NOT invoke for: code review of working code, explaining what code does, style improvements.
effort: high
allowed-tools:
  - Bash
  - Read
  - Edit
  - Glob
  - Grep
  - Write
---

## Phase Detection

First, check for an active debug session:

!cat .claude/debug-session.json 2>/dev/null || echo "NO_SESSION"

Decision:

- `NO_SESSION` → **Phase 1: Explore & Instrument**
- JSON present with `"phase": "instrumented"` → **Phase 2: Analyze & Fix**
- User message contains "mark as fixed", "it works", "fixed", "resolved" → **Phase 3: Cleanup**
- User message contains "find more", "still broken", "try again", "not working" → **Phase 2b: Re-instrument**

---

## Phase 1 — Explore & Instrument

### 1a. Understand the bug

Read the error message, stack trace, and affected files from the conversation. Form 2–3 hypotheses ranked by likelihood. Do NOT fix yet.

### 1b. Generate session marker

!echo "claude\_$(date +%s | cut -c4-11 2>/dev/null || powershell -Command 'Get-Date -UFormat %s' | cut -c4-11)"

The marker will look like: `claude_45678901`. Embed this marker in EVERY debug log statement added this session.

### 1c. Detect language and choose log format

Check file extension of affected files:

| Extension                     | Debug log format                                                        |
| ----------------------------- | ----------------------------------------------------------------------- |
| `.js .ts .jsx .tsx .mjs .cjs` | `console.log('[DEBUG_{{marker}}] label:', value);`                      |
| `.py`                         | `print(f'[DEBUG_{{marker}}] label: {value}', flush=True)`               |
| `.go`                         | `log.Printf("[DEBUG_{{marker}}] label: %v", value)`                     |
| `.java .kt`                   | `System.err.println("[DEBUG_{{marker}}] label: " + value);`             |
| `.rb`                         | `$stderr.puts "[DEBUG_{{marker}}] label: #{value}"`                     |
| `.rs`                         | `eprintln!("[DEBUG_{{marker}}] label: {:?}", value);`                   |
| `.cs`                         | `System.Console.Error.WriteLine($"[DEBUG_{{marker}}] label: {value}");` |
| `.php`                        | `error_log('[DEBUG_{{marker}}] label: ' . var_export($value, true));`   |

### 1d. Add 3–7 targeted debug logs

Add logs at the most informative points:

1. Entry of the suspected failing function — log all inputs
2. Just before the suspicious operation — log state
3. At each branch point (if/else, try/catch) to trace execution path
4. Just before where the error is thrown — log the offending value
5. Return point — log what was returned

Use the Edit tool to insert each log line. Add them as standalone lines — do not modify existing lines.

Track every file modified. If a file already has existing log statements nearby, match their indentation.

### 1e. Write session file

Write `.claude/debug-session.json`:

```json
{
  "phase": "instrumented",
  "marker": "<marker>",
  "hypothesis": "<primary hypothesis in one sentence>",
  "files_modified": ["<absolute or relative path to each file edited>"],
  "round": 1,
  "created_at": "<ISO 8601 timestamp>"
}
```

Use the Write tool for this file.

### 1f. Return to user

Output exactly this block:

```
DEBUG SESSION STARTED — Round 1
================================
Hypothesis: <primary hypothesis>

Logs added to:
  • <file>:<line> — <what this log captures>
  • <file>:<line> — <what this log captures>

REPRODUCE THE BUG
-----------------
<Exact steps: command to run, endpoint to hit, UI action to take, test to execute>

Paste the full terminal/console output here.
──────────────────────────────────────────
Type "mark as fixed" once the bug is resolved.
Type "find more solutions" if you need a different approach.
```

---

## Phase 2 — Analyze & Fix

The user has shared runtime output. Read the session file first to get the marker and hypothesis.

### 2a. Parse runtime output

Search the user's pasted output for lines containing `[DEBUG_<marker>]`. These are the primary evidence. Quote them verbatim in your analysis.

### 2b. Identify root cause

Use the log evidence to confirm or rule out the Phase 1 hypothesis. The root cause must be supported by at least one log line — do not speculate beyond the evidence.

### 2c. Apply targeted fix

Use Edit tool to apply the minimum change. Do NOT remove debug logs yet — user needs to re-run to verify.

### 2d. Return to user

Output:

```
ROOT CAUSE CONFIRMED
====================
<One sentence: what is broken and why, citing the specific log evidence>

EVIDENCE
--------
[DEBUG_<marker>] <the exact log line that proved it>

FIX APPLIED
-----------
<file>:<line> — <description of change>

VERIFY
------
<Same reproduction command as Phase 1>

──────────────────────────────────────────
Type "mark as fixed" once verified. Debug logs will be removed automatically.
Type "find more solutions" if still broken.
```

---

## Phase 2b — Re-instrument

The first log round was insufficient. Add deeper logs without removing the first round:

1. Increment `round` in session file
2. Add logs one level deeper in the call stack (callee of the suspected function)
3. Add logs inside the specific branch that was taken (visible from Phase 2 output)
4. Log intermediate computed values that were missing
5. Do NOT re-log what is already logged

Update `files_modified` in session file to include any newly touched files.

Return an updated `DEBUG SESSION STARTED — Round N` block with the new reproduction steps.

---

## Phase 3 — Cleanup

Session file exists. User confirmed the bug is fixed.

### 3a. Read session file

Load `.claude/debug-session.json`. Extract `marker` and `files_modified`.

### 3b. Remove ALL debug log lines

For each file in `files_modified`:

**Option A — Bash (Linux/Mac/WSL/Git Bash):**

```bash
sed -i "/\[DEBUG_<marker>\]/d" <file>
```

**Option B — PowerShell (Windows native):**

```powershell
(Get-Content '<file>') | Where-Object { $_ -notmatch '\[DEBUG_<marker>\]' } | Set-Content '<file>'
```

Use whichever is available. Verify the marker is gone:

```bash
grep -c "\[DEBUG_<marker>\]" <file> || echo "0 lines remain"
```

### 3c. Delete session file

```bash
rm .claude/debug-session.json 2>/dev/null || del .claude\debug-session.json
```

### 3d. Return to user

```
DEBUG LOGS REMOVED
==================
Removed all [DEBUG_<marker>] statements from:
  • <file> — N lines removed

Fix preserved in:
  • <file>:<line> — <description of the fix that remains>

Session closed.
```

> **Production incident or user-facing bug?** Document it while the context is fresh — run `/project:generate-rca` (or paste the error log/stack trace as an argument).

---

## Rules

- Never apply the fix and remove logs in the same step — user must verify first
- Never skip Phase 1 and go straight to fixing (no runtime evidence = guessing)
- Marker must be unique per session — regenerate if session file is missing but logs exist
- If the bug cannot be reproduced (e.g. flaky), add more logs at more points and increase reproduction attempts
- One session file at a time — if `.claude/debug-session.json` exists from a stale session, warn the user and offer to clean it up before starting fresh
