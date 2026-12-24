import { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  at,
  CONCURRENT,
  factory,
  FILES,
  git,
  jobOf,
  newJob,
  projectTest,
  put,
  READY,
  readyJob,
  root,
  setGithub,
  useTemplate,
  waitingJob,
} from './fixture.test.mjs';

useTemplate(() => readyJob('Ready', FILES));

const reportOf = async (id) => {
  const { jobs } = await factory('report');
  return jobs.find((job) => job.id === id);
};

/** Commits on main after the job was merged on GitHub. */
async function commitAfterMerge(files, message) {
  await git(root(), 'pull', 'origin', 'main');
  for (const [name, content] of Object.entries(files)) await put(at(name), content);
  await git(root(), 'commit', '-am', message);
  await git(root(), 'push', 'origin', 'main');
}

describe('report', CONCURRENT, () => {
  projectTest('says how a merged job went', async () => {
    const usage = { skill: '001 build', source: 'usage', scope: 'run', total: 42 };
    await put(at('.claude/logs/token-usage.jsonl'), `${JSON.stringify(usage)}\n`);
    await factory('merge', READY);

    const { summary, jobs } = await factory('report');

    const { minutes, builds, rounds, stops, risk, mergedBy, tokens, followUps } = jobs[0];
    assert.deepStrictEqual(
      { isTimed: Number.isInteger(minutes), builds, rounds, stops, risk, mergedBy, tokens, followUps },
      {
        isTimed: true,
        builds: 1,
        rounds: 1,
        stops: [],
        risk: 'low',
        mergedBy: 'factory',
        tokens: 42,
        followUps: { reverts: [], possibleFixes: [], isWatchOver: false },
      },
    );
    assert.equal(summary.mergedByFactory, '1 of 1 (100%)');
  });

  projectTest('knows that a person merged a job', async () => {
    const id = await waitingJob();
    await setGithub({ events: [{ merged: true }] });
    await factory('list');

    assert.equal((await reportOf(id)).mergedBy, 'person');
  });

  projectTest('finds a later fix of the same file, and no unrelated one', async () => {
    await factory('merge', READY);
    await commitAfterMerge({ 'src/b.mjs': 'const b = 2;\n' }, 'fix: correct b');
    await commitAfterMerge({ 'src/a.mjs': 'const a = 2;\n' }, 'fix: correct a');

    const { followUps } = await reportOf(READY);

    assert.equal(followUps.possibleFixes.length, 1);
    assert.match(followUps.possibleFixes[0], /^[0-9a-f]{7} fix: correct b$/);
  });

  projectTest('finds a revert', async () => {
    await factory('merge', READY);
    await git(root(), 'pull', 'origin', 'main');
    await git(root(), 'revert', '--no-edit', '-m', '1', (await jobOf(READY)).mergeCommit);
    await git(root(), 'push', 'origin', 'main');

    const { summary } = await factory('report');

    assert.equal(summary.reverted, '1 of 1 (100%)');
  });

  projectTest('keeps the stops of a job, also after a rework', async () => {
    const id = await newJob('Stopped');
    await factory('stop', id, '--reason', 'Which one?');
    await factory('rework', id, '--note', 'The first');

    assert.deepStrictEqual((await reportOf(id)).stops, ['spec: blocked']);
  });

  projectTest('works for a job that an earlier version of the factory finished', async () => {
    const id = await newJob('Old');
    const { jobs } = JSON.parse(JSON.stringify({ jobs: [await jobOf(id)] }));
    const { history, startedAt, ...earlier } = jobs[0];
    await put(at('docs/factory/board.json'), JSON.stringify({ jobs: [{ ...earlier, stage: 'merged', next: null }] }));

    const job = await reportOf(id);

    assert.deepStrictEqual([job.minutes, job.builds, job.followUps], [null, 0, null]);
  });
});
