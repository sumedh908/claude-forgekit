#!/usr/bin/env node
// ForgeKit — token usage tracker
// Event: PostToolUse(Agent)
// Estimates token cost from character count; appends to session log; emits terminal summary.
// Zero external npm dependencies — Node.js built-ins only.

import { appendFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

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

function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.round(text.length / 4);
}

function formatK(n) {
  if (n === 0) return '~0';
  return n >= 1000 ? `~${(n / 1000).toFixed(1)}k` : `~${n}`;
}

function extractText(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  // Handle structured response: { content: [{ type: 'text', text: '...' }] }
  if (Array.isArray(value?.content)) {
    return value.content
      .filter((b) => b?.type === 'text')
      .map((b) => b.text || '')
      .join('\n');
  }
  return JSON.stringify(value);
}

function resolveProjectRoot(event) {
  // Priority: CLAUDE_PROJECT_DIR env var (authoritative, set by Claude Code) →
  // cwd from event JSON → process.cwd(). CLAUDE_PROJECT_DIR must come first —
  // event.cwd tracks wherever the session's cwd has wandered (e.g. after a
  // `cd` into a sub-package) and can point at a stale/stray `.claude` dir
  // created by an earlier misresolution, which would otherwise keep winning.
  const candidates = [
    process.env.CLAUDE_PROJECT_DIR,
    event?.cwd,
    process.cwd(),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(join(dir, '.claude'))) return dir;
  }
  return null;
}

async function main() {
  const raw = await readStdin();
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  if (event?.tool_name !== 'Agent') process.exit(0);

  const promptText = extractText(event?.tool_input?.prompt) || '';
  const descText =
    typeof event?.tool_input?.description === 'string'
      ? event.tool_input.description
      : '';
  const responseText =
    extractText(event?.tool_response) || extractText(event?.tool_result) || '';

  const inputEst = estimateTokens(promptText);
  const outputEst = estimateTokens(responseText);

  // Prefer the agent description as label; fall back to first line of prompt
  const label =
    (descText || promptText).split('\n')[0].trim().slice(0, 40) || 'agent';

  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `[token-tracker] ${label} | ${formatK(inputEst)} in / ${formatK(outputEst)} out (estimated)`,
      },
    })
  );

  // Persist to session log — best-effort; failure never blocks the tool
  const root = resolveProjectRoot(event);
  if (!root) {
    process.exit(0);
  }

  const logsDir = join(root, '.claude', 'logs');
  try {
    if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      skill: label,
      inputEst,
      outputEst,
      totalEst: inputEst + outputEst,
    });
    appendFileSync(join(logsDir, 'token-usage.jsonl'), entry + '\n', 'utf8');
  } catch {
    /* silent — summary already emitted above */
  }

  process.exit(0);
}

main().catch(() => process.exit(0));
