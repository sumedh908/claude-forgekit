import { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  at,
  board,
  build,
  CONCURRENT,
  factory,
  fails,
  FILES,
  jobFile,
  jobOf,
  newJob,
  passSpec,
  projectTest,
  put,
  read,
  specFor,
  useTemplate,
} from './fixture.test.mjs';

const ID = '001-job';
const EVALS = 'evals: answers come from a model';
const REBUILD = 'REBUILD\n\nThe rubric cannot be measured.\n';
const PLAN_WITH_JOBS = '# Spec\n\n## Jobs\n\n### J1: Answer questions\n\nBlocked by: none\n\nAnswers.\n';

useTemplate(() => newJob('Job'));

const finishSpec = (id = ID) => factory('done', id, '--step', 'spec');

async function planEvals(plan = '# Evals') {
  await factory('team', ID, '--with', EVALS);
  await put(jobFile(ID, 'spec.md'), specFor('src/b.mjs'));
  await put(jobFile(ID, 'eval-plan.md'), plan);
}

async function judgeSpec(decision) {
  await put(jobFile(ID, 'spec-decision.md'), decision);
  return factory('done', ID, '--step', 'gate');
}

describe('choosing the team', CONCURRENT, () => {
  projectTest('saves who joins and why, and notes it in the timeline', async () => {
    const answer = await factory('team', ID, '--with', EVALS, '--with', 'performance: the request is about speed: p95');

    const team = { evals: 'answers come from a model', performance: 'the request is about speed: p95' };
    assert.deepStrictEqual(answer, { team, needsEvalPlan: true, evalPlan: null });
    assert.deepStrictEqual((await jobOf(ID)).team, team);
    assert.match(await read(jobFile(ID, 'status.md')), /Team: evals \(answers come from a model\)/);
  });

  projectTest('replaces the earlier team, also with an empty one', async () => {
    await factory('team', ID, '--with', EVALS);

    assert.deepStrictEqual((await factory('team', ID)).team, {});
  });

  projectTest('refuses an unknown reviewer and a member without a reason', async () => {
    await fails(factory('team', ID, '--with', 'wizard: magic'), /Unknown reviewer "wizard"/);
    await fails(factory('team', ID, '--with', 'evals'), /Say why evals is on the team/);
  });

  projectTest('refuses a change after the spec step', async () => {
    await passSpec(ID);

    await fails(factory('team', ID, '--with', EVALS), /chosen in the spec step/);
  });

  projectTest('starts again without a team after a rework', async () => {
    await planEvals();
    await finishSpec();

    const { job } = await factory('rework', ID, '--note', 'no AI');

    assert.deepStrictEqual([job.team, job.evalPlan], [{}, null]);
  });
});

describe('the evaluation plan', CONCURRENT, () => {
  projectTest('has to exist before the spec step ends when evals is on the team', async () => {
    await factory('team', ID, '--with', EVALS);
    await put(jobFile(ID, 'spec.md'), specFor('src/b.mjs'));
    await fails(finishSpec(), /eval-plan\.md is missing or empty/);
    await put(jobFile(ID, 'eval-plan.md'), '# Evals');

    const { next, job } = await finishSpec();

    assert.deepStrictEqual([next, job.evalPlan], ['gate', jobFile(ID, 'eval-plan.md')]);
  });

  projectTest('is taken from the plan that a job was queued from', async () => {
    await planEvals();
    await put(jobFile(ID, 'spec.md'), PLAN_WITH_JOBS);
    await finishSpec();
    await judgeSpec('APPROVE\n\nClear.\n');
    const [child] = (await factory('queue', ID)).queued;
    await factory('claim', child);
    await put(jobFile(child, 'spec.md'), specFor('src/b.mjs'));

    const { evalPlan } = await factory('team', child, '--with', EVALS);
    const { job } = await finishSpec(child);

    assert.deepStrictEqual([evalPlan, job.evalPlan], Array(2).fill(jobFile(ID, 'eval-plan.md')));
  });

  projectTest('has to be written again when the gate sends the spec back', async () => {
    await planEvals();
    await finishSpec();

    const { job } = await judgeSpec(REBUILD);

    assert.equal(await read(job.fix.earlierPlan), '# Evals');
    assert.equal(job.evalPlan, null);
    await put(jobFile(ID, 'spec.md'), specFor('src/b.mjs'));
    await fails(finishSpec(), /eval-plan\.md is missing or empty/);
  });

  projectTest('may change alone after the gate, but one of the two has to', async () => {
    await planEvals();
    await finishSpec();
    await judgeSpec(REBUILD);

    await planEvals();
    await fails(finishSpec(), /spec\.md is the same as before/);
    await planEvals('# Evals 2');

    assert.equal((await finishSpec()).next, 'gate');
  });
});

describe('the review of a team', CONCURRENT, () => {
  projectTest('adds the members to the reviewers that the change needs', async () => {
    await factory('team', ID, '--with', 'db-architecture: moves the queries');
    await passSpec(ID);
    await build(ID, FILES);

    const scope = await factory('scope', ID);
    const round = await factory('round', ID);

    const names = ['security', 'code', 'tests', 'performance', 'clean-code', 'db-architecture'];
    assert.deepStrictEqual(round.reviewers.map(({ name }) => name), names);
    assert.deepStrictEqual([scope.applies, scope.team], [names, { 'db-architecture': 'moves the queries' }]);
  });

  projectTest('works for a job that an earlier version of the factory started', async () => {
    await passSpec(ID);
    await build(ID, FILES);
    const [{ team, evalPlan, ...earlier }] = (await board()).jobs;
    await put(at('docs/factory/board.json'), JSON.stringify({ jobs: [earlier] }));

    const { skipped } = await factory('round', ID);

    assert.equal(skipped.evals, 'no code, prompt or evaluation of a language model changed');
  });
});
