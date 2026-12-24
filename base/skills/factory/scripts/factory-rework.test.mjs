import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  approve,
  build,
  CONCURRENT,
  exists,
  factory,
  git,
  github,
  jobFile,
  newJob,
  passReview,
  passSpec,
  projectTest,
  put,
  read,
  readyJob,
  root,
  setGithub,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

useTemplate();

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
