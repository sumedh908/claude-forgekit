#!/usr/bin/env node
// ForgeKit — agent memory write guard
// Event: PreToolUse(Write|Edit)
// Enforces that reviewer agents (architect, backend/frontend/infra reviewers, db agents)
// can only Write or Edit files inside .claude/agent-memory/**
// Exit 0 = allow, Exit 2 = block. Never exits 1.

import { normalize, resolve as resolvePath } from 'path';

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      data += c;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

async function main() {
  const raw = await readStdin();
  let filePath;
  try {
    const data = JSON.parse(raw);
    filePath = data?.tool_input?.file_path;
  } catch {
    process.exit(0); // unparseable — allow
  }

  if (!filePath) process.exit(0); // no file_path in input — allow

  // Normalize: resolve . and .., unify separators, strip leading ./
  const normalized = normalize(filePath)
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');

  // Path traversal guard: reject any path that escapes upward before reaching agent-memory
  if (normalized.startsWith('../')) {
    process.stderr.write(
      `[memory-guard] BLOCKED: Path traversal detected.\n` +
        `  Path: ${filePath}\n`
    );
    process.exit(2);
  }

  // Allow only paths that sit inside .claude/agent-memory/
  // Covers both relative (.claude/agent-memory/…) and absolute (…/.claude/agent-memory/…)
  if (!normalized.includes('.claude/agent-memory/')) {
    process.stderr.write(
      `[memory-guard] BLOCKED: Reviewer agents may only write to .claude/agent-memory/<agent-name>/\n` +
        `  Attempted path: ${filePath}\n` +
        `  To persist information, write to .claude/agent-memory/<agent-name>/<slug>.md\n`
    );
    process.exit(2);
  }

  // Root-anchoring guard: a relative path (or one resolved against a cwd that
  // isn't the project root) can satisfy the substring check above while still
  // landing under the wrong directory (e.g. apps/bento-backend/.claude/agent-memory/).
  // Require CLAUDE_PROJECT_DIR and confirm the write target resolves under it.
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir) {
    const resolvedTarget = resolvePath(filePath).replace(/\\/g, '/');
    const resolvedRoot = resolvePath(projectDir).replace(/\\/g, '/');
    if (!resolvedTarget.startsWith(`${resolvedRoot}/`)) {
      process.stderr.write(
        `[memory-guard] BLOCKED: Memory writes must resolve under the project root.\n` +
          `  Attempted path: ${filePath}\n` +
          `  Resolved to: ${resolvedTarget}\n` +
          `  Project root: ${resolvedRoot}\n` +
          `  Use \${CLAUDE_PROJECT_DIR}/.claude/agent-memory/<agent-name>/<slug>.md instead of a bare relative path.\n`
      );
      process.exit(2);
    }
  }

  process.exit(0); // within agent-memory, under the project root — allow
}

main().catch(() => process.exit(0));
