import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  at,
  build,
  commit,
  commitToMain,
  CONCURRENT,
  exists,
  factory,
  git,
  jobFile,
  jobOf,
  newJob,
  passSpec,
  projectTest,
  put,
  read,
  remoteGit,
  root,
  specFor,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

const SPLIT = '# Plan\n\n## Jobs\n\n### J1: One\n\nBlocked by: none\n\n### J2: Two\n\nBlocked by: J1\n';

/** Puts a commit on the remote that the checkout of the person does not have, as a merge on GitHub does. */
async function mergeOnGithub(files) {
  const before = await git(root(), 'rev-parse', 'HEAD');
  await commitToMain(files);
  await git(root(), 'reset', '--hard', before);
  await git(root(), 'update-ref', 'refs/remotes/origin/main', before);
}

const hasFile = (id, name) => exists(join(worktree(id), name));
const branchExists = async (name) => (await git(root(), 'branch', '--list', name)) !== '';

async function finishSpec(id, spec) {
  await put(jobFile(id, 'spec.md'), spec);
  await factory('done', id, '--step', 'spec');
}

async function finishGate(id) {
  await put(jobFile(id, 'spec-decision.md'), 'APPROVE\n\nClear.');
  return factory('done', id, '--step', 'gate');
}

useTemplate();

describe('planning a job', CONCURRENT, () => {
  projectTest('sees code that was merged on GitHub and is not in the main checkout', async () => {
    await mergeOnGithub({ 'src/new.mjs': '' });
    const id = await newJob('Plan');

    await factory('worktree', id);

    assert.deepStrictEqual([await hasFile(id, 'src/new.mjs'), await exists(at('src/new.mjs'))], [true, false]);
  });

  projectTest('installs and tests nothing, and does not count as being built', async () => {
    await factory('configure', '--setup', 'node missing.mjs');
    const id = await newJob('Plan');

    const { baseline } = await factory('worktree', id);

    const { base } = await jobOf(id);
    assert.deepStrictEqual([baseline, base, await exists(jobFile(id, 'logs/setup.log'))], [null, null, false]);
  });

  projectTest('still waits for a job that changes the same files', async () => {
    const first = await newJob('First');
    await passSpec(first, 's1', ['src/a.mjs']);
    const second = await newJob('Second');
    await factory('worktree', second);
    await finishSpec(second, specFor('src/a.mjs'));

    const { stage } = await finishGate(second);

    assert.equal(stage, 'queued');
  });

  projectTest('follows the main branch between two steps, and notes it once', async () => {
    const id = await newJob('Plan');
    await factory('worktree', id);
    await mergeOnGithub({ 'src/new.mjs': '' });

    await factory('worktree', id);
    await factory('worktree', id);

    const status = await read(jobFile(id, 'status.md'));
    assert.ok(await hasFile(id, 'src/new.mjs'));
    assert.equal(status.match(/Worktree moved to the latest origin\/main\./g).length, 1);
  });
});

describe('the build after planning', CONCURRENT, () => {
  projectTest('starts from the latest main branch and tests that', async () => {
    const id = await newJob('Plan');
    await factory('worktree', id);
    await mergeOnGithub({ broken: '' });

    await passSpec(id);

    const { base, baseline } = await jobOf(id);
    assert.deepStrictEqual([base, baseline], [await remoteGit('rev-parse', 'main'), { code: 1 }]);
  });

  projectTest('tests again when main moved before anything was built', async () => {
    const id = await newJob('Plan');
    await passSpec(id);
    await mergeOnGithub({ broken: '' });

    const { baseline } = await factory('worktree', id);

    assert.deepStrictEqual(baseline, { code: 1 });
  });

  projectTest('leaves a branch alone that has commits of its own', async () => {
    const id = await newJob('Plan');
    await passSpec(id);
    await build(id, { 'src/b.mjs': '' });
    const head = await git(worktree(id), 'rev-parse', 'HEAD');
    await mergeOnGithub({ 'src/new.mjs': '' });

    await factory('worktree', id);

    assert.equal(await git(worktree(id), 'rev-parse', 'HEAD'), head);
  });

  projectTest('leaves uncommitted work alone', async () => {
    const id = await newJob('Plan');
    await passSpec(id);
    await put(join(worktree(id), 'src/draft.mjs'), 'draft');
    await mergeOnGithub({ 'src/new.mjs': '' });

    await factory('worktree', id);

    assert.deepStrictEqual([await hasFile(id, 'src/draft.mjs'), await hasFile(id, 'src/new.mjs')], [true, false]);
  });
});

describe('a plan whose jobs are queued', CONCURRENT, () => {
  projectTest('leaves no worktree and no branch', async () => {
    const id = await newJob('Plan');
    await factory('worktree', id);
    await finishSpec(id, SPLIT);
    await finishGate(id);

    const { queued } = await factory('queue', id);

    assert.equal(queued.length, 2);
    assert.deepStrictEqual([await exists(worktree(id)), await branchExists(`factory/${id}`)], [false, false]);
  });

  projectTest('keeps a branch that has commits', async () => {
    const id = await newJob('Plan');
    await factory('worktree', id);
    await commit(worktree(id), { 'src/b.mjs': '' });
    await finishSpec(id, SPLIT);
    await finishGate(id);

    await factory('queue', id);

    assert.deepStrictEqual([await exists(worktree(id)), await branchExists(`factory/${id}`)], [true, true]);
  });
});
