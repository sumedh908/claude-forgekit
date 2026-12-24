import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import {
  at,
  board,
  build,
  CONCURRENT,
  factory,
  fails,
  FILES,
  jobFile,
  newJob,
  passReview,
  passSpec,
  projectTest,
  put,
  read,
  specFor,
  report,
  useTemplate,
} from './fixture.test.mjs';

const ID = '001-job';

useTemplate(() => newJob('Job'));

const SPEC = specFor('src/b.mjs');
const REBUILD = 'REBUILD\n\nAC2 cannot be checked.\n';

async function judgeSpec(spec, decision) {
  await put(jobFile(ID, 'spec.md'), spec);
  await factory('done', ID, '--step', 'spec');
  await put(jobFile(ID, 'spec-decision.md'), decision);
  return factory('done', ID, '--step', 'gate');
}

async function judgeChange(decision) {
  await put(jobFile(ID, 'decision.md'), decision);
  return factory('done', ID, '--step', 'approval');
}

async function reviewedJob() {
  await passSpec(ID);
  await build(ID, FILES);
  await passReview(ID);
}

async function answerRebuild(number) {
  await appendFile(jobFile(ID, 'build.md'), `\n## Rebuild ${number}\n`);
  await factory('done', ID, '--step', 'build');
  const round = await factory('round', ID);
  await report(ID, round, {});
  await factory('verdicts', ID);
  return round;
}

describe('sent back by the spec gate', CONCURRENT, () => {
  projectTest('returns the spec to its writer with the reason', async () => {
    const { next, stage, job } = await judgeSpec(SPEC, REBUILD);

    assert.deepStrictEqual([next, stage, job.fix.kind], ['spec', 'spec', 'spec']);
    assert.equal(await read(job.fix.detail), REBUILD);
  });

  projectTest('does not accept the same spec again', async () => {
    await judgeSpec(SPEC, REBUILD);
    await put(jobFile(ID, 'spec.md'), `${SPEC}\n`);

    await fails(factory('done', ID, '--step', 'spec'), /spec\.md is the same as before/);
  });

  projectTest('stops for the person after the last time, who can still accept the spec', async () => {
    await judgeSpec(specFor('src/1.mjs'), REBUILD);
    await judgeSpec(specFor('src/2.mjs'), REBUILD);

    const { stage, reason } = await judgeSpec(specFor('src/3.mjs'), REBUILD);
    const approved = await factory('approve', ID);

    assert.equal(stage, 'needs-human');
    assert.equal(reason, 'Sent back 2 times and still not right: AC2 cannot be checked.');
    assert.equal(approved.next, 'build');
  });
});

describe('sent back by the final approval', CONCURRENT, () => {
  projectTest('returns the change to the builder on the same branch and reviews all of it again', async () => {
    await reviewedJob();

    const { next, job } = await judgeChange(REBUILD);
    await fails(factory('done', ID, '--step', 'build'), /no "## Rebuild 1" section/);
    const round = await answerRebuild(1);

    assert.deepStrictEqual([next, job.fix.kind, job.branch], ['build', 'approval', `factory/${ID}`]);
    assert.ok(round.reviewers.map(({ name }) => name).includes('security'));
    await fails(factory('done', ID, '--step', 'approval'), /decision\.md must start with APPROVE/);
  });

  projectTest('stops for the person after the last time', async () => {
    await reviewedJob();
    for (const number of [1, 2]) {
      await judgeChange(REBUILD);
      await answerRebuild(number);
    }

    assert.equal((await judgeChange(REBUILD)).stage, 'needs-human');
    assert.equal((await factory('approve', ID)).next, 'merge');
  });

  projectTest('does not accept an approval that does not say how the change behaved', async () => {
    await reviewedJob();

    await fails(judgeChange('APPROVE\n\nAll tests pass.\n'), /no "## Scenarios" section/);
  });

  projectTest('works for a job that an earlier version of the factory started', async () => {
    await reviewedJob();
    const { jobs } = await board();
    const { steps, rounds, merges, reworks } = jobs[0].attempts;
    const earlier = { ...jobs[0], attempts: { steps, rounds, merges, reworks } };
    await put(at('docs/factory/board.json'), JSON.stringify({ jobs: [earlier] }));

    assert.equal((await judgeChange(REBUILD)).next, 'build');
  });
});
