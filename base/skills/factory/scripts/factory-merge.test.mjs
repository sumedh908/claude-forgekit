import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  approve,
  at,
  build,
  commit,
  commitToMain,
  CONCURRENT,
  exists,
  factory,
  factoryProcess,
  fails,
  git,
  github,
  jobFile,
  mainHead,
  newJob,
  passReview,
  passSpec,
  projectTest,
  put,
  read,
  readyJob,
  remoteHas,
  root,
  setGithub,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

useTemplate();

describe('merge', CONCURRENT, () => {
  projectTest('merges through a pull request, cleans up and ticks the backlog', async () => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] From backlog\n');
    const { job } = await factory('next');
    await passSpec(job.id);
    await build(job.id, { 'src/b.mjs': 'const b = 1;\n' });
    await passReview(job.id);
    await put(jobFile(job.id, 'decision.md'), 'APPROVE\n\nFine.\n\n## Known limits\n\n- Slow\n\n## Reasons\n\nMine.\n');
    await factory('done', job.id, '--step', 'approval');
    const before = await mainHead();

    const { outcome, pullRequest } = await factory('merge', job.id);

    const { prs } = await github();
    assert.deepStrictEqual([outcome, pullRequest, prs.length], ['merged', prs[0].url, 1]);
    assert.deepStrictEqual([prs[0].state, prs[0].base, prs[0].title], ['MERGED', 'main', 'feat: add it']);
    assert.equal(prs[0].body, 'What it does.\n\n## Known limits\n\n- Slow\n');
    assert.ok(await remoteHas('src/b.mjs'));
    assert.equal(await mainHead(), before);
    assert.equal(await exists(worktree(job.id)), false);
    assert.ok(await git(root(), 'rev-parse', `factory/${job.id}`));
    assert.match(await read(at('docs/factory/backlog.md')), /- \[x\] From backlog/);
    assert.match(await read(jobFile(job.id, 'status.md')), /\*\*Stage:\*\* Done/);
  });

  projectTest('does not mind the state of the main checkout', async () => {
    const id = await readyJob('Dirty', { 'src/b.mjs': 'const b = 1;\n' });
    await git(root(), 'switch', '-c', 'mine');
    await put(at('src/a.mjs'), 'const a = 9;\n');

    const { outcome } = await factory('merge', id);

    assert.equal(outcome, 'merged');
    assert.equal(await read(at('src/a.mjs')), 'const a = 9;\n');
  });

  projectTest('ticks the backlog only when every job of a split item is merged', async () => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] Big item\n');
    const { job } = await factory('next');
    await put(jobFile(job.id, 'spec.md'), '## Jobs\n\n### J1: A\n\n### J2: B\n');
    await factory('done', job.id, '--step', 'spec');
    await put(jobFile(job.id, 'spec-decision.md'), 'APPROVE\n\nFine.');
    await factory('done', job.id, '--step', 'gate');
    await factory('queue', job.id);
    const ticked = [];

    for (const name of ['one', 'two']) {
      const { job: part } = await factory('next');
      await passSpec(part.id);
      await build(part.id, { [`src/${name}.mjs`]: 'const x = 1;\n' });
      await passReview(part.id);
      await approve(part.id);
      await factory('merge', part.id);
      ticked.push((await read(at('docs/factory/backlog.md'))).includes('- [x] Big item'));
    }

    assert.deepStrictEqual(ticked, [false, true]);
  });

  projectTest('merges two jobs from two sessions one after the other', async () => {
    const [one, two] = [
      await readyJob('One', { 'src/one.mjs': 'const one = 1;\n' }, 's1'),
      await readyJob('Two', { 'src/two.mjs': 'const two = 2;\n' }, 's2'),
    ];

    const results = await Promise.all([factoryProcess('s1', 'merge', one), factoryProcess('s2', 'merge', two)]);

    assert.deepStrictEqual(results.map(({ outcome }) => outcome), ['merged', 'merged']);
    assert.ok((await remoteHas('src/one.mjs')) && (await remoteHas('src/two.mjs')));
  });

  projectTest('returns a conflict to the builder without opening a pull request', async () => {
    const id = await readyJob('Conflict', { 'src/a.mjs': 'const a = 2;\n' });
    await commitToMain({ 'src/a.mjs': 'const a = 3;\n' });

    const { outcome, next, fix, main } = await factory('merge', id);

    assert.deepStrictEqual([outcome, next, fix.detail, main], ['conflict', 'build', 'src/a.mjs', 'origin/main']);
    assert.deepStrictEqual((await github()).prs, []);
    assert.equal(await git(worktree(id), 'status', '--porcelain'), '');
  });

  projectTest('publishes nothing when tests fail only together with main, and reviews everything again', async () => {
    const id = await readyJob('Clash', { 'a.flag': '', 'src/b.mjs': 'const b = 1;\n' });
    await commitToMain({ 'b.flag': '' });

    const { outcome } = await factory('merge', id);
    await commit(worktree(id), { 'src/b.mjs': 'const b = 2;\n' });
    await factory('done', id, '--step', 'build');
    const round = await factory('round', id);

    assert.equal(outcome, 'tests');
    assert.deepStrictEqual((await github()).prs, []);
    assert.ok(round.reviewers.map(({ name }) => name).includes('security'));
  });

  projectTest('asks for a comparison when tests failed before the change too', async () => {
    await commitToMain({ broken: '' });
    const id = await readyJob('Red', { 'src/b.mjs': 'const b = 1;\n' });

    const first = await factory('merge', id);
    const second = await factory('merge', id, '--no-new-failures');

    assert.equal(first.outcome, 'compare');
    assert.equal(second.outcome, 'waiting');
    assert.match(second.reason, /no test command and no check on GitHub passed/);
  });

  projectTest('merges a change with old test failures when a check on GitHub passed', async () => {
    await commitToMain({ broken: '' });
    const id = await readyJob('Red', { 'src/b.mjs': 'const b = 1;\n' });
    await setGithub({ checks: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    await factory('merge', id);

    assert.equal((await factory('merge', id, '--no-new-failures')).outcome, 'merged');
  });

  projectTest('leaves a change that nothing has tested to the person, also when it is run again', async () => {
    await factory('configure', '--test', '');
    const id = await readyJob('Untested', { 'src/b.mjs': 'const b = 1;\n' });

    const first = await factory('merge', id);
    await factory('claim', id);
    const second = await factory('merge', id);

    assert.deepStrictEqual([first.outcome, second.outcome], ['waiting', 'waiting']);
    assert.equal((await github()).prs[0].state, 'OPEN');
    assert.equal(await remoteHas('src/b.mjs'), false);
  });

  projectTest('does not take the approval of an earlier attempt for a new one', async () => {
    const id = await readyJob('Clash', { 'a.flag': '', 'src/b.mjs': 'const b = 1;\n' });
    await commitToMain({ 'b.flag': '' });
    await factory('merge', id);
    await commit(worktree(id), { 'src/b.mjs': 'const b = 2;\n' });
    await factory('done', id, '--step', 'build');
    await passReview(id);

    await fails(factory('done', id, '--step', 'approval'), /must start with APPROVE/);
    assert.match(await read(jobFile(id, 'earlier/decision-1.md')), /^APPROVE/);
  });

  projectTest('starts a job from the remote main and names local commits that it leaves out', async () => {
    await commit(root(), { 'src/local.mjs': 'const local = 1;\n' });
    const id = await newJob('Fresh');

    await passSpec(id);

    assert.equal(await exists(join(worktree(id), 'src/local.mjs')), false);
    assert.match(await read(jobFile(id, 'status.md')), /does not contain 1 commits of local main/);
  });
});

describe('rework', CONCURRENT, () => {
  projectTest('restarts from the current main and keeps the earlier attempt', async () => {
    const id = await newJob('Again');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });
    await put(join(worktree(id), 'draft.mjs'), 'unsaved');

    const { next } = await factory('rework', id, '--note', 'Use a map');

    assert.equal(next, 'spec');
    assert.ok(await exists(jobFile(id, 'attempt-1/build.md')));
    assert.ok(await git(root(), 'rev-parse', `factory/${id}-attempt-1`));
    assert.equal(await read(join(`${worktree(id)}-attempt-1`, 'draft.mjs')), 'unsaved');
    assert.match(await read(jobFile(id, 'rework.md')), /Use a map/);
    const files = await readdir(jobFile(id, '.'));
    assert.deepStrictEqual(files.sort(), ['attempt-1', 'request.md', 'rework.md', 'status.md']);
  });

  projectTest('uses a new branch when the earlier one has a pull request', async () => {
    const id = await readyJob('Again', { 'src/b.mjs': 'const b = 1;\n' });
    await setGithub({ mergeStateStatus: 'BLOCKED' });
    const { pullRequest } = await factory('merge', id);

    const { job } = await factory('rework', id, '--note', 'Differently');
    await setGithub({ mergeStateStatus: 'CLEAN' });
    await passSpec(id);
    await build(id, { 'src/c.mjs': 'const c = 1;\n' });
    await passReview(id);
    await approve(id);
    const { outcome } = await factory('merge', id);

    assert.equal(job.branch, `factory/${id}-rework-1`);
    assert.ok((await read(jobFile(id, 'status.md'))).includes(`if you do not need it: ${pullRequest}`));
    assert.equal(outcome, 'merged');
    assert.deepStrictEqual((await github()).prs.map(({ state }) => state), ['OPEN', 'MERGED']);
  });
});
