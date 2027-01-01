import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import {
  board,
  CONCURRENT,
  factory,
  fails,
  jobFile,
  projectTest,
  put,
  read,
  useTemplate,
} from './fixture.test.mjs';

const ID = '001-app';
const SPEC = '# App\n\n## Jobs\n\n### J1: Set up\n\nBlocked by: none\n';
const REBUILD = 'REBUILD\n\nTwo parts own the orders.\n';

const finish = (step) => factory('done', ID, '--step', step);

async function writeAndFinish(step, file, text) {
  await put(jobFile(ID, file), text);
  return finish(step);
}

async function sentBack() {
  await writeAndFinish('design', 'design.md', '# Design');
  await writeAndFinish('spec', 'spec.md', SPEC);
  return writeAndFinish('gate', 'spec-decision.md', REBUILD);
}

/** Makes the job look like one that a version without the design step planned. */
async function forgetDesign() {
  const saved = await board();
  saved.jobs[0].completed = saved.jobs[0].completed.filter((step) => step !== 'design');
  await put(jobFile('..', 'board.json'), JSON.stringify(saved));
  await rm(jobFile(ID, 'design.md'));
}

useTemplate(() => factory('new', '--title', 'App', '--kind', 'product'));

describe('the design of a product', CONCURRENT, () => {
  projectTest('comes before the spec and shows in the status', async () => {
    const status = await read(jobFile(ID, 'status.md'));
    await fails(finish('spec'), /is not at the spec step. Its next step is design/);
    await fails(finish('design'), /design\.md is missing or empty/);

    const { next, stage, job } = await writeAndFinish('design', 'design.md', '# Design');

    assert.match(status, /The architect designs the product/);
    assert.match(await read(jobFile(ID, 'status.md')), /Design written\./);
    assert.deepStrictEqual([next, stage, job.completed], ['spec', 'spec', ['design']]);
  });

  projectTest('is not a step of a feature', async () => {
    const { job } = await factory('new', '--title', 'Small', '--kind', 'feature');

    assert.equal(job.next, 'spec');
  });

  projectTest('is made again when the gate sends the plan back', async () => {
    const { next, job } = await sentBack();

    assert.deepStrictEqual([next, job.completed, job.fix.kind], ['design', [], 'spec']);
    assert.equal(await read(job.fix.earlierDesign), '# Design');
    await fails(finish('design'), /design\.md is missing or empty/);
  });

  projectTest('may change alone after the gate, but the design or the spec has to', async () => {
    await sentBack();
    await writeAndFinish('design', 'design.md', '# Design');
    await fails(writeAndFinish('spec', 'spec.md', SPEC), /spec\.md is the same as before/);

    const { job } = await factory('claim', ID);
    await put(jobFile(ID, 'design.md'), '# Design 2');
    const { next } = await finish('spec');

    assert.equal(job.next, 'spec');
    assert.equal(next, 'gate');
  });

  projectTest('is made again after a rework', async () => {
    await writeAndFinish('design', 'design.md', '# Design');

    const { next } = await factory('rework', ID, '--note', 'smaller');

    assert.equal(next, 'design');
    assert.equal(await read(jobFile(ID, 'attempt-1/design.md')), '# Design');
  });

  projectTest('is not asked for in a product that an earlier version has planned', async () => {
    await writeAndFinish('design', 'design.md', '# Design');
    await writeAndFinish('spec', 'spec.md', SPEC);
    await forgetDesign();

    const { mismatch, next } = await factory('claim', ID, '--takeover');

    assert.deepStrictEqual([mismatch, next], [null, 'gate']);
  });
});
