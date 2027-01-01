import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from './cases.mjs';
import { createProject, SETUPS, summarize } from './sandbox.mjs';

const kitDir = fileURLToPath(new URL('..', import.meta.url));
const status = (dir) => execFileSync('git', ['status', '--short', '-uall'], { cwd: dir, encoding: 'utf8' });

describe('createProject', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sandbox-test-'));
    await Promise.all(
      Object.keys(SETUPS).map((setup) => createProject(join(dir, setup), { kitDir, setup })),
    );
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it('installs the kit and leaves a clean checkout', () => {
    assert.ok(existsSync(join(dir, 'shop', '.claude', 'agents', 'architect.md')));
    for (const setup of ['shop', 'systems', 'tenants', 'empty']) assert.equal(status(join(dir, setup)), '', setup);
  });

  it('leaves the planted defects uncommitted', () => {
    assert.match(status(join(dir, 'defects')), /\?\? src\/discount\.mjs/);
  });

  it('adds each factory job with its worktree', async () => {
    const jobs = join(dir, 'factory', 'docs', 'factory', 'jobs');
    assert.match(await readFile(join(jobs, '003-health', 'rework.md'), 'utf8'), /version/);
    assert.ok(existsSync(join(jobs, '001-orders', 'round-1')));
    assert.equal(status(join(dir, 'factory', '.worktrees', '002-bot')), '');
    assert.ok(existsSync(join(dir, 'factory', '.worktrees', '002-bot', 'src', 'bot.mjs')));
  });

  it('adds a job that is not built yet without a worktree', () => {
    assert.ok(existsSync(join(dir, 'product', 'docs', 'factory', 'jobs', '002-booking', 'design.md')));
    assert.equal(existsSync(join(dir, 'product', '.worktrees')), false);
  });

  it('uses a setup that exists in every case', () => {
    for (const [name, { setup = 'shop' }] of Object.entries(CASES)) assert.ok(Object.hasOwn(SETUPS, setup), name);
  });

  it('has every agent, skill and role file that a case uses', () => {
    for (const [name, { agent, prompt }] of Object.entries(CASES)) {
      if (agent) assert.ok(existsSync(join(dir, 'shop', '.claude', 'agents', `${agent}.md`)), name);
      const skill = prompt.match(/^\/forgekit:([\w-]+)/)?.[1];
      if (skill) assert.ok(existsSync(join(dir, 'shop', '.claude', 'skills', skill, 'SKILL.md')), name);
      const file = prompt.match(/^ROLE_FILE: \{\{PROJECT\}\}\/(.+)$/m)?.[1];
      if (file) assert.ok(existsSync(join(dir, 'shop', file)), name);
    }
  });
});

describe('summarize', () => {
  const result = (fields) => `{"type":"system"}\n${JSON.stringify({ type: 'result', ...fields })}\n`;

  it('counts findings by severity', () => {
    const text = 'VERDICT: CHANGES\n- a.mjs:1 — HIGH — x\n- a.mjs:2 — LOW — y\n- a.mjs:3 — HIGH — z';
    const summary = summarize(result({ is_error: false, result: text, total_cost_usd: 0.1 }));
    assert.deepEqual(summary, { ok: true, text, cost: 0.1, severities: { HIGH: 2, LOW: 1 } });
  });

  it('marks a run that hit a limit as failed', () => {
    assert.equal(summarize(result({ is_error: true, subtype: 'success', result: 'limit' })).ok, false);
  });

  it('marks output without a result as failed', () => {
    assert.equal(summarize('').ok, false);
  });
});
