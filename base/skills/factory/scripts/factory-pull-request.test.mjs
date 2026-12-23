import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import {
  at,
  commit,
  CONCURRENT,
  factory,
  fails,
  FILES,
  git,
  github,
  jobFile,
  projectTest,
  put,
  read,
  READY,
  readyJob,
  remoteGit,
  remoteHas,
  root,
  setGithub,
  useTemplate,
  waitingJob,
} from './fixture.test.mjs';

useTemplate(() => readyJob('Ready', FILES));

const CHECK_URL = 'https://github.com/me/app/actions/runs/7/job/8';
const check = (conclusion) => ({ name: 'ci', status: 'COMPLETED', conclusion, detailsUrl: CHECK_URL });
const RUNNING = Object.freeze({ name: 'ci', status: 'IN_PROGRESS', conclusion: '' });

describe('checks', CONCURRENT, () => {
  projectTest('waits for running checks and merges when they pass', async () => {
    const id = READY;
    await setGithub({ checks: [RUNNING], events: [{}, { checks: [check('SUCCESS')] }] });

    assert.equal((await factory('merge', id)).outcome, 'merged');
  });

  projectTest('sends failed checks with their log to the builder', async () => {
    const id = READY;
    await setGithub({ checks: [check('FAILURE')], failedLog: 'expected 1, got 2' });

    const { outcome, next, fix } = await factory('merge', id);

    assert.deepStrictEqual([outcome, next, fix.kind], ['checks', 'build', 'checks']);
    assert.ok(fix.detail.includes(CHECK_URL));
    assert.match(await read(jobFile(id, 'logs/checks-1.log')), /expected 1, got 2/);
    assert.equal(await remoteHas('src/b.mjs'), false);
  });

  projectTest('leaves the pull request open when checks do not finish in time', async () => {
    const id = READY;
    const project = JSON.parse(await read(at('docs/factory/project.json')));
    project.checks.timeoutMinutes = 0;
    await put(at('docs/factory/project.json'), JSON.stringify(project));
    await setGithub({ checks: [RUNNING] });

    const { outcome, stage, reason } = await factory('merge', id);

    assert.deepStrictEqual([outcome, stage], ['waiting', 'pull-request']);
    assert.match(reason, /checks are still running: ci/);
  });

  projectTest('tests again when main moves while the checks run', async () => {
    const id = await readyJob('Clash', { ...FILES, 'a.flag': '' });
    await commit(root(), { 'b.flag': '' });
    await git(root(), 'push', 'origin', 'main:later');
    await setGithub({ events: [{ moveMainTo: 'later' }] });

    assert.equal((await factory('merge', id)).outcome, 'tests');
    assert.equal(await remoteHas('src/b.mjs'), false);
  });

  projectTest('updates the pull request and merges when main moved without a problem', async () => {
    const id = READY;
    await commit(root(), { 'src/other.mjs': 'const other = 1;\n' });
    await git(root(), 'push', 'origin', 'main:later');
    await setGithub({ events: [{ moveMainTo: 'later' }] });

    assert.equal((await factory('merge', id)).outcome, 'merged');
    assert.ok((await remoteHas('src/b.mjs')) && (await remoteHas('src/other.mjs')));
    assert.equal((await github()).prs.length, 1);
  });
});

describe('a pull request that is not possible', CONCURRENT, () => {
  const obstacles = [
    ['the person has not allowed it', () => factory('configure', '--pull-requests', 'no'), /may not open and merge/],
    ['there is no remote', () => git(root(), 'remote', 'remove', 'origin'), /no remote named "origin"/],
    ['GitHub cannot be reached', () => setGithub({ offline: true }), /error connecting/],
    ['the account cannot push', () => setGithub({ permission: 'READ' }), /cannot push to/],
    ['the remote is another repository', () => setGithub({ repository: 'https://github.com/x/y' }), /but you allowed/],
  ];

  for (const [name, breakIt, pattern] of obstacles) {
    projectTest(`stops the job when ${name}`, async () => {
      const id = READY;
      const before = await remoteGit('for-each-ref');
      await breakIt();

      const { outcome, stage, reason } = await factory('merge', id);

      assert.deepStrictEqual([outcome, stage], ['needs-human', 'needs-human']);
      assert.match(reason, pattern);
      assert.equal(await remoteGit('for-each-ref'), before);
    });
  }

  projectTest('is not allowed for a project of an earlier version until the person agrees', async () => {
    const id = READY;
    const { pullRequests, ...old } = JSON.parse(await read(at('docs/factory/project.json')));
    await put(at('docs/factory/project.json'), JSON.stringify(old));
    await rm(jobFile(id, 'pr.md'));

    const stopped = await factory('merge', id);
    const { pullRequests: offered } = await factory('init');
    await factory('configure', '--pull-requests', 'yes');
    await factory('approve', id);
    const merged = await factory('merge', id);

    assert.equal(stopped.outcome, 'needs-human');
    assert.deepStrictEqual(offered, { repository: pullRequests.repository, problem: null, isAllowed: false });
    assert.equal(merged.outcome, 'merged');
    assert.equal((await github()).prs[0].title, 'Ready');
  });

  projectTest('cannot be allowed while it does not work', async () => {
    await setGithub({ permission: 'READ' });

    await fails(factory('configure', '--pull-requests', 'yes'), /cannot push to/);
  });

  projectTest('stops when GitHub refuses the merge, and tries again after approval', async () => {
    const id = READY;
    await setGithub({ refuseMerge: true });

    const stopped = await factory('merge', id);
    await setGithub({ refuseMerge: false });
    await factory('approve', id);
    const merged = await factory('merge', id);

    assert.match(stopped.reason, /GitHub refused the merge/);
    assert.equal(merged.outcome, 'merged');
    assert.equal((await github()).prs.length, 1);
  });

  projectTest('never overwrites commits that somebody added to the branch', async () => {
    const id = await waitingJob();
    const branch = `factory/${id}`;
    await git(root(), 'branch', 'theirs', 'main');
    await git(root(), 'push', '--force', 'origin', `theirs:${branch}`);
    await commit(root(), { 'src/theirs.mjs': 'const theirs = 1;\n' });
    await git(root(), 'push', 'origin', `main:${branch}`);
    const before = await remoteGit('rev-parse', branch);

    const { outcome, reason } = await factory('merge', id);

    assert.equal(outcome, 'needs-human');
    assert.match(reason, /was refused/);
    assert.equal(await remoteGit('rev-parse', branch), before);
  });
});
