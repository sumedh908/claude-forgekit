import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import {
  approve,
  at,
  board,
  build,
  CONCURRENT,
  exists,
  factory,
  factoryProcess,
  fails,
  jobFile,
  jobOf,
  newJob,
  passReview,
  passSpec,
  projectTest,
  put,
  read,
  specFor,
  useTemplate,
} from './fixture.test.mjs';

useTemplate();

const SHARED = ['src/shared.mjs'];

/** Two jobs that plan the same file. The second one is held after its spec is approved. */
async function conflictingJobs(...options) {
  const [first, second] = [await newJob('First'), await newJob('Second', 's1', ...options)];
  await passSpec(first, 's1', SHARED);
  return { first, second };
}

async function finish(id) {
  await build(id, { 'src/shared.mjs': 'const shared = 1;\n' });
  await passReview(id);
  await approve(id);
  return factory('merge', id);
}

const setProject = async (changes) => {
  const path = at('docs/factory/project.json');
  await put(path, JSON.stringify({ ...JSON.parse(await read(path)), ...changes }));
};

describe('limit of running jobs', CONCURRENT, () => {
  projectTest('starts three jobs of separate sessions and queues the fourth', async () => {
    const titles = ['A', 'B', 'C', 'D'];

    await Promise.all(
      titles.map((title, i) => factoryProcess(`s${i}`, 'new', '--title', title, '--kind', 'feature')),
    );

    const { jobs } = await board();
    assert.deepStrictEqual(jobs.map(({ status }) => status).sort(), ['queued', 'running', 'running', 'running']);
  });

  projectTest('starts nothing while it is reached, and the queued job when a place is free', async () => {
    const ids = [await newJob('A'), await newJob('B'), await newJob('C'), await newJob('D')];
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] Later\n');

    const full = await factory('next');
    await fails(factory('claim', ids[3]), /3 jobs may run at once/);
    await fails(factory('claim', ids[3], '--now'), /3 jobs may run at once/);
    await factory('stop', ids[0], '--reason', 'Which one?');
    const { job } = await factory('next');

    assert.deepStrictEqual([full.job, full.isFull, full.running.length], [null, true, 3]);
    assert.equal(job.id, ids[3]);
  });

  projectTest('queues an approved job when no place is free, and continues it at its step', async () => {
    const id = await newJob('Careful', 's1', '--signoff');
    await put(jobFile(id, 'spec.md'), specFor('src/b.mjs'));
    await factory('done', id, '--step', 'spec');
    const others = [await newJob('A'), await newJob('B'), await newJob('C')];

    const approved = await factory('approve', id);
    await factory('stop', others[0], '--reason', 'Which one?');
    const { job } = await factory('next');

    assert.equal(approved.stage, 'queued');
    assert.deepStrictEqual([job.id, job.next], [id, 'build']);
  });

  projectTest('can be lowered, but not raised above three', async () => {
    await factory('configure', '--parallel', '1');
    await newJob('A');

    assert.equal((await jobOf(await newJob('B'))).stage, 'queued');
    await fails(factory('configure', '--parallel', '4'), /from 1 to 3/);
  });
});

describe('jobs that change the same files', CONCURRENT, () => {
  projectTest('holds the second one and judges its spec again when the first is merged', async () => {
    const { first, second } = await conflictingJobs();

    await passSpec(second, 's1', ['src/']);
    const held = await jobOf(second);
    const early = await factory('next');
    const { outcome } = await finish(first);
    const { job } = await factory('next');

    assert.deepStrictEqual([held.stage, held.owner], ['queued', '']);
    assert.deepStrictEqual(early.waiting, [{ id: second, waitsFor: [{ id: first, files: SHARED }] }]);
    assert.equal(outcome, 'merged');
    assert.deepStrictEqual([job.id, job.next], [second, 'gate']);
    assert.equal(await exists(jobFile(second, 'spec-decision.md')), false);
  });

  projectTest('does not ask the person for the same sign-off twice', async () => {
    const { first, second } = await conflictingJobs('--signoff');
    await put(jobFile(second, 'spec.md'), specFor(...SHARED));
    await factory('done', second, '--step', 'spec');

    const { stage } = await factory('approve', second);
    await finish(first);
    const { job } = await factory('next');

    assert.equal(stage, 'queued');
    assert.deepStrictEqual([job.id, job.next], [second, 'build']);
  });

  projectTest('starts a held job at once only when the person wants that', async () => {
    const { first, second } = await conflictingJobs();
    await passSpec(second, 's1', SHARED);

    await fails(factory('claim', second), new RegExp(`waits for ${first} \\(both change src/shared.mjs\\)`));
    await factory('claim', second, '--now');
    await put(jobFile(second, 'spec-decision.md'), 'APPROVE\n\nClear.');
    const { next, stage } = await factory('done', second, '--step', 'gate');

    assert.deepStrictEqual([next, stage], ['build', 'build']);
  });

  projectTest('lets jobs with other files, or only ignored ones in common, run together', async () => {
    await setProject({ parallel: { ignore: ['CHANGELOG.md'] } });
    const [first, second] = [await newJob('First'), await newJob('Second')];

    await passSpec(first, 's1', ['src/a.mjs', 'CHANGELOG.md']);
    await passSpec(second, 's1', ['src/b.mjs', 'CHANGELOG.md']);

    assert.deepStrictEqual([(await jobOf(first)).stage, (await jobOf(second)).stage], ['build', 'build']);
  });

  projectTest('knows the files that were really changed after the build', async () => {
    const id = await newJob('Other');
    await passSpec(id, 's1', ['src/planned.mjs']);

    await build(id, { 'src/real.mjs': 'const real = 1;\n' });

    assert.deepStrictEqual((await jobOf(id)).touches, ['src/real.mjs']);
  });

  projectTest('needs the files in the spec', async () => {
    const id = await newJob('Vague');
    await put(jobFile(id, 'spec.md'), '# Spec');

    await fails(factory('done', id, '--step', 'spec'), /needs a "## Files likely to change" section/);
  });

  projectTest('does not start a planned job whose files are taken', async () => {
    const { first, second } = await conflictingJobs();
    await put(jobFile(second, 'spec.md'), '## Jobs\n\n### J1: A\n\nFiles: `src/shared.mjs`\n\n### J2: B\n');
    await factory('done', second, '--step', 'spec');
    await put(jobFile(second, 'spec-decision.md'), 'APPROVE\n\nFine.');
    await factory('done', second, '--step', 'gate');
    const { queued } = await factory('queue', second);

    const { job } = await factory('next', '--queued');

    assert.equal((await jobOf(first)).stage, 'build');
    assert.equal(job.id, queued[1]);
  });
});
