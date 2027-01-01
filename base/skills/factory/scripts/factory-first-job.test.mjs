import { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  board,
  build,
  commitToMain,
  CONCURRENT,
  exists,
  factory,
  fails,
  jobFile,
  newJob,
  passSpec,
  projectTest,
  put,
  read,
  useTemplate,
} from './fixture.test.mjs';

const PRODUCT = '001-app';
const FIRST = '002-set-up';
const SECOND = '003-add-page';
const SPEC = `# App

## Jobs

### J1: Set up

Blocked by: none

### J2: Add page

Blocked by: J1
`;
// Fails until a job adds the file, as `npm ci` does without a lock file
const SETUP = 'node install.mjs';
const PROJECT = Object.freeze({ 'install.mjs': 'process.exit(0);\n' });

async function plan() {
  await factory('configure', '--setup', SETUP);
  await factory('new', '--title', 'App', '--kind', 'product');
  for (const [step, file, text] of [
    ['design', 'design.md', '# Design'],
    ['spec', 'spec.md', SPEC],
    ['gate', 'spec-decision.md', 'APPROVE\n\nClear.'],
  ]) {
    await put(jobFile(PRODUCT, file), text);
    await factory('done', PRODUCT, '--step', step);
  }
  await factory('queue', PRODUCT);
}

/** Changes the saved job, for states that take many steps to reach. */
async function changeJob(id, changes) {
  const saved = await board();
  Object.assign(saved.jobs.find((job) => job.id === id), changes);
  await put(jobFile('..', 'board.json'), JSON.stringify(saved));
}

useTemplate(plan);

describe('the first job of a product', CONCURRENT, () => {
  projectTest('starts although the project cannot be set up yet', async () => {
    await factory('next', '--queued');
    await passSpec(FIRST);

    const { baseline } = await factory('worktree', FIRST);

    assert.deepStrictEqual(baseline, { code: 0, isBeforeProject: true });
    assert.match(await read(jobFile(FIRST, 'status.md')), /Every failing test counts as new/);
  });

  projectTest('keeps that baseline once the project exists', async () => {
    await factory('next', '--queued');
    await passSpec(FIRST);
    await build(FIRST, { ...PROJECT, broken: '' });

    const { baseline } = await factory('worktree', FIRST);

    assert.deepStrictEqual(baseline, { code: 0, isBeforeProject: true });
    assert.equal(await exists(jobFile(FIRST, 'logs/baseline.log')), false);
  });

  projectTest('stops when the setup still fails after the build', async () => {
    await factory('next', '--queued');
    await passSpec(FIRST);
    await build(FIRST, { 'src/a.mjs': '' });

    await fails(factory('worktree', FIRST), /The setup command failed/);
  });
});

describe('a failing setup', CONCURRENT, () => {
  projectTest('stops a job that is not part of a product', async () => {
    const id = await newJob('Small');

    await fails(passSpec(id), /The setup command failed/);
  });

  projectTest('stops a later job of the product', async () => {
    await changeJob(FIRST, { stage: 'merged', status: 'done' });
    await factory('next', '--queued');

    await fails(passSpec(SECOND), /The setup command failed/);
  });

  projectTest('is not assumed when the setup works', async () => {
    await commitToMain(PROJECT);
    await factory('next', '--queued');
    await passSpec(FIRST);

    const { baseline } = await factory('worktree', FIRST);

    assert.deepStrictEqual(baseline, { code: 0 });
  });
});
