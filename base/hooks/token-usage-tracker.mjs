#!/usr/bin/env node
// ForgeKit — token usage tracker
// Event: PostToolUse(Agent)
// Records the real token usage of each finished Agent call. Sources, in order:
//   1. the subagent's own transcript, summed over every API request (scope "run")
//   2. tool_response.usage, which covers only the agent's last API request
//      (scope "last-request")
//   3. a chars ÷ 4 estimate (source "estimate")
// Background agents (status "async_launched") have not finished when this hook
// fires, so only their prompt is estimated; their output and usage are unknown.
// Appends to the session log and emits a terminal summary.
// Zero external npm dependencies — Node.js built-ins only.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
} from 'fs';
import { dirname, basename, join } from 'path';
import { fileURLToPath } from 'url';

const USAGE_FIELDS = Object.freeze({
  input: 'input_tokens',
  output: 'output_tokens',
  cacheCreate: 'cache_creation_input_tokens',
  cacheRead: 'cache_read_input_tokens',
});

const AGENT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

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

function withTotal(counts) {
  const total =
    counts.input + counts.output + counts.cacheCreate + counts.cacheRead;
  return Number.isFinite(total) ? { ...counts, total } : null;
}

/**
 * Reads the four counters from one Anthropic API `usage` object.
 * A missing or non-numeric field counts as 0.
 * @param {unknown} usage - A `usage` object.
 * @returns {{input: number, output: number, cacheCreate: number, cacheRead: number, total: number} | null}
 *   Integer counts and their sum, or null when no field is usable or the sum
 *   is not finite. Never throws.
 */
export function readUsageCounts(usage) {
  if (!usage || typeof usage !== 'object') return null;

  const entries = Object.entries(USAGE_FIELDS).map(([key, field]) => [
    key,
    usage[field],
  ]);
  if (!entries.some(([, value]) => isUsableCount(value))) return null;

  return withTotal(
    Object.fromEntries(
      entries.map(([key, value]) => [
        key,
        isUsableCount(value) ? Math.round(value) : 0,
      ])
    )
  );
}

/**
 * Reads the usage from an Agent tool response. Claude Code fills this with
 * the usage of the agent's last API request only, not the whole run.
 * @param {unknown} toolResponse - The event's `tool_response`.
 * @returns {ReturnType<typeof readUsageCounts>} Counts, or null when unusable.
 */
export function extractUsage(toolResponse) {
  return readUsageCounts(toolResponse?.usage);
}

/**
 * Sums usage over every API request in a subagent transcript (JSONL).
 * Streaming writes one line per content block with the same `message.id`, so
 * each request counts once, using its last line.
 * @param {string} jsonl - Transcript text.
 * @returns {{input: number, output: number, cacheCreate: number, cacheRead: number, total: number, requests: number} | null}
 *   Summed counts and the number of requests, or null when no request has usable usage.
 */
export function sumTranscriptUsage(jsonl) {
  if (typeof jsonl !== 'string') return null;
  const byMessage = new Map();
  for (const line of jsonl.split('\n')) {
    if (!line.includes('"usage"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue; // a torn or foreign line; the remaining lines still count
    }
    const id = record?.message?.id;
    const counts = readUsageCounts(record?.message?.usage);
    if (record?.type === 'assistant' && typeof id === 'string' && counts) {
      byMessage.set(id, counts);
    }
  }
  if (byMessage.size === 0) return null;

  const zero = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
  const sums = [...byMessage.values()].reduce(
    (acc, c) => ({
      input: acc.input + c.input,
      output: acc.output + c.output,
      cacheCreate: acc.cacheCreate + c.cacheCreate,
      cacheRead: acc.cacheRead + c.cacheRead,
    }),
    zero
  );
  const counts = withTotal(sums);
  return counts ? { ...counts, requests: byMessage.size } : null;
}

/**
 * Works out where Claude Code keeps a subagent's transcript:
 * `<session transcript without .jsonl>/subagents/agent-<agentId>.jsonl`.
 * @param {unknown} transcriptPath - The event's `transcript_path`.
 * @param {unknown} agentId - `tool_response.agentId`.
 * @returns {string | null} The path, or null when either value is unusable.
 *   The agent ID must be a plain token, so it cannot point outside `subagents/`.
 */
export function subagentTranscriptPath(transcriptPath, agentId) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.endsWith('.jsonl'))
    return null;
  if (typeof agentId !== 'string' || !AGENT_ID_PATTERN.test(agentId))
    return null;
  const sessionDir = join(
    dirname(transcriptPath),
    basename(transcriptPath, '.jsonl')
  );
  return join(sessionDir, 'subagents', `agent-${agentId}.jsonl`);
}

function readRunUsage(event) {
  const file = subagentTranscriptPath(
    event?.transcript_path,
    event?.tool_response?.agentId
  );
  if (!file) return null;
  try {
    return sumTranscriptUsage(readFileSync(file, 'utf8'));
  } catch {
    return null; // transcript missing or unreadable; fall back to tool_response.usage
  }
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

function chooseUsage(event) {
  const last = extractUsage(event?.tool_response);
  const run = readRunUsage(event);
  // The run total must at least cover the last request; if not, the
  // transcript is incomplete and the reported last request is more reliable.
  if (run && (!last || run.total >= last.total)) {
    return { scope: 'run', ...run };
  }
  return last ? { scope: 'last-request', ...last } : null;
}

/**
 * Builds the log entry for one Agent event: real counts when the event
 * carries usage data, otherwise a chars ÷ 4 estimate.
 * Estimate entries also keep the legacy `*Est` fields for older readers.
 * @param {object} event - Parsed PostToolUse event.
 * @param {Date} [now] - Timestamp for the entry.
 * @returns {object} Log entry with `ts`, `skill`, `source` ("usage" | "estimate"),
 *   `input`, `output`, `cacheCreate`, `cacheRead` and `total`. Usage entries
 *   add `scope` ("run" | "last-request") and, for "run", `requests`.
 *   Background launches add `background: true`.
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

  const usage = chooseUsage(event);
  if (usage) return { ts, skill, source: 'usage', ...usage };

  const isBackground = event?.tool_response?.status === 'async_launched';
  // A background launch result only acknowledges the launch; it is not output.
  const responseText = isBackground
    ? ''
    : extractText(event?.tool_response) || extractText(event?.tool_result) || '';
  const input = estimateTokens(promptText);
  const output = estimateTokens(responseText);
  const total = input + output;
  return {
    ts,
    skill,
    source: 'estimate',
    ...(isBackground && { background: true }),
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
  const head = `[token-tracker] ${entry.skill} |`;
  if (entry.source === 'usage') {
    const cache = entry.cacheCreate + entry.cacheRead;
    const scope =
      entry.scope === 'last-request'
        ? 'last request only'
        : `${entry.requests} request${entry.requests === 1 ? '' : 's'}`;
    return (
      `${head} ${formatExact(entry.input)} in / ${formatExact(entry.output)} out / ` +
      `${formatExact(cache)} cache (${formatExact(entry.total)} total, ${scope})`
    );
  }
  if (entry.background) {
    return `${head} ${formatEstimate(entry.input)} in (estimated) | background agent: output and real usage not available`;
  }
  return `${head} ${formatEstimate(entry.input)} in / ${formatEstimate(entry.output)} out (estimated)`;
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

function isEntryPoint() {
  // Compare real paths: the hook may be run through a symlink or junction,
  // while import.meta.url always holds the resolved path.
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(process.argv[1]) ===
        realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isEntryPoint()) main().catch(() => process.exit(0));
