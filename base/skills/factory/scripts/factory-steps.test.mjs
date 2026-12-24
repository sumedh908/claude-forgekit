import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  at,
  build,
  commit,
  CONCURRENT,
  exists,
  factory,
  factoryAs,
  fails,
  jobFile,
  newJob,
  passSpec,
  projectTest,
  put,
  read,
  readyJob,
  root,
  specFor,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

useTemplate();

describe('spec gate', CONCURRENT, () => {
  projectTest('stops with the question of the approver', async () => {
    const id = await newJob('Vague');
    await put(jobFile(id, 'spec.md'), specFor('src/b.mjs'));
    await factory('done', id, '--step', 'spec');
    await put(jobFile(id, 'spec-decision.md'), 'ESCALATE\n\n## Question\n\nPer user or per key?\n');

    const { stage, reason } = await factory('done', id, '--step', 'gate');

    assert.deepStrictEqual([stage, reason], ['needs-human', 'Per user or per key?']);
  });

  projectTest('waits for the person under --signoff and goes on to the build after approval', async () => {
    const id = await newJob('Careful', 's1', '--signoff');
    await put(jobFile(id, 'spec.md'), specFor('src/b.mjs'));

    const stopped = await factory('done', id, '--step', 'spec');
    const approved = await factory('approve', id);

    assert.equal(stopped.stage, 'needs-human');
    assert.equal(approved.next, 'build');
  });

  projectTest('does not accept a decision without a verdict', async () => {
    const id = await newJob('Odd');
    await put(jobFile(id, 'spec.md'), specFor('src/b.mjs'));
    await factory('done', id, '--step', 'spec');
    await put(jobFile(id, 'spec-decision.md'), 'Looks good');

    await fails(factory('done', id, '--step', 'gate'), /must start with APPROVE, REBUILD or ESCALATE/);
  });
});

describe('build', CONCURRENT, () => {
  projectTest('refuses to finish without a commit or with uncommitted files', async () => {
    const id = await newJob('Build');
    await passSpec(id);
    await put(jobFile(id, 'build.md'), '# Build');

    await fails(factory('done', id, '--step', 'build'), /no commit of its own/);
    await commit(worktree(id), { 'src/b.mjs': 'const b = 1;\n' });
    await put(join(worktree(id), 'left.mjs'), '');

    await fails(factory('done', id, '--step', 'build'), /uncommitted files: \?\? left\.mjs/);
  });

  projectTest('stops after the last retry and starts counting again after approval', async () => {
    const id = await newJob('Flaky');

    const results = [];
    for (let attempt = 0; attempt < 3; attempt++) results.push(await factory('fail', id, '--note', 'no output'));
    const approved = await factory('approve', id);

    assert.deepStrictEqual(results.map(({ canRetry }) => canRetry), [true, true, false]);
    assert.equal(results[2].stage, 'needs-human');
    assert.deepStrictEqual([approved.next, approved.stage], ['spec', 'spec']);
  });

  projectTest('copies ignored files that the project lists for worktrees', async () => {
    await commit(root(), { '.gitignore': '.env\n', '.worktreeinclude': '.env\n' });
    await put(at('.env'), 'A=1');
    const id = await newJob('Env');

    await passSpec(id);

    assert.equal(await read(join(worktree(id), '.env')), 'A=1');
  });
});

describe('ownership and resume', CONCURRENT, () => {
  projectTest('refuses a job that another session runs until the takeover is confirmed', async () => {
    const id = await newJob('Mine', 's1');

    await fails(factoryAs('s2', 'claim', id), /running in session s1/);
    await fails(factoryAs('s2', 'note', id, '--note', 'x'), /belongs to session s1/);
    const taken = await factoryAs('s2', 'claim', id, '--takeover');

    assert.equal(taken.job.owner, 's2');
    assert.match(await read(jobFile(id, 'status.md')), /taken over from session s1/);
  });

  projectTest('repeats a step whose output is gone and records the mismatch', async () => {
    const id = await newJob('Gone');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });
    await rm(jobFile(id, 'build.md'));

    const { next, mismatch } = await factory('claim', id);

    assert.equal(next, 'build');
    assert.match(mismatch.problem, /build\.md is missing/);
  });

  projectTest('recreates a deleted worktree from the job branch', async () => {
    const id = await newJob('Tree');
    await passSpec(id);
    await build(id, { 'src/b.mjs': 'const b = 1;\n' });
    await rm(worktree(id), { recursive: true });

    await factory('worktree', id);

    assert.ok(await exists(join(worktree(id), 'src/b.mjs')));
  });

  projectTest('asks for approval again when the branch changed after it', async () => {
    const id = await readyJob('Changed', { 'src/b.mjs': 'const b = 1;\n' });
    await commit(worktree(id), { 'src/c.mjs': 'const c = 1;\n' });

    await fails(factory('merge', id), /has changed since it was approved/);
    assert.equal((await factory('claim', id)).next, 'approval');
  });
});
