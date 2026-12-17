#!/usr/bin/env node
// ForgeKit — token usage tracker
// Event: PostToolUse(Agent)
// Records the token usage Claude Code reports for each finished Agent call
// (tool_response.usage). Falls back to a chars ÷ 4 estimate when no usage is
// reported. Appends to the session log and emits a terminal summary.
// Zero external npm dependencies — Node.js built-ins only.

import { appendFileSync, existsSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';

const USAGE_FIELDS = Object.freeze({
  input: 'input_tokens',
  output: 'output_tokens',
  cacheCreate: 'cache_creation_input_tokens',
  cacheRead: 'cache_read_input_tokens',
});

function readStdin() {
  return new Promise((resolveData) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      data += c;
    });
    process.stdin.on('end', () => resolveData(data));
    process.stdin.on('error', () => resolveData(''));
  });
}

/**
 * Estimates tokens as characters ÷ 4.
 * @param {unknown} text - Text to measure; anything that is not a string counts as 0.
 * @returns {number} Rounded token estimate.
 */
export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.round(text.length / 4);
}

function isUsableCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Reads the four usage counters from an Agent tool response.
 * A missing or non-numeric field counts as 0.
 * @param {unknown} toolResponse - The event's `tool_response`.
 * @returns {{input: number, output: number, cacheCreate: number, cacheRead: number, total: number} | null}
 *   Integer counts and their sum, or null when no field is usable so the
 *   caller can fall back to the estimate. Never throws.
 */
export function extractUsage(toolResponse) {
  const usage = toolResponse?.usage;
  if (!usage || typeof usage !== 'object') return null;

  const entries = Object.entries(USAGE_FIELDS).map(([key, field]) => [
    key,
    usage[field],
  ]);
  if (!entries.some(([, value]) => isUsableCount(value))) return null;

  const counts = Object.fromEntries(
    entries.map(([key, value]) => [
      key,
      isUsableCount(value) ? Math.round(value) : 0,
    ])
  );
  return {
    ...counts,
    total: counts.input + counts.output + counts.cacheCreate + counts.cacheRead,
  };
}

function formatEstimate(n) {
  if (n === 0) return '~0';
  return n >= 1000 ? `~${(n / 1000).toFixed(1)}k` : `~${n}`;
}

function formatExact(n) {
  return n.toLocaleString('en-US');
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

/**
 * Builds the log entry for one Agent event: real counts when the event
 * carries usage data, otherwise a chars ÷ 4 estimate.
 * Estimate entries also keep the legacy `*Est` fields for older readers.
 * @param {object} event - Parsed PostToolUse event.
 * @param {Date} [now] - Timestamp for the entry.
 * @returns {object} Log entry with `ts`, `skill`, `source` ("usage" | "estimate"),
 *   `input`, `output`, `cacheCreate`, `cacheRead` and `total`.
 */
export function buildEntry(event, now = new Date()) {
  const promptText = extractText(event?.tool_input?.prompt) || '';
  const descText =
    typeof event?.tool_input?.description === 'string'
      ? event.tool_input.description
      : '';
  // Prefer the agent description as label; fall back to first line of prompt
  const skill =
    (descText || promptText).split('\n')[0].trim().slice(0, 40) || 'agent';
  const ts = now.toISOString();

  const usage = extractUsage(event?.tool_response);
  if (usage) return { ts, skill, source: 'usage', ...usage };

  const responseText =
    extractText(event?.tool_response) || extractText(event?.tool_result) || '';
  const input = estimateTokens(promptText);
  const output = estimateTokens(responseText);
  const total = input + output;
  return {
    ts,
    skill,
    source: 'estimate',
    input,
    output,
    cacheCreate: 0,
    cacheRead: 0,
    total,
    inputEst: input,
    outputEst: output,
    totalEst: total,
  };
}

/**
 * Formats the one-line `additionalContext` summary for a log entry.
 * Usage entries show exact counts; estimate entries keep "~" and "(estimated)".
 * @param {object} entry - Entry returned by `buildEntry`.
 * @returns {string} Summary line.
 */
export function formatSummary(entry) {
  if (entry.source === 'usage') {
    const cache = entry.cacheCreate + entry.cacheRead;
    return (
      `[token-tracker] ${entry.skill} | ${formatExact(entry.input)} in / ` +
      `${formatExact(entry.output)} out / ${formatExact(cache)} cache ` +
      `(${formatExact(entry.total)} total)`
    );
  }
  return `[token-tracker] ${entry.skill} | ${formatEstimate(entry.input)} in / ${formatEstimate(entry.output)} out (estimated)`;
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
  return candidates.find((dir) => existsSync(join(dir, '.claude'))) ?? null;
}

function appendLog(root, entry) {
  const logsDir = join(root, '.claude', 'logs');
  try {
    if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
    appendFileSync(
      join(logsDir, 'token-usage.jsonl'),
      `${JSON.stringify(entry)}\n`,
      'utf8'
    );
  } catch (err) {
    // Best-effort: the summary is already emitted and the tool must never be blocked.
    process.stderr.write(
      `[token-tracker] could not write ${logsDir}: ${err.message}\n`
    );
  }
}

async function main() {
  const raw = await readStdin();
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    process.exit(0); // not a hook event we can read; never block
  }

  if (event?.tool_name !== 'Agent') process.exit(0);

  const entry = buildEntry(event);
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: formatSummary(entry),
      },
    })
  );

  const root = resolveProjectRoot(event);
  if (root) appendLog(root, entry);

  process.exit(0);
}

const isEntryPoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) main().catch(() => process.exit(0));
