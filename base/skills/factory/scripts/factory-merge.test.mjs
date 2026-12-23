import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  approve,
  at,
  build,
  commit,
  CONCURRENT,
  exists,
  factory,
  factoryProcess,
  git,
  jobFile,
  mainHead,
  newJob,
  passReview,
  passSpec,
  projectTest,
  put,
  read,
  readyJob,
  root,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

useTemplate();

describe('merge', CONCURRENT, () => {
  projectTest('merges locally, removes the worktree, keeps the branch and ticks the backlog', async () => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] From backlog\n');
    const { job } = await factory('next');
    await passSpec(job.id);
    await build(job.id, { 'src/b.mjs': 'const b = 1;\n' });
    await passReview(job.id);
    await approve(job.id);

    const { outcome } = await factory('merge', job.id);

    assert.equal(outcome, 'merged');
    assert.ok(await exists(at('src/b.mjs')));
    assert.equal(await exists(worktree(job.id)), false);
    assert.ok(await git(root(), 'rev-parse', `factory/${job.id}`));
    assert.match(await read(at('docs/factory/backlog.md')), /- \[x\] From backlog/);
    assert.match(await read(jobFile(job.id, 'status.md')), /\*\*Stage:\*\* Done/);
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
    assert.ok((await exists(at('src/one.mjs'))) && (await exists(at('src/two.mjs'))));
  });

  projectTest('returns a conflict to the builder and leaves main and the worktree as they were', async () => {
    const id = await readyJob('Conflict', { 'src/a.mjs': 'const a = 2;\n' });
    await commit(root(), { 'src/a.mjs': 'const a = 3;\n' });
    const before = await mainHead();

    const { outcome, next, fix } = await factory('merge', id);

    assert.deepStrictEqual([outcome, next, fix.detail], ['conflict', 'build', 'src/a.mjs']);
    assert.equal(await mainHead(), before);
    assert.equal(await git(worktree(id), 'status', '--porcelain'), '');
  });

  projectTest('keeps main unchanged when tests fail only together with it, and reviews everything again', async () => {
    const id = await readyJob('Clash', { 'a.flag': '', 'src/b.mjs': 'const b = 1;\n' });
    await commit(root(), { 'b.flag': '' });
    const before = await mainHead();

    const { outcome } = await factory('merge', id);
    await commit(worktree(id), { 'src/b.mjs': 'const b = 2;\n' });
    await factory('done', id, '--step', 'build');
    const round = await factory('round', id);

    assert.equal(outcome, 'tests');
    assert.equal(await mainHead(), before);
    assert.ok(round.reviewers.map(({ name }) => name).includes('security'));
  });

  projectTest('stops at uncommitted changes and continues from the merge after approval', async () => {
    const id = await readyJob('Dirty', { 'src/b.mjs': 'const b = 1;\n' });
    const before = await mainHead();
    await put(at('src/a.mjs'), 'const a = 9;\n');

    const stopped = await factory('merge', id);
    const headWhenStopped = await mainHead();
    await commit(root(), { 'src/a.mjs': 'const a = 9;\n' });
    const approved = await factory('approve', id);
    const merged = await factory('merge', id);

    assert.equal(stopped.outcome, 'needs-human');
    assert.equal(headWhenStopped, before);
    assert.equal(approved.next, 'merge');
    assert.equal(merged.outcome, 'merged');
  });

  projectTest('asks for a comparison when tests failed before the change too', async () => {
    await commit(root(), { broken: '' });
    const id = await readyJob('Red', { 'src/b.mjs': 'const b = 1;\n' });

    const first = await factory('merge', id);
    const second = await factory('merge', id, '--no-new-failures');

    assert.equal(first.outcome, 'compare');
    assert.equal(second.outcome, 'merged');
  });

  projectTest('notices that a job was merged before its session ended', async () => {
    const id = await readyJob('Crashed', { 'src/b.mjs': 'const b = 1;\n' });
    await git(root(), 'merge', '--no-ff', '-m', 'merge', `factory/${id}`);

    assert.equal((await factory('claim', id)).stage, 'merged');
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
});
