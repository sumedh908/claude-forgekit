import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addPending,
  buildEntry,
  combineUsage,
  extractUsage,
  formatSummary,
  readUsageCounts,
  reconcilePending,
  isOwnDirectory,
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
const LAST_COUNTS = Object.freeze({
  input: 2,
  output: 6488,
  cacheCreate: 88414,
  cacheRead: 3931,
  total: 98835,
});
const FIRST_COUNTS = Object.freeze({
  input: 2,
  output: 1358,
  cacheCreate: 3931,
  cacheRead: 0,
  total: 5291,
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

function launchEvent({ transcriptPath, agentId = AGENT_ID } = {}) {
  return {
    hook_event_name: 'PostToolUse',
    tool_name: 'Agent',
    ...(transcriptPath && { transcript_path: transcriptPath }),
    tool_input: { description: 'bg task', prompt: 'p'.repeat(40) },
    tool_response: { isAsync: true, status: 'async_launched', agentId, prompt: 'p'.repeat(40) },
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

function writeSubagentTranscript(dir, content, { agentId = AGENT_ID, meta } = {}) {
  const transcriptPath = join(dir, 'session.jsonl');
  const subagents = join(dir, 'session', 'subagents');
  mkdirSync(subagents, { recursive: true });
  writeFileSync(join(subagents, `agent-${agentId}.jsonl`), content);
  if (meta) writeFileSync(join(subagents, `agent-${agentId}.meta.json`), JSON.stringify(meta));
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

function readLogFile(logsDir) {
  return readFileSync(join(logsDir, 'token-usage.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

function readLog(projectDir) {
  return readLogFile(join(projectDir, '.claude', 'logs'));
}

function contextOf(result) {
  return JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
}

describe('readUsageCounts and extractUsage', () => {
  it('returns the exact counts and their sum when all four fields are numbers', () => {
    assert.deepStrictEqual(extractUsage({ usage: LAST_USAGE }), LAST_COUNTS);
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

describe('combineUsage', () => {
  it('sums the transcript when it already holds the last request', () => {
    assert.deepStrictEqual(combineUsage([FIRST_COUNTS, LAST_COUNTS], LAST_COUNTS), {
      scope: 'run',
      ...RUN_COUNTS,
    });
  });

  it('adds the last request when the transcript lacks it, even if the rest outweighs it', () => {
    const big = { input: 0, output: 0, cacheCreate: 200000, cacheRead: 0, total: 200000 };
    assert.deepStrictEqual(combineUsage([big], LAST_COUNTS), {
      scope: 'run',
      input: 2,
      output: 6488,
      cacheCreate: 288414,
      cacheRead: 3931,
      total: 298835,
      requests: 2,
    });
  });

  it('uses the last request with scope "last-request" when the transcript has nothing', () => {
    assert.deepStrictEqual(combineUsage([], LAST_COUNTS), { scope: 'last-request', ...LAST_COUNTS });
  });

  it('returns null when there is neither a transcript nor a last request', () => {
    assert.equal(combineUsage([], null), null);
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
      agentId: AGENT_ID,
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
      agentId: AGENT_ID,
      source: 'usage',
      scope: 'last-request',
      ...LAST_COUNTS,
    });
  });

  it('adds the unflushed last request to a transcript that lacks it', () => {
    const transcriptPath = writeSubagentTranscript(dir, assistantLine('msg_1', FIRST_USAGE));
    const entry = buildEntry(agentEvent({ usage: LAST_USAGE, transcriptPath }), FIXED_NOW);
    assert.equal(entry.scope, 'run');
    assert.equal(entry.requests, 2);
    assert.equal(entry.total, 104126);
  });

  it('falls back to chars / 4 with source "estimate" and legacy fields when usage is absent', () => {
    const entry = buildEntry(agentEvent(), FIXED_NOW);
    assert.deepStrictEqual(entry, {
      ts: '2026-01-01T00:00:00.000Z',
      skill: 'review code',
      agentId: AGENT_ID,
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

  it('estimates only the prompt for a background launch, even when its transcript already has usage', () => {
    const transcriptPath = writeSubagentTranscript(dir, TWO_REQUEST_TRANSCRIPT);
    const entry = buildEntry(launchEvent({ transcriptPath }), FIXED_NOW);
    assert.equal(entry.source, 'estimate');
    assert.equal(entry.background, true);
    assert.equal(entry.agentId, AGENT_ID);
    assert.equal(entry.input, 10);
    assert.equal(entry.output, 0);
  });

  it('leaves out an agentId that is not a plain token', () => {
    const event = { ...agentEvent(), tool_response: { agentId: '../x', content: [] } };
    assert.equal('agentId' in buildEntry(event, FIXED_NOW), false);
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
      { skill: 'review code', source: 'usage', scope: 'last-request', ...LAST_COUNTS },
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
      '[token-tracker] bg task | ~10 in (estimated) | background agent: real usage is logged by a later Agent call after it finishes',
    ],
  ];
  for (const [name, entry, expected] of cases) {
    it(`shows ${name}`, () => {
      assert.equal(formatSummary(entry), expected);
    });
  }

  it('says real usage is not available for a background launch that cannot be tracked', () => {
    const entry = { skill: 'bg task', source: 'estimate', background: true, input: 10, output: 0 };
    assert.equal(
      formatSummary(entry, { canTrack: false }),
      '[token-tracker] bg task | ~10 in (estimated) | background agent: real usage not available'
    );
  });

  it('shows no "~" or "(estimated)" for usage entries', () => {
    const summary = formatSummary({ skill: 's', source: 'usage', scope: 'run', ...RUN_COUNTS });
    assert.doesNotMatch(summary, /~|\(estimated\)/);
  });
});

describe('isOwnDirectory', () => {
  let root;
  let link;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'token-tracker-dir-'));
    link = null;
  });

  afterEach(() => {
    if (link) unlinkSync(link);
    rmSync(root, { recursive: true, force: true });
  });

  it('accepts a plain directory under the root', () => {
    mkdirSync(join(root, 'a', 'b'), { recursive: true });
    assert.equal(isOwnDirectory(root, join(root, 'a', 'b')), true);
  });

  it('rejects a directory reached through a link', () => {
    mkdirSync(join(root, 'target', 'b'), { recursive: true });
    link = join(root, 'a');
    symlinkSync(join(root, 'target'), link, 'junction');
    assert.equal(isOwnDirectory(root, join(root, 'a', 'b')), false);
  });

  it('rejects a path that does not exist', () => {
    assert.equal(isOwnDirectory(root, join(root, 'missing')), false);
  });
});

describe('background agents: addPending and reconcilePending', () => {
  let root;
  let logsDir;
  let pendingDir;
  let links;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'token-tracker-bg-'));
    logsDir = join(root, '.claude', 'logs');
    pendingDir = join(logsDir, 'token-usage-pending');
    mkdirSync(logsDir, { recursive: true });
    links = [];
  });

  afterEach(() => {
    // Remove links first, so cleanup can never reach their targets.
    links.forEach((link) => unlinkSync(link));
    rmSync(root, { recursive: true, force: true });
  });

  function launch(meta) {
    const transcriptPath = writeSubagentTranscript(root, TWO_REQUEST_TRANSCRIPT, { meta });
    const event = launchEvent({ transcriptPath });
    return addPending(root, event, buildEntry(event, FIXED_NOW));
  }

  function makeVictim() {
    const victim = join(root, 'victim');
    mkdirSync(victim);
    writeFileSync(join(victim, 'package.json'), '{"name":"x"}');
    writeFileSync(join(victim, `${AGENT_ID}.json`), JSON.stringify({ agentId: AGENT_ID, transcriptPath: join(root, 'session.jsonl') }));
    return victim;
  }

  it('keeps an agent pending while Claude Code has not marked it finished', () => {
    assert.equal(launch({ finished: false }), true);

    assert.deepStrictEqual(reconcilePending(root, FIXED_NOW), []);
    assert.deepStrictEqual(readdirSync(pendingDir), [`${AGENT_ID}.json`]);
  });

  it('appends a "run" line with the agentId once the agent is finished, then drops it', () => {
    launch({ finished: true });
    const later = new Date('2026-01-01T00:05:00.000Z');

    const appended = reconcilePending(root, later);

    const expected = {
      ts: '2026-01-01T00:05:00.000Z',
      skill: 'bg task',
      agentId: AGENT_ID,
      source: 'usage',
      scope: 'run',
      background: true,
      ...RUN_COUNTS,
    };
    assert.deepStrictEqual(appended, [expected]);
    assert.deepStrictEqual(readLogFile(logsDir), [expected]);
    assert.deepStrictEqual(readdirSync(pendingDir), []);
  });

  it('drops an agent whose marker is more than seven days old', () => {
    launch({ finished: false });
    const eightDaysOn = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);

    reconcilePending(root, eightDaysOn);

    assert.deepStrictEqual(readdirSync(pendingDir), []);
  });

  it('writes no marker when the launch has no transcript path', () => {
    const event = launchEvent();
    assert.equal(addPending(root, event, buildEntry(event, FIXED_NOW)), false);
    assert.equal(existsSync(pendingDir), false);
  });

  const foreignFiles = [
    ['a foreign JSON file', 'package.json', '{"name":"x"}'],
    ['a file that is not JSON', `${AGENT_ID}.json`, '{torn'],
    ['a marker whose agentId differs from its file name', 'other.json', JSON.stringify({ agentId: AGENT_ID, transcriptPath: 'session.jsonl' })],
    ['a marker without a usable transcript path', `${AGENT_ID}.json`, JSON.stringify({ agentId: AGENT_ID, transcriptPath: 'x.txt' })],
  ];
  for (const [name, fileName, content] of foreignFiles) {
    it(`leaves ${name} in the pending directory untouched`, () => {
      mkdirSync(pendingDir);
      writeFileSync(join(pendingDir, fileName), content);

      assert.deepStrictEqual(reconcilePending(root, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)), []);
      assert.equal(readFileSync(join(pendingDir, fileName), 'utf8'), content);
    });
  }

  it('leaves the target untouched when the pending directory is a link', () => {
    const victim = makeVictim();
    const link = pendingDir;
    symlinkSync(victim, link, 'junction');
    links.push(link);

    assert.deepStrictEqual(reconcilePending(root, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)), []);
    assert.deepStrictEqual(readdirSync(victim).sort(), [`${AGENT_ID}.json`, 'package.json'].sort());
  });

  it('leaves the target untouched when the logs directory is a link', () => {
    rmSync(logsDir, { recursive: true });
    const victim = makeVictim();
    mkdirSync(join(victim, 'token-usage-pending'));
    writeFileSync(join(victim, 'token-usage-pending', 'package.json'), '{"name":"x"}');
    symlinkSync(victim, logsDir, 'junction');
    links.push(logsDir);

    assert.deepStrictEqual(reconcilePending(root, new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)), []);
    assert.equal(existsSync(join(victim, 'token-usage-pending', 'package.json')), true);
  });

  it('refuses to add a marker through a linked pending directory', () => {
    const victim = makeVictim();
    symlinkSync(victim, pendingDir, 'junction');
    links.push(pendingDir);

    assert.throws(() => launch({ finished: false }), /not a plain directory/);
  });

  it('returns no entries when nothing is pending', () => {
    assert.deepStrictEqual(reconcilePending(root, FIXED_NOW), []);
  });
});

describe('token-usage-tracker hook process', () => {
  let projectDir;
  let link;

  beforeEach(() => {
    projectDir = mkdtempSync(join(tmpdir(), 'token-tracker-'));
    mkdirSync(join(projectDir, '.claude'));
    link = null;
  });

  afterEach(() => {
    // Remove the link itself first, so cleanup can never reach the real hooks/ directory.
    if (link) unlinkSync(link);
    rmSync(projectDir, { recursive: true, force: true });
  });

  it('appends a usage line with the exact tool_response integers, their sum and source "usage"', () => {
    const result = runHook(JSON.stringify(agentEvent({ usage: LAST_USAGE })), projectDir);

    assert.equal(result.status, 0);
    const [{ ts, ...line }] = readLog(projectDir);
    assert.match(ts, /^\d{4}-\d\d-\d\dT/);
    assert.deepStrictEqual(line, {
      skill: 'review code',
      agentId: AGENT_ID,
      source: 'usage',
      scope: 'last-request',
      ...LAST_COUNTS,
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

  it('records a background agent\'s real usage at the next Agent call after it finishes', () => {
    const bgId = 'abackground1';
    const transcriptPath = writeSubagentTranscript(projectDir, TWO_REQUEST_TRANSCRIPT, {
      agentId: bgId,
      meta: { finished: false },
    });
    const launchResult = runHook(JSON.stringify(launchEvent({ transcriptPath, agentId: bgId })), projectDir);
    assert.equal(launchResult.status, 0);
    assert.match(contextOf(launchResult), /background agent/);

    writeFileSync(
      join(projectDir, 'session', 'subagents', `agent-${bgId}.meta.json`),
      JSON.stringify({ finished: true })
    );
    const nextResult = runHook(JSON.stringify(agentEvent({ usage: LAST_USAGE })), projectDir);
    assert.equal(nextResult.status, 0);

    const lines = readLog(projectDir);
    assert.deepStrictEqual(
      lines.map(({ agentId, source, scope, background }) => ({ agentId, source, scope, background })),
      [
        { agentId: bgId, source: 'estimate', scope: undefined, background: true },
        { agentId: AGENT_ID, source: 'usage', scope: 'last-request', background: undefined },
        { agentId: bgId, source: 'usage', scope: 'run', background: true },
      ]
    );
    assert.equal(lines[2].total, 104126);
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

  it('does not append through a logs directory that is a link', () => {
    const victim = join(projectDir, 'victim');
    mkdirSync(victim);
    link = join(projectDir, '.claude', 'logs');
    symlinkSync(victim, link, 'junction');

    const result = runHook(JSON.stringify(agentEvent({ usage: LAST_USAGE })), projectDir);

    assert.equal(result.status, 0);
    assert.deepStrictEqual(readdirSync(victim), []);
  });

  it('runs when started through a linked hooks directory', () => {
    link = join(projectDir, 'linked-hooks');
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
