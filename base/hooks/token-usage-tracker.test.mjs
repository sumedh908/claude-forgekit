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
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildEntry,
  extractUsage,
  formatSummary,
} from './token-usage-tracker.mjs';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'token-usage-tracker.mjs');
const FIXED_NOW = new Date('2026-01-01T00:00:00.000Z');

function agentEvent({ usage, prompt = 'x'.repeat(400), text = 'y'.repeat(80) } = {}) {
  const toolResponse = { content: [{ type: 'text', text }] };
  return {
    hook_event_name: 'PostToolUse',
    tool_name: 'Agent',
    tool_input: { description: 'review code', prompt },
    tool_response: usage === undefined ? toolResponse : { ...toolResponse, usage },
  };
}

const FULL_USAGE = Object.freeze({
  input_tokens: 2,
  output_tokens: 6488,
  cache_creation_input_tokens: 88414,
  cache_read_input_tokens: 3931,
});

function runHook(stdin, projectDir) {
  return spawnSync(process.execPath, [HOOK], {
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

describe('extractUsage', () => {
  it('returns the exact counts and their sum when all four fields are numbers', () => {
    assert.deepStrictEqual(extractUsage({ usage: FULL_USAGE }), {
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
    assert.deepStrictEqual(extractUsage({ usage }), {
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
  ];
  for (const [name, response] of unusable) {
    it(`returns null for ${name}`, () => {
      assert.equal(extractUsage(response), null);
    });
  }
});

describe('buildEntry', () => {
  it('records usage counts with source "usage" when the event has usage data', () => {
    const entry = buildEntry(agentEvent({ usage: FULL_USAGE }), FIXED_NOW);
    assert.deepStrictEqual(entry, {
      ts: '2026-01-01T00:00:00.000Z',
      skill: 'review code',
      source: 'usage',
      input: 2,
      output: 6488,
      cacheCreate: 88414,
      cacheRead: 3931,
      total: 98835,
    });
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
});

describe('formatSummary', () => {
  it('shows exact counts with no "~" or "(estimated)" for usage entries', () => {
    const summary = formatSummary(buildEntry(agentEvent({ usage: FULL_USAGE }), FIXED_NOW));
    assert.equal(
      summary,
      '[token-tracker] review code | 2 in / 6,488 out / 92,345 cache (98,835 total)'
    );
  });

  it('keeps "~" and "(estimated)" for estimate entries', () => {
    const summary = formatSummary(buildEntry(agentEvent({ prompt: 'p'.repeat(6000) }), FIXED_NOW));
    assert.equal(summary, '[token-tracker] review code | ~1.5k in / ~20 out (estimated)');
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

  it('appends a usage line with exact integers, their sum and source "usage"', () => {
    const result = runHook(JSON.stringify(agentEvent({ usage: FULL_USAGE })), projectDir);

    assert.equal(result.status, 0);
    const [line] = readLog(projectDir);
    assert.deepStrictEqual(
      { ...line, ts: undefined },
      {
        ts: undefined,
        skill: 'review code',
        source: 'usage',
        input: 2,
        output: 6488,
        cacheCreate: 88414,
        cacheRead: 3931,
        total: 98835,
      }
    );
    assert.equal(contextOf(result), '[token-tracker] review code | 2 in / 6,488 out / 92,345 cache (98,835 total)');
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
    const event = { ...agentEvent({ usage: FULL_USAGE }), tool_name: 'Bash' };
    const result = runHook(JSON.stringify(event), projectDir);

    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(existsSync(join(projectDir, '.claude', 'logs')), false);
  });

  it('exits 0 and still emits the summary when the log directory cannot be written', () => {
    // A file where the logs directory should be makes mkdir and append fail.
    writeFileSync(join(projectDir, '.claude', 'logs'), 'not a directory');
    const result = runHook(JSON.stringify(agentEvent({ usage: FULL_USAGE })), projectDir);

    assert.equal(result.status, 0);
    assert.match(contextOf(result), /98,835 total/);
  });
});
