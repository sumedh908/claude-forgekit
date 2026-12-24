import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import {
  at,
  board,
  commitToMain,
  CONCURRENT,
  exists,
  factory,
  factoryAs,
  FILES,
  github,
  jobFile,
  jobOf,
  projectTest,
  put,
  readyJob,
  setGithub,
  useTemplate,
  waitingJob,
  worktree,
} from './fixture.test.mjs';

useTemplate(() => readyJob('Ready', FILES));

describe('waiting pull requests', CONCURRENT, () => {
  projectTest('leaves a required review to the person, for any session to continue', async () => {
    const id = await waitingJob();
    const { stage, status } = await jobOf(id);
    await setGithub({ mergeStateStatus: 'CLEAN' });

    const { next } = await factoryAs('s2', 'claim', id);
    const { outcome } = await factoryAs('s2', 'merge', id);

    assert.deepStrictEqual([stage, status, next, outcome], ['pull-request', 'waiting', 'merge', 'merged']);
  });

  projectTest('notices a merge on GitHub, and only then starts the jobs that depend on it', async () => {
    const id = await waitingJob();
    const state = await board();
    const later = { ...state.jobs[0], id: '002-later', stage: 'queued', status: 'queued', after: [id], pr: null };
    await put(at('docs/factory/board.json'), JSON.stringify({ jobs: [...state.jobs, later] }));

    await put(jobFile('002-later', 'request.md'), 'Later');

    const blocked = await factoryAs('s2', 'next');
    await setGithub({ events: [{ merged: true }] });
    const started = await factoryAs('s2', 'next');

    assert.equal(blocked.job, null);
    assert.equal(blocked.pullRequests[0].id, id);
    assert.equal(started.job.id, '002-later');
    assert.equal((await jobOf(id)).stage, 'merged');
    assert.equal(await exists(worktree(id)), false);
  });

  projectTest('asks what to do with a closed pull request, and opens a new one after approval', async () => {
    const id = await waitingJob();
    const { prs } = await github();
    await setGithub({ mergeStateStatus: 'CLEAN', prs: [{ ...prs[0], state: 'CLOSED' }] });

    const { jobs } = await factory('list');
    await factory('approve', id);
    const { outcome } = await factory('merge', id);

    assert.equal(jobs[0].stage, 'needs-human');
    assert.match(jobs[0].reason, /closed without merging/);
    assert.equal(outcome, 'merged');
    assert.deepStrictEqual((await github()).prs.map(({ state }) => state), ['CLOSED', 'MERGED']);
  });

  projectTest('still starts jobs when GitHub cannot be reached', async () => {
    await waitingJob();
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] Next\n');
    await setGithub({ offline: true });

    const { job, pullRequestProblem } = await factoryAs('s2', 'next');

    assert.equal(job.title, 'Next');
    assert.match(pullRequestProblem, /could not be checked/);
  });

  projectTest('uses the pull request of a run that ended before it was saved', async () => {
    const id = await waitingJob();
    const state = await board();
    state.jobs[0].pr = null;
    await put(at('docs/factory/board.json'), JSON.stringify(state));
    await setGithub({ mergeStateStatus: 'CLEAN' });

    const { outcome } = await factory('merge', id);

    assert.equal(outcome, 'merged');
    assert.equal((await github()).prs.length, 1);
  });

  projectTest('notices a merge that a run made before it ended', async () => {
    const id = await waitingJob();
    await setGithub({ events: [{ merged: true }] });

    assert.equal((await factory('merge', id)).outcome, 'merged');
  });

  projectTest('goes back to testing when main has changed since', async () => {
    const id = await waitingJob();
    await commitToMain({ 'src/b.mjs': 'const b = 3;\n' });

    assert.equal((await factory('merge', id)).outcome, 'conflict');
  });
});
