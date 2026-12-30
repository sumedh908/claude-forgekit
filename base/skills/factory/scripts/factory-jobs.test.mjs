import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, rm } from 'node:fs/promises';
import {
  at,
  board,
  CONCURRENT,
  exists,
  factory,
  factoryAs,
  factoryProcess,
  fails,
  git,
  jobFile,
  jobOf,
  newJob,
  projectTest,
  put,
  read,
  root,
  specFor,
  useTemplate,
} from './fixture.test.mjs';

useTemplate();

describe('init', CONCURRENT, () => {
  projectTest('leaves the main checkout clean and existing jobs untouched', async () => {
    const id = await newJob('Keep me');

    const second = await factory('init');

    assert.deepStrictEqual(second.created, []);
    assert.equal((await jobOf(id)).title, 'Keep me');
    assert.equal(await git(root(), 'status', '--porcelain'), '');
  });

  projectTest('suggests commands from the project files', async () => {
    await rm(at('docs/factory/project.json'));
    await put(at('package.json'), JSON.stringify({ scripts: { test: 'vitest', dev: 'vite' } }));
    await put(at('package-lock.json'), '{}');

    const { detected } = await factory('init');

    assert.deepStrictEqual(detected, { main: 'main', setup: 'npm ci', test: 'npm test', start: 'npm run dev' });
  });

  projectTest('refuses a session that was started below the main checkout', async () => {
    await fails(factory('init', '--project-dir', at('src')), /Start Claude Code in the main checkout/);
  });

  projectTest('is required before other commands', async () => {
    await rm(at('docs/factory'), { recursive: true });

    await fails(factory('list'), /Run "\/forgekit:factory init" first/);
  });
});

describe('jobs', CONCURRENT, () => {
  projectTest('gives parallel sessions different ids and keeps every entry', async () => {
    const titles = Array.from({ length: 8 }, (_, index) => `Job ${index}`);

    const created = await Promise.all(
      titles.map((title, index) => factoryProcess(`s${index}`, 'new', '--title', title, '--kind', 'feature')),
    );

    assert.equal(new Set(created.map(({ job }) => job.id.slice(0, 3))).size, titles.length);
    assert.equal((await board()).jobs.length, titles.length);
  });

  projectTest('keeps parallel updates of different jobs', async () => {
    const ids = [await newJob('One', 's1'), await newJob('Two', 's2')];
    const notes = Array.from({ length: 5 }, (_, index) => `note ${index}`);

    await Promise.all(
      ids.flatMap((id, index) => notes.map((note) => factoryProcess(`s${index + 1}`, 'note', id, '--note', note))),
    );

    for (const id of ids) {
      const status = await read(jobFile(id, 'status.md'));
      assert.deepStrictEqual(notes.filter((note) => !status.includes(note)), []);
    }
  });

  projectTest('does not reuse the number of a branch that an earlier job left', async () => {
    await git(root(), 'branch', 'factory/041-old');

    assert.equal(await newJob('Next one'), '042-next-one');
  });

  projectTest('copies a requirements document as the request', async () => {
    await put(at('need.md'), 'The need');

    const { job } = await factory('new', '--title', 'Doc', '--kind', 'feature', '--request', 'need.md');

    assert.equal(await read(jobFile(job.id, 'request.md')), 'The need');
  });

  projectTest('gives parallel sessions different backlog items', async () => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] First\n- [ ] Second\n');

    const taken = await Promise.all(['s1', 's2', 's3'].map((session) => factoryProcess(session, 'next')));

    assert.deepStrictEqual(taken.map(({ job }) => job?.title ?? null).sort(), ['First', 'Second', null].sort());
  });

  projectTest('lists what exists when a job is unknown', async () => {
    const id = await newJob('Only one');

    await fails(factory('claim', '999-nope'), new RegExp(`Jobs: ${id}`));
  });

  projectTest('answers a mistake on the command line without a stack trace', async () => {
    await assert.rejects(factoryProcess('s1', 'claim', '999-nope'), ({ code, stderr }) => {
      assert.equal(code, 1);
      assert.match(stderr, /^Factory: There is no job "999-nope"\. Jobs: none yet\.\s*$/);
      return true;
    });
  });
});

describe('product plan', CONCURRENT, () => {
  const SPEC = `# Product\n\n## Jobs\n\n### J1: Set up\n\nBlocked by: none\n\n- [ ] runs\n\n### J2: List\n\nBlocked by: J1\n\n## Notes\n`;

  async function plan(spec) {
    const { job } = await factory('new', '--title', 'App', '--kind', 'product');
    await put(jobFile(job.id, 'design.md'), '# Design');
    await factory('done', job.id, '--step', 'design');
    await put(jobFile(job.id, 'spec.md'), spec);
    await factory('done', job.id, '--step', 'spec');
    await put(jobFile(job.id, 'spec-decision.md'), 'APPROVE\n\nFine.');
    await factory('done', job.id, '--step', 'gate');
    return job.id;
  }

  projectTest('queues the jobs in order and starts only what is not blocked', async () => {
    const id = await plan(SPEC);

    const { queued } = await factory('queue', id);
    const first = await factoryAs('s2', 'next');
    const second = await factoryAs('s3', 'next');

    assert.equal((await jobOf(id)).stage, 'merged');
    assert.equal(first.job.id, queued[0]);
    assert.equal(second.job, null);
    assert.deepStrictEqual(second.waiting, [{ id: queued[1], waitsFor: [{ id: queued[0], files: [] }] }]);
    assert.match(await read(jobFile(queued[0], 'request.md')), /- \[ \] runs/);
  });

  projectTest('starts every unblocked job for one session and leaves the backlog alone', async () => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] Unrelated\n');
    const id = await plan('## Jobs\n\n### J1: A\n\n### J2: B\n\n### J3: C\n\nBlocked by: J1, J2\n');
    const { queued } = await factory('queue', id);

    const taken = [];
    for (let count = 0; count < 3; count++) taken.push(await factory('next', '--queued'));

    assert.deepStrictEqual(taken.map(({ job }) => job?.id ?? null), [queued[0], queued[1], null]);
    assert.equal((await board()).jobs.length, 4);
  });

  projectTest('rejects a job that is blocked by a later one', async () => {
    const id = await plan('### J1: A\n\nBlocked by: J2\n\n### J2: B\n\nBlocked by: none\n');

    await fails(factory('queue', id), /J1 is blocked by J2/);
    assert.equal((await board()).jobs.length, 1);
  });
});

describe('split feature', CONCURRENT, () => {
  const SPEC = `# Export\n\n## Jobs\n\n### J1: Model\n\nBlocked by: none\n\n### J2: Screen\n\nBlocked by: J1\n`;

  async function specDone(id, spec = SPEC) {
    await put(jobFile(id, 'spec.md'), spec);
    return factory('done', id, '--step', 'spec');
  }

  async function approveGate(id) {
    await put(jobFile(id, 'spec-decision.md'), 'APPROVE\n\nFine.');
    return factory('done', id, '--step', 'gate');
  }

  projectTest('queues the jobs of a feature whose spec lists them', async () => {
    const id = await newJob('Export');
    await specDone(id);

    const { next } = await approveGate(id);
    const { queued } = await factory('queue', id);

    assert.equal(next, 'queue');
    assert.equal((await jobOf(id)).stage, 'merged');
    assert.deepStrictEqual((await jobOf(queued[1])).after, [queued[0]]);
    assert.match(await read(jobFile(queued[0], 'request.md')), /Part of the feature in/);
  });

  projectTest('splits after the person signs off the spec', async () => {
    const id = await newJob('Export', 's1', '--signoff');
    await specDone(id);

    const { next } = await factory('approve', id);

    assert.equal(next, 'queue');
  });

  projectTest('builds a feature without a job list as one job', async () => {
    const id = await newJob('Small');
    await specDone(id, specFor('src/b.mjs'));

    const { next } = await approveGate(id);

    assert.equal(next, 'build');
  });

  projectTest('rejects a job list in a bug', async () => {
    const { job } = await factory('new', '--title', 'Crash', '--kind', 'bug');

    await fails(specDone(job.id), /A bug is built as one job/);
  });

  projectTest('does not split a queued job again', async () => {
    const id = await newJob('Export');
    await specDone(id);
    await approveGate(id);
    const { queued } = await factory('queue', id);
    await factory('next');

    await fails(specDone(queued[0]), /A queued job is built as one job/);
  });

  projectTest('rejects a list that cannot be queued when the spec is written', async () => {
    const id = await newJob('Export');

    await fails(specDone(id, '## Jobs\n\n### J1: A\n\nBlocked by: J2\n'), /J1 is blocked by J2/);
  });
});
