#!/usr/bin/env bash
# ForgeKit — git safety guard
# Event: PreToolUse(Bash)
# Blocks, regardless of branch: force-push, reset --hard, clean -f/-fd/-df,
# branch -D, checkout ., restore . (destructive/hard-to-reverse local ops)
# Blocks, for plain `git push` only: main, master, production, prod, release/*
# Exit 2 = block with message. Exit 0 = allow.

set -euo pipefail

INPUT=$(cat)

if [ -z "$INPUT" ]; then
  exit 0
fi

# Extract the "command" field from the tool_input JSON
# Use node (guaranteed available in Claude Code environments) with python3 fallback.
if command -v node >/dev/null 2>&1; then
  COMMAND=$(node -e "
    try {
      const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
      process.stdout.write(d?.tool_input?.command || '');
    } catch { process.stdout.write(''); }
  " <<< "$INPUT" 2>/dev/null || echo "")
elif command -v python3 >/dev/null 2>&1; then
  COMMAND=$(python3 -c "
import sys, json
try:
    d = json.loads(sys.stdin.read())
    print(d.get('tool_input', {}).get('command', ''), end='')
except:
    pass
" <<< "$INPUT" 2>/dev/null || echo "")
else
  # Fallback: simple string grep (less precise but safe — only false negatives)
  COMMAND=$(echo "$INPUT" | grep -o '"command":"[^"]*"' | head -1 | sed 's/"command":"//;s/"$//' || echo "")
fi

# Only check commands that contain git anywhere (compound commands such as
# `cd x && git push origin main` must not slip through)
if ! echo "$COMMAND" | grep -qE '(^|[;&|(`]|\$\()\s*git\s'; then
  exit 0
fi

# Destructive/irreversible operations — blocked regardless of branch
DESTRUCTIVE_PATTERN='reset\s+--hard|clean\s+-(fd|df|f)\b|branch\s+-D|checkout\s+\.\s*$|restore\s+\.\s*$|push\s+.*(--force\b|-f\b)'

if echo "$COMMAND" | grep -qE "$DESTRUCTIVE_PATTERN"; then
  echo "╔══════════════════════════════════════════════════════════╗" >&2
  echo "║  BLOCKED: Destructive git operation                       ║" >&2
  echo "╚══════════════════════════════════════════════════════════╝" >&2
  echo "" >&2
  echo "Command: $COMMAND" >&2
  echo "" >&2
  echo "This discards uncommitted work or rewrites shared history and" >&2
  echo "cannot be safely undone." >&2
  echo "" >&2
  echo "If this is genuinely what's needed, ask the user to run it directly." >&2
  exit 2
fi

# Only check git push commands for protected branches (anywhere in the command string)
if ! echo "$COMMAND" | grep -qE '(^|[;&|(`]|\$\()\s*git\s+push'; then
  exit 0
fi

# Inspect only the `git push ...` segment (up to the next ; & |) so other parts of
# a compound command are not mistaken for branch names.
PUSH_SEGMENTS=$(echo "$COMMAND" | grep -oE 'git[[:space:]]+push[^;&|]*' || true)

# Match the protected branch as a WHOLE ref name: a token on its own, the
# destination of a refspec (HEAD:main, +main, refs/heads/main), or release/*.
# `feat/main-menu` and `fix/domain-prod` are different branches and must pass.
PROTECTED_PATTERN='(^|[[:space:]:+"'"'"'])(refs/heads/)?(main|master|production|prod)($|[[:space:]"'"'"'])|(^|[[:space:]:+"'"'"'])(refs/heads/)?release/'

if echo "$PUSH_SEGMENTS" | grep -qE "$PROTECTED_PATTERN"; then
  echo "╔══════════════════════════════════════════════════════════╗" >&2
  echo "║  BLOCKED: Direct push to protected branch                ║" >&2
  echo "╚══════════════════════════════════════════════════════════╝" >&2
  echo "" >&2
  echo "Command: $COMMAND" >&2
  echo "" >&2
  echo "Protected branches: main, master, production, prod, release/*" >&2
  echo "" >&2
  echo "Required: use a feature branch and open a pull request." >&2
  echo "  git checkout -b feat/your-change" >&2
  echo "  git push origin feat/your-change" >&2
  exit 2
fi

exit 0
