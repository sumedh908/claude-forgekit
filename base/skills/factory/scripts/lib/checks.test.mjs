import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isTooEarly, judge } from './checks.mjs';

const view = (changes) => ({
  state: 'OPEN',
  headRefOid: 'abc',
  mergeStateStatus: 'CLEAN',
  statusCheckRollup: [],
  ...changes,
});
const run = (conclusion, status = 'COMPLETED') => ({ name: 'test', status, conclusion });

describe('judge', () => {
  const cases = [
    ['is ready without checks', {}, 'ready'],
    ['is ready when checks passed or were skipped', { statusCheckRollup: [run('SUCCESS'), run('SKIPPED')] }, 'ready'],
    ['waits for a running check', { statusCheckRollup: [run('', 'IN_PROGRESS')] }, 'pending'],
    ['waits for a check with an unknown result', { statusCheckRollup: [run('NEW_KIND')] }, 'pending'],
    ['fails on a failed check', { statusCheckRollup: [run('SUCCESS'), run('FAILURE')] }, 'failed'],
    ['fails on a failed commit status', { statusCheckRollup: [{ context: 'ci', state: 'ERROR' }] }, 'failed'],
    ['leaves a cancelled check to the person', { statusCheckRollup: [run('CANCELLED')] }, 'held'],
    ['leaves a required review to the person', { mergeStateStatus: 'BLOCKED' }, 'held'],
    ['leaves a draft to the person', { mergeStateStatus: 'DRAFT' }, 'held'],
    ['reports a branch that is behind', { mergeStateStatus: 'BEHIND' }, 'outdated'],
    ['waits while GitHub works out whether it can be merged', { mergeStateStatus: 'UNKNOWN' }, 'pending'],
    ['is never ready for a commit that was not approved', { headRefOid: 'def' }, 'pending'],
    ['reports a merged pull request', { state: 'MERGED' }, 'merged'],
  ];

  for (const [name, changes, outcome] of cases) {
    it(name, () => assert.equal(judge(view(changes), 'abc').outcome, outcome));
  }
});

describe('isTooEarly', () => {
  const times = { graceSeconds: 60, settleSeconds: 20 };
  const cases = [
    ['waits longer while no check has appeared', 'ready', 30, false, true],
    ['accepts a pull request without checks after the grace time', 'ready', 60, false, false],
    ['waits briefly for more checks after the first ones', 'ready', 10, true, true],
    ['does not wait for the full grace time once checks have passed', 'ready', 30, true, false],
    ['reports a failed check at once', 'failed', 1, true, false],
    ['reports a merged pull request at once', 'merged', 1, false, false],
  ];

  for (const [name, outcome, seconds, hasChecks, expected] of cases) {
    it(name, () => {
      assert.equal(isTooEarly({ outcome }, { elapsedMs: seconds * 1000, hasChecks }, times), expected);
    });
  }
});
