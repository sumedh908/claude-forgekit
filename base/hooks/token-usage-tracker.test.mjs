import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildEntry,
  extractUsage,
  formatSummary,
  readUsageCounts,
  subagentTranscriptPath,
  sumTranscriptUsage,
} from './token-usage-tracker.mjs';

const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HOOKS_DIR, 'token-usage-tracker.mjs');
const FIXED_NOW = new Date('2026-01-01T00:00:00.000Z');
const AGENT_ID = 'a5268a71f54b6c87d';

// Last request of a two-request agent run, as reported in tool_response.usage.
const LAST_USAGE = Object.freeze({
  input_tokens: 2,
  output_tokens: 6488,
  cache_creation_input_tokens: 88414,
  cache_read_input_tokens: 3931,
});
const FIRST_USAGE = Object.freeze({
  input_tokens: 2,
  output_tokens: 1358,
  cache_creation_input_tokens: 3931,
  cache_read_input_tokens: 0,
});

function agentEvent({
  usage,
  prompt = 'x'.repeat(400),
  text = 'y'.repeat(80),
  transcriptPath,
} = {}) {
  const toolResponse = { status: 'completed', agentId: AGENT_ID, content: [{ type: 'text', text }] };
  return {
    hook_event_name: 'PostToolUse',
    tool_name: 'Agent',
    ...(transcriptPath && { transcript_path: transcriptPath }),
    tool_input: { description: 'review code', prompt },
    tool_response: usage === undefined ? toolResponse : { ...toolResponse, usage },
  };
}

function assistantLine(id, usage) {
  return JSON.stringify({ type: 'assistant', message: { id, usage } });
}

// Two requests; the first is streamed as two lines with the same message id.
const TWO_REQUEST_TRANSCRIPT = [
  JSON.stringify({ type: 'user', message: { content: 'go' } }),
  assistantLine('msg_1', { ...FIRST_USAGE, output_tokens: 10 }),
  assistantLine('msg_1', FIRST_USAGE),
  '{torn line with "usage"',
  assistantLine('msg_2', LAST_USAGE),
].join('\n');

const RUN_COUNTS = Object.freeze({
  input: 4,
  output: 7846,
  cacheCreate: 92345,
  cacheRead: 3931,
  total: 104126,
  requests: 2,
});

function writeSubagentTranscript(dir, content) {
  const transcriptPath = join(dir, 'session.jsonl');
  const subagents = join(dir, 'session', 'subagents');
  mkdirSync(subagents, { recursive: true });
  writeFileSync(join(subagents, `agent-${AGENT_ID}.jsonl`), content);
  return transcriptPath;
}

function runHook(stdin, projectDir, hookPath = HOOK) {
  return spawnSync(process.execPath, [hookPath], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    cwd: projectDir,
  });
}

function readLog(projectDir) {
  const file = join(projectDir, '.claude', 'logs', 'token-usage.jsonl');
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

function contextOf(result) {
  return JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
}

describe('readUsageCounts and extractUsage', () => {
  it('returns the exact counts and their sum when all four fields are numbers', () => {
    assert.deepStrictEqual(extractUsage({ usage: LAST_USAGE }), {
      input: 2,
      output: 6488,
      cacheCreate: 88414,
      cacheRead: 3931,
      total: 98835,
    });
  });

  it('treats missing and non-numeric fields as 0 when at least one field is usable', () => {
    const usage = {
      input_tokens: 'lots',
      output_tokens: 50,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: -3,
    };
    assert.deepStrictEqual(readUsageCounts(usage), {
      input: 0,
      output: 50,
      cacheCreate: 0,
      cacheRead: 0,
      total: 50,
    });
  });

  const unusable = [
    ['no response', undefined],
    ['no usage object', { content: [] }],
    ['usage is a string', { usage: 'n/a' }],
    ['empty usage object', { usage: {} }],
    ['only non-numeric fields', { usage: { input_tokens: '5', output_tokens: NaN, cache_read_input_tokens: Infinity } }],
    ['a sum that overflows to Infinity', { usage: { input_tokens: Number.MAX_VALUE, output_tokens: Number.MAX_VALUE } }],
  ];
  for (const [name, response] of unusable) {
    it(`returns null for ${name}`, () => {
      assert.equal(extractUsage(response), null);
    });
  }
});

describe('sumTranscriptUsage', () => {
  it('sums every request once, using the last line for each message id', () => {
    assert.deepStrictEqual(sumTranscriptUsage(TWO_REQUEST_TRANSCRIPT), RUN_COUNTS);
  });

  it('returns null when no assistant line has usable usage', () => {
    const jsonl = [
      JSON.stringify({ type: 'user', message: { id: 'u', usage: LAST_USAGE } }),
      assistantLine('msg_1', { input_tokens: 'x' }),
    ].join('\n');
    assert.equal(sumTranscriptUsage(jsonl), null);
  });
});

describe('subagentTranscriptPath', () => {
  it('maps the session transcript and agent id to the subagent transcript', () => {
    assert.equal(
      subagentTranscriptPath(join('p', 'session.jsonl'), AGENT_ID),
      join('p', 'session', 'subagents', `agent-${AGENT_ID}.jsonl`)
    );
  });

  const rejected = [
    ['an agent id with path separators', 'session.jsonl', '../../secret'],
    ['a missing agent id', 'session.jsonl', undefined],
    ['a transcript path that is not .jsonl', 'session.txt', AGENT_ID],
  ];
  for (const [name, transcriptPath, agentId] of rejected) {
    it(`returns null for ${name}`, () => {
      assert.equal(subagentTranscriptPath(transcriptPath, agentId), null);
    });
  }
});

describe('buildEntry', () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'token-tracker-unit-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('records the whole run from the subagent transcript with scope "run"', () => {
    const transcriptPath = writeSubagentTranscript(dir, TWO_REQUEST_TRANSCRIPT);
    const entry = buildEntry(agentEvent({ usage: LAST_USAGE, transcriptPath }), FIXED_NOW);
    assert.deepStrictEqual(entry, {
      ts: '2026-01-01T00:00:00.000Z',
      skill: 'review code',
      source: 'usage',
      scope: 'run',
      ...RUN_COUNTS,
    });
  });

  it('records tool_response.usage with scope "last-request" when there is no transcript', () => {
    const entry = buildEntry(agentEvent({ usage: LAST_USAGE }), FIXED_NOW);
    assert.deepStrictEqual(entry, {
      ts: '2026-01-01T00:00:00.000Z',
      skill: 'review code',
      source: 'usage',
      scope: 'last-request',
      input: 2,
      output: 6488,
      cacheCreate: 88414,
      cacheRead: 3931,
      total: 98835,
    });
  });

  it('prefers tool_response.usage when the transcript total is below the last request', () => {
    const transcriptPath = writeSubagentTranscript(dir, assistantLine('msg_1', FIRST_USAGE));
    const entry = buildEntry(agentEvent({ usage: LAST_USAGE, transcriptPath }), FIXED_NOW);
    assert.equal(entry.scope, 'last-request');
    assert.equal(entry.total, 98835);
  });

  it('falls back to chars / 4 with source "estimate" and legacy fields when usage is absent', () => {
    const entry = buildEntry(agentEvent(), FIXED_NOW);
    assert.deepStrictEqual(entry, {
      ts: '2026-01-01T00:00:00.000Z',
      skill: 'review code',
      source: 'estimate',
      input: 100,
      output: 20,
      cacheCreate: 0,
      cacheRead: 0,
      total: 120,
      inputEst: 100,
      outputEst: 20,
      totalEst: 120,
    });
  });

  it('estimates only the prompt for a background launch and marks it', () => {
    const event = {
      tool_name: 'Agent',
      tool_input: { description: 'bg task', prompt: 'p'.repeat(40) },
      tool_response: { status: 'async_launched', agentId: AGENT_ID, prompt: 'p'.repeat(40) },
    };
    const entry = buildEntry(event, FIXED_NOW);
    assert.equal(entry.source, 'estimate');
    assert.equal(entry.background, true);
    assert.equal(entry.input, 10);
    assert.equal(entry.output, 0);
  });
});

describe('formatSummary', () => {
  const cases = [
    [
      'exact run counts with the request count',
      { skill: 'review code', source: 'usage', scope: 'run', ...RUN_COUNTS },
      '[token-tracker] review code | 4 in / 7,846 out / 96,276 cache (104,126 total, 2 requests)',
    ],
    [
      'exact counts marked as last request only',
      { skill: 'review code', source: 'usage', scope: 'last-request', input: 2, output: 6488, cacheCreate: 88414, cacheRead: 3931, total: 98835 },
      '[token-tracker] review code | 2 in / 6,488 out / 92,345 cache (98,835 total, last request only)',
    ],
    [
      '"~" and "(estimated)" for estimates',
      { skill: 'review code', source: 'estimate', input: 1500, output: 20 },
      '[token-tracker] review code | ~1.5k in / ~20 out (estimated)',
    ],
    [
      'a background notice for background launches',
      { skill: 'bg task', source: 'estimate', background: true, input: 10, output: 0 },
      '[token-tracker] bg task | ~10 in (estimated) | background agent: output and real usage not available',
    ],
  ];
  for (const [name, entry, expected] of cases) {
    it(`shows ${name}`, () => {
      assert.equal(formatSummary(entry), expected);
    });
  }

  it('shows no "~" or "(estimated)" for usage entries', () => {
    const summary = formatSummary({ skill: 's', source: 'usage', scope: 'run', ...RUN_COUNTS });
    assert.doesNotMatch(summary, /~|\(estimated\)/);
  });
});

describe('token-usage-tracker hook process', () => {
  let projectDir;

  beforeEach(() => {
    projectDir = mkdtempSync(join(tmpdir(), 'token-tracker-'));
    mkdirSync(join(projectDir, '.claude'));
  });

  afterEach(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });

  it('appends a usage line with the exact tool_response integers, their sum and source "usage"', () => {
    const result = runHook(JSON.stringify(agentEvent({ usage: LAST_USAGE })), projectDir);

    assert.equal(result.status, 0);
    const [{ ts, ...line }] = readLog(projectDir);
    assert.match(ts, /^\d{4}-\d\d-\d\dT/);
    assert.deepStrictEqual(line, {
      skill: 'review code',
      source: 'usage',
      scope: 'last-request',
      input: 2,
      output: 6488,
      cacheCreate: 88414,
      cacheRead: 3931,
      total: 98835,
    });
    assert.equal(
      contextOf(result),
      '[token-tracker] review code | 2 in / 6,488 out / 92,345 cache (98,835 total, last request only)'
    );
  });

  it('appends the summed run when the subagent transcript exists', () => {
    const transcriptPath = writeSubagentTranscript(projectDir, TWO_REQUEST_TRANSCRIPT);
    const result = runHook(JSON.stringify(agentEvent({ usage: LAST_USAGE, transcriptPath })), projectDir);

    assert.equal(result.status, 0);
    const [line] = readLog(projectDir);
    assert.equal(line.scope, 'run');
    assert.equal(line.total, 104126);
    assert.match(contextOf(result), /104,126 total, 2 requests\)$/);
  });

  it('appends an estimate line with source "estimate" when usage is missing', () => {
    const result = runHook(JSON.stringify(agentEvent()), projectDir);

    assert.equal(result.status, 0);
    const [line] = readLog(projectDir);
    assert.equal(line.source, 'estimate');
    assert.equal(line.totalEst, 120);
    assert.match(contextOf(result), /~100 in \/ ~20 out \(estimated\)$/);
  });

  it('falls back to the estimate when every usage field is unusable', () => {
    const usage = { input_tokens: 'a', output_tokens: {}, cache_creation_input_tokens: [] };
    const result = runHook(JSON.stringify(agentEvent({ usage })), projectDir);

    assert.equal(result.status, 0);
    assert.equal(readLog(projectDir)[0].source, 'estimate');
  });

  it('exits 0 and writes nothing for bad JSON on stdin', () => {
    const result = runHook('{not json', projectDir);

    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(existsSync(join(projectDir, '.claude', 'logs')), false);
  });

  it('exits 0 and writes nothing for a non-Agent tool', () => {
    const event = { ...agentEvent({ usage: LAST_USAGE }), tool_name: 'Bash' };
    const result = runHook(JSON.stringify(event), projectDir);

    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(existsSync(join(projectDir, '.claude', 'logs')), false);
  });

  it('exits 0 and still emits the summary when the log directory cannot be written', () => {
    // A file where the logs directory should be makes mkdir and append fail.
    writeFileSync(join(projectDir, '.claude', 'logs'), 'not a directory');
    const result = runHook(JSON.stringify(agentEvent({ usage: LAST_USAGE })), projectDir);

    assert.equal(result.status, 0);
    assert.match(contextOf(result), /98,835 total/);
  });

  it('runs when started through a linked hooks directory', () => {
    const link = join(projectDir, 'linked-hooks');
    symlinkSync(HOOKS_DIR, link, 'junction');
    const result = runHook(
      JSON.stringify(agentEvent({ usage: LAST_USAGE })),
      projectDir,
      join(link, 'token-usage-tracker.mjs')
    );

    assert.equal(result.status, 0);
    assert.match(contextOf(result), /98,835 total/);
    assert.equal(readLog(projectDir).length, 1);
  });
});
