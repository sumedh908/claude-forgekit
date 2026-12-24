import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tokensByJob } from './report.mjs';

const log = (...entries) => entries.map((entry) => JSON.stringify(entry)).join('\n');

describe('tokensByJob', () => {
  it('adds the agents of a job and leaves out other agents', () => {
    const text = log(
      { skill: '001 build', agentId: 'a', source: 'usage', scope: 'run', total: 10 },
      { skill: '001 review code', agentId: 'b', source: 'usage', scope: 'run', total: 5 },
      { skill: 'explore', agentId: 'c', source: 'usage', scope: 'run', total: 99 },
    );

    assert.deepStrictEqual([...tokensByJob(text)], [[1, { total: 15, isEstimate: false }]]);
  });

  it('replaces the estimate of a background agent with its real use', () => {
    const text = log(
      { skill: '002 spec', agentId: 'a', source: 'estimate', total: 1 },
      { skill: '002 spec', agentId: 'a', source: 'usage', scope: 'run', total: 70 },
    );

    assert.deepStrictEqual(tokensByJob(text).get(2), { total: 70, isEstimate: false });
  });

  it('marks a sum that holds an estimate, and skips lines it cannot read', () => {
    const text = `${log({ skill: '003 gate', source: 'estimate', totalEst: 4 })}\n{"skill": "003`;

    assert.deepStrictEqual(tokensByJob(text).get(3), { total: 4, isEstimate: true });
  });

  it('is empty without a log', () => assert.equal(tokensByJob(null).size, 0));
});
