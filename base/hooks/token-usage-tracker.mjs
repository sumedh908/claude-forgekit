#!/usr/bin/env node
// ForgeKit — token usage tracker
// Event: PostToolUse(Agent)
// Records the real token usage of each finished Agent call. Sources, in order:
//   1. the subagent's own transcript, summed over every API request (scope "run")
//   2. tool_response.usage, which covers only the agent's last API request
//      (scope "last-request")
//   3. a chars ÷ 4 estimate (source "estimate")
// Background agents (status "async_launched") have not finished when this hook
// fires. Their launch is logged as a prompt-only estimate and left pending.
// Every later Agent event checks pending agents and, once Claude Code marks one
// finished, appends a "run" line with the same agentId that replaces the estimate.
// Markers live in .claude/logs/token-usage-pending/; the hook only reads or
// deletes markers it wrote, and never works through a linked directory.
// Appends to the session log and emits a terminal summary.
// Zero external npm dependencies — Node.js built-ins only.

import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'fs';
import { dirname, basename, join, relative } from 'path';
import { fileURLToPath } from 'url';

const USAGE_FIELDS = Object.freeze({
  input: 'input_tokens',
  output: 'output_tokens',
  cacheCreate: 'cache_creation_input_tokens',
  cacheRead: 'cache_read_input_tokens',
});

const AGENT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
// Larger transcripts are skipped in favour of tool_response.usage, to bound hook time.
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
// Pending background agents that never finish are dropped after this long.
const PENDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_DIR = 'token-usage-pending';
const MARKER_NAME_PATTERN = /^[A-Za-z0-9_-]+\.json$/;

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

function isAgentId(value) {
  return typeof value === 'string' && AGENT_ID_PATTERN.test(value);
}

function withTotal(counts) {
  const total =
    counts.input + counts.output + counts.cacheCreate + counts.cacheRead;
  return Number.isFinite(total) ? { ...counts, total } : null;
}

function sameCounts(a, b) {
  return Object.keys(USAGE_FIELDS).every((key) => a[key] === b[key]);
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
 * Lists the usage of each API request in a subagent transcript (JSONL).
 * Streaming writes one line per content block with the same `message.id`, so
 * each request appears once, using its last line.
 * @param {string} jsonl - Transcript text.
 * @returns {Array<ReturnType<typeof readUsageCounts>>} Counts per request, in order; empty when none is usable.
 */
export function readTranscriptRequests(jsonl) {
  if (typeof jsonl !== 'string') return [];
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
  return [...byMessage.values()];
}

/**
 * Sums per-request counts.
 * @param {Array<{input: number, output: number, cacheCreate: number, cacheRead: number}>} requests - Counts per request.
 * @returns {{input: number, output: number, cacheCreate: number, cacheRead: number, total: number, requests: number} | null}
 *   Summed counts and the number of requests, or null when the list is empty or the sum is not finite.
 */
export function sumRequests(requests) {
  if (requests.length === 0) return null;
  const zero = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
  const sums = requests.reduce(
    (acc, c) => ({
      input: acc.input + c.input,
      output: acc.output + c.output,
      cacheCreate: acc.cacheCreate + c.cacheCreate,
      cacheRead: acc.cacheRead + c.cacheRead,
    }),
    zero
  );
  const counts = withTotal(sums);
  return counts ? { ...counts, requests: requests.length } : null;
}

/**
 * Sums usage over every API request in a subagent transcript (JSONL).
 * @param {string} jsonl - Transcript text.
 * @returns {ReturnType<typeof sumRequests>} Summed counts, or null when no request has usable usage.
 */
export function sumTranscriptUsage(jsonl) {
  return sumRequests(readTranscriptRequests(jsonl));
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
  if (!isAgentId(agentId)) return null;
  const sessionDir = join(
    dirname(transcriptPath),
    basename(transcriptPath, '.jsonl')
  );
  return join(sessionDir, 'subagents', `agent-${agentId}.jsonl`);
}

function readTranscriptFile(file) {
  try {
    if (statSync(file).size > MAX_TRANSCRIPT_BYTES) return [];
    return readTranscriptRequests(readFileSync(file, 'utf8'));
  } catch {
    return []; // transcript missing or unreadable; the caller falls back
  }
}

/**
 * Picks the real counts for a finished (foreground) Agent call.
 * When the transcript lacks the last request reported in `tool_response.usage`
 * (not yet flushed), that request is added so the run is not under-counted.
 * @param {object[]} requests - Per-request counts from the subagent transcript.
 * @param {object | null} last - Counts from `tool_response.usage`.
 * @returns {object | null} Counts with `scope` "run" or "last-request", or null.
 */
export function combineUsage(requests, last) {
  const isLastMissing = last && !requests.some((r) => sameCounts(r, last));
  const withLast =
    isLastMissing && requests.length > 0 ? [...requests, last] : requests;
  const run = sumRequests(withLast);
  if (run) return { scope: 'run', ...run };
  return last ? { scope: 'last-request', ...last } : null;
}

function chooseUsage(event) {
  // A background launch has not run yet; any transcript is only partial.
  if (event?.tool_response?.status === 'async_launched') return null;
  const file = subagentTranscriptPath(
    event?.transcript_path,
    event?.tool_response?.agentId
  );
  const requests = file ? readTranscriptFile(file) : [];
  return combineUsage(requests, extractUsage(event?.tool_response));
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
 *   `input`, `output`, `cacheCreate`, `cacheRead` and `total`, plus `agentId`
 *   when the event has a valid one. Usage entries add `scope` ("run" |
 *   "last-request") and, for "run", `requests`. Background launches add
 *   `background: true`.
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
  const agentId = event?.tool_response?.agentId;
  const head = {
    ts: now.toISOString(),
    skill,
    ...(isAgentId(agentId) && { agentId }),
  };

  const usage = chooseUsage(event);
  if (usage) return { ...head, source: 'usage', ...usage };

  const isBackground = event?.tool_response?.status === 'async_launched';
  // A background launch result only acknowledges the launch; it is not output.
  const responseText = isBackground
    ? ''
    : extractText(event?.tool_response) || extractText(event?.tool_result) || '';
  const input = estimateTokens(promptText);
  const output = estimateTokens(responseText);
  const total = input + output;
  return {
    ...head,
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
 * @param {{canTrack?: boolean}} [options] - For background launches, whether real
 *   usage can be recorded later (see `canTrackBackground`).
 * @returns {string} Summary line.
 */
export function formatSummary(entry, { canTrack = true } = {}) {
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
    const note = canTrack
      ? 'real usage is logged by a later Agent call after it finishes'
      : 'real usage not available';
    return `${head} ${formatEstimate(entry.input)} in (estimated) | background agent: ${note}`;
  }
  return `${head} ${formatEstimate(entry.input)} in / ${formatEstimate(entry.output)} out (estimated)`;
}

function pendingDirOf(root) {
  return join(root, '.claude', 'logs', PENDING_DIR);
}

/**
 * True when `dir` is a real directory that sits under `root` at its own path,
 * with no symbolic link or junction anywhere between them. This stops a
 * planted link from pointing the hook's file deletion at another directory.
 * @param {string} root - Project root.
 * @param {string} dir - Directory under the root.
 * @returns {boolean} Never throws.
 */
export function isOwnDirectory(root, dir) {
  try {
    return (
      lstatSync(dir).isDirectory() &&
      realpathSync(dir) === join(realpathSync(root), relative(root, dir))
    );
  } catch {
    return false;
  }
}

function isRegularFile(file) {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Tells whether a background launch can be tracked: its subagent transcript
 * path can be worked out from the event.
 * @param {object} event - The launch event.
 * @param {object} entry - The launch's log entry.
 * @returns {boolean}
 */
export function canTrackBackground(event, entry) {
  return Boolean(
    entry.background && subagentTranscriptPath(event?.transcript_path, entry.agentId)
  );
}

/**
 * Remembers a background launch so a later Agent event can record its real usage.
 * One file per agent, named after its agentId, so parallel launches never
 * overwrite each other. Stores the session transcript path, not a file path,
 * so the subagent transcript is always rebuilt by `subagentTranscriptPath`.
 * @param {string} root - Project root.
 * @param {object} event - The launch event.
 * @param {object} entry - The launch's log entry.
 * @returns {boolean} True when a marker was written. Throws on write errors.
 */
export function addPending(root, event, entry) {
  if (!canTrackBackground(event, entry)) return false;
  const dir = pendingDirOf(root);
  mkdirSync(dir, { recursive: true });
  if (!isOwnDirectory(root, dir)) {
    throw new Error(`${dir} is not a plain directory under the project`);
  }
  writeFileSync(
    join(dir, `${entry.agentId}.json`),
    JSON.stringify({
      agentId: entry.agentId,
      skill: entry.skill,
      transcriptPath: event.transcript_path,
      launchedAt: entry.ts,
    }),
    'utf8'
  );
  return true;
}

function readFinishedFlag(transcript) {
  try {
    const meta = JSON.parse(
      readFileSync(transcript.replace(/\.jsonl$/, '.meta.json'), 'utf8')
    );
    return meta?.finished === true;
  } catch {
    return false;
  }
}

/**
 * Reads one marker. Returns null for anything the hook did not write: not a
 * regular file, not JSON, or an agentId that differs from the file name.
 * Such files are left alone, never deleted.
 */
function readMarker(file, name) {
  if (!isRegularFile(file)) return null;
  let marker;
  try {
    marker = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const { agentId, skill, transcriptPath } = marker ?? {};
  const transcript = subagentTranscriptPath(transcriptPath, agentId);
  if (!transcript || `${agentId}.json` !== name) return null;
  return { agentId, skill: typeof skill === 'string' ? skill : 'agent', transcript };
}

function resolveMarker(file, marker, now) {
  const { agentId, skill, transcript } = marker;
  if (!readFinishedFlag(transcript)) {
    const age = now.getTime() - lstatSync(file).mtimeMs;
    if (age < PENDING_MAX_AGE_MS) return { isDone: false, entry: null };
    process.stderr.write(
      `[token-tracker] background agent ${agentId} did not finish within 7 days; it stays an estimate\n`
    );
    return { isDone: true, entry: null };
  }
  const run = sumRequests(readTranscriptFile(transcript));
  if (!run) {
    process.stderr.write(
      `[token-tracker] background agent ${agentId} finished but its transcript has no readable usage; it stays an estimate\n`
    );
    return { isDone: true, entry: null };
  }
  const entry = {
    ts: now.toISOString(),
    skill,
    agentId,
    source: 'usage',
    scope: 'run',
    background: true,
    ...run,
  };
  return { isDone: true, entry };
}

/**
 * Records real usage for background agents that have finished since their launch.
 * Claude Code writes `"finished": true` to the subagent's `.meta.json` when it stops.
 * Each finished agent gets a "run" line with its agentId, which replaces the launch
 * estimate in `/token-usage`; its marker is then removed.
 * Only markers the hook wrote are read or removed, and only when the pending
 * directory is a plain directory under the project (no links).
 * @param {string} root - Project root.
 * @param {Date} [now] - Current time, for the entry timestamp and marker expiry.
 * @returns {object[]} The entries appended. Never throws.
 */
export function reconcilePending(root, now = new Date()) {
  const dir = pendingDirOf(root);
  if (!isOwnDirectory(root, dir)) return [];
  let names;
  try {
    names = readdirSync(dir).filter((name) => MARKER_NAME_PATTERN.test(name));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const file = join(dir, name);
    const marker = readMarker(file, name);
    if (!marker) return [];
    try {
      const { isDone, entry } = resolveMarker(file, marker, now);
      if (entry) appendLogLine(root, entry);
      if (isDone) unlinkSync(file);
      return entry ? [entry] : [];
    } catch (err) {
      process.stderr.write(
        `[token-tracker] could not resolve ${file}: ${err.message}\n`
      );
      return [];
    }
  });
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

/**
 * Appends one JSON line to `.claude/logs/token-usage.jsonl`.
 * Refuses a logs directory or log file that is a symbolic link, so a planted
 * link cannot redirect the append to another file.
 * @param {string} root - Project root.
 * @param {object} entry - Log entry.
 * @returns {void} Throws on write errors or links.
 */
function appendLogLine(root, entry) {
  const logsDir = join(root, '.claude', 'logs');
  if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
  const logFile = join(logsDir, 'token-usage.jsonl');
  const isLinked =
    lstatSync(logsDir).isSymbolicLink() ||
    (existsSync(logFile) && !isRegularFile(logFile));
  if (isLinked) throw new Error(`${logFile} is behind a link; not writing`);
  appendFileSync(logFile, `${JSON.stringify(entry)}\n`, 'utf8');
}

function recordEntry(root, event, entry) {
  try {
    appendLogLine(root, entry);
    if (entry.background) addPending(root, event, entry);
  } catch (err) {
    // Best-effort: the summary is already emitted and the tool must never be blocked.
    process.stderr.write(`[token-tracker] could not write the log: ${err.message}\n`);
    return;
  }
  reconcilePending(root);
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
        additionalContext: formatSummary(entry, {
          canTrack: canTrackBackground(event, entry),
        }),
      },
    })
  );

  const root = resolveProjectRoot(event);
  if (root) recordEntry(root, event, entry);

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
