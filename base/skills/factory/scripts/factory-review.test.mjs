import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, rm } from 'node:fs/promises';
import {
  at,
  board,
  build,
  commit,
  CONCURRENT,
  factory,
  fails,
  git,
  jobFile,
  jobOf,
  mainHead,
  newJob,
  passSpec,
  projectTest,
  put,
  report,
  root,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

useTemplate();

describe('review', CONCURRENT, () => {
  projectTest('runs only the reviewers that apply and names why others are skipped', async () => {
    const id = await newJob('Review');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });

    const round = await factory('round', id);

    const names = round.reviewers.map(({ name }) => name);
    assert.deepStrictEqual(names, ['security', 'code', 'tests', 'performance', 'clean-code']);
    assert.equal(round.skipped.infra, 'no Terraform or CI/CD files changed');
    assert.equal((await jobOf(id)).reviews['db-schema'], 'skipped');
  });

  projectTest('is not complete while a report is missing or has no verdict', async () => {
    const id = await newJob('Partial');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });
    await report(id, await factory('round', id), {});
    await rm(jobFile(id, 'round-1/review-code.md'));
    await put(jobFile(id, 'round-1/review-tests.md'), 'Looks fine');

    const { isComplete, waitingFor, next } = await factory('verdicts', id);

    assert.equal(isComplete, false);
    assert.deepStrictEqual(Object.keys(waitingFor), ['code', 'tests']);
    assert.equal(next, 'review');
  });

  projectTest('reruns reviewers that asked for changes or newly apply, then stops after a fresh builder', async () => {
    const id = await newJob('Rounds');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });
    await report(id, await factory('round', id), { security: 'CHANGES' });
    const first = await factory('verdicts', id);
    await commit(worktree(id), { '.github/workflows/ci.yml': 'on: push\n' });
    await fails(factory('done', id, '--step', 'build'), /no "## Round 1" section/);
    await appendFile(jobFile(id, 'build.md'), '\n## Round 1\n');
    await factory('done', id, '--step', 'build');

    const second = await factory('round', id);
    await report(id, second, { security: 'CHANGES' });
    const beforeFresh = await factory('verdicts', id);
    const { fix } = await jobOf(id);
    await appendFile(jobFile(id, 'build.md'), '\n## Round 2\n');
    await factory('done', id, '--step', 'build');
    await report(id, await factory('round', id), { security: 'CHANGES' });
    const last = await factory('verdicts', id);

    assert.equal(first.next, 'build');
    assert.deepStrictEqual([beforeFresh.next, fix.isFresh], ['build', true]);
    assert.deepStrictEqual(second.reviewers.map(({ name }) => name), ['security', 'infra']);
    assert.equal(last.stage, 'needs-human');
    assert.equal((await jobOf(id)).passedRound.code, 1);
    assert.equal(await mainHead(), await git(root(), 'merge-base', 'main', `factory/${id}`));
  });

  projectTest('names the latest earlier report of a reviewer, also when it skipped a round', async () => {
    const id = await newJob('Earlier');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });
    const first = await factory('round', id);
    await report(id, first, { security: 'CHANGES' });
    await factory('verdicts', id);
    await appendFile(jobFile(id, 'build.md'), '\n## Round 1\n');
    await factory('done', id, '--step', 'build');
    await report(id, await factory('round', id), { security: 'CHANGES' });
    await factory('verdicts', id);
    await appendFile(jobFile(id, 'build.md'), '\n## Round 2\n');
    await factory('done', id, '--step', 'build');
    const saved = await board();
    saved.jobs.find((job) => job.id === id).needsFullReview = true;
    await put(at('docs/factory/board.json'), JSON.stringify(saved));

    const third = await factory('round', id);

    const earlier = Object.fromEntries(third.reviewers.map(({ name, earlierReport }) => [name, earlierReport]));
    assert.ok(first.reviewers.every(({ earlierReport }) => earlierReport === null));
    assert.equal(earlier.security, jobFile(id, 'round-2/review-security.md'));
    assert.equal(earlier.code, jobFile(id, 'round-1/review-code.md'));
  });

  projectTest('lets the orchestrator add a reviewer or leave one out with a reason', async () => {
    const id = await newJob('Judged');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });

    await fails(factory('round', id, '--exclude', 'performance'), /Say why performance is skipped/);
    const round = await factory('round', id, '--include', 'db-query', '--exclude', 'performance: only a rename');

    const names = round.reviewers.map(({ name }) => name);
    assert.ok(names.includes('db-query') && !names.includes('performance'));
    assert.equal(round.skipped.performance, 'only a rename');
  });

  projectTest('does not let the orchestrator leave out the security review of changed code', async () => {
    const id = await newJob('Unsafe');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });

    await fails(factory('round', id, '--exclude', 'security: only a rename'), /security review cannot be left out/);
  });
});
