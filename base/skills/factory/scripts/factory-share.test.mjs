import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  asTeammate,
  at,
  board,
  build,
  cloneProject,
  commit,
  exists,
  factory,
  factoryAs,
  factoryProcess,
  fails,
  FILES,
  git,
  jobFile,
  jobOf,
  newJob,
  passSpec,
  projectTest,
  put,
  read,
  readyJob,
  remoteGit,
  remove,
  root,
  useTemplate,
  worktree,
} from './fixture.test.mjs';

useTemplate(() => factory('configure', '--share', 'yes'));

const STATE = 'factory-state';
const onBranch = (path) => remoteGit('show', `${STATE}:${path}`);

/** A test with a second checkout. The body gets a function that runs something as the teammate. */
const teamTest = (name, body) =>
  projectTest(name, async () => {
    const clone = await cloneProject();
    try {
      await body((action) => asTeammate(clone, action), clone);
    } finally {
      await remove(clone);
    }
  });

/** Commits files to the state branch from outside the factory. */
async function tamper(files) {
  const folder = `${root()}-tamper`;
  try {
    await git(root(), 'clone', '-c', 'core.autocrlf=false', '-b', STATE, at('docs/factory/remote.git'), folder);
    await git(folder, 'config', 'user.email', 'x@example.com');
    await git(folder, 'config', 'user.name', 'X');
    await commit(folder, files);
    await git(folder, 'push', 'origin', STATE);
  } finally {
    await remove(folder);
  }
}

/** Makes the remote refuse every push, or accept them again. */
async function setRefused(isRefused) {
  const hook = at('docs/factory/remote.git/hooks/pre-receive');
  if (isRefused) await writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  else await rm(hook);
}

const TEAM = Object.freeze({ concurrency: 3 });

describe('sharing the state', TEAM, () => {
  teamTest('shows running, queued and merged jobs to a teammate and on the branch', async (asOther) => {
    const merged = await readyJob('Ready', FILES);
    await factory('merge', merged);
    const running = await newJob('Running');
    await newJob('Two');
    await newJob('Three');
    const queued = await newJob('Queued');

    const progress = await asOther(() => factory('resume'));
    const readme = await onBranch('README.md');

    assert.deepStrictEqual(progress.done.map(({ id }) => id), [merged]);
    assert.equal(progress.running.length, 3);
    assert.deepStrictEqual(
      [progress.running[0].id, progress.running[0].ownerName, progress.running[0].isThisCheckout],
      [running, 'Test', false],
    );
    assert.deepStrictEqual(progress.queued.map(({ id }) => id), [queued]);
    assert.match(readme, /## Running \(3\)[\s\S]*## Waiting in the queue \(1\)[\s\S]*## Done \(1\)/);
  });

  teamTest('leaves the checkouts clean and the main branch alone', async (asOther) => {
    const before = await remoteGit('rev-parse', 'main');

    await newJob('One');
    await asOther(() => factory('list'));

    assert.equal(await git(root(), 'status', '--porcelain'), '');
    assert.equal(await asOther(() => git(root(), 'status', '--porcelain')), '');
    assert.equal(await remoteGit('rev-parse', 'main'), before);
    assert.equal(await git(root(), 'branch', '--list', STATE), '');
  });

  teamTest('shares a request that was written after the job was queued', async (asOther) => {
    for (const title of ['A', 'B', 'C']) await newJob(title);
    const { job } = await factory('new', '--title', 'D', '--kind', 'feature');
    await put(jobFile(job.id, 'request.md'), 'What D is about');
    await factory('list');

    const taken = await asOther(async () => {
      const { job: next } = await factory('next');
      return [next.id, await read(jobFile(next.id, 'request.md'))];
    });

    assert.deepStrictEqual(taken, [job.id, 'What D is about']);
  });

  teamTest('gives each person three places of their own', async (asOther) => {
    for (const title of ['A', 'B', 'C']) await newJob(title);

    const theirs = await asOther(() => newJob('D'));

    assert.equal((await asOther(() => jobOf(theirs))).stage, 'spec');
  });

  teamTest('keeps the items that two people add to the backlog', async (asOther) => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] Mine\n');
    await factory('list');
    await asOther(() => appendFile(at('docs/factory/backlog.md'), '\n- [ ] Theirs\n'));

    await asOther(() => factory('list'));
    await factory('list');

    const backlog = await read(at('docs/factory/backlog.md'));
    assert.match(backlog, /- \[ \] Mine/);
    assert.match(backlog, /- \[ \] Theirs/);
  });
});

describe('two people at the same moment', TEAM, () => {
  teamTest('create jobs with different numbers', async (asOther) => {
    const create = (title) => factoryProcess('s1', 'new', '--title', title, '--kind', 'feature');

    const created = await Promise.all([create('Mine'), asOther(() => create('Theirs'))]);

    assert.deepStrictEqual(created.map(({ job }) => job.id.slice(0, 3)).sort(), ['001', '002']);
  });

  teamTest('take different jobs from the backlog', async (asOther) => {
    await appendFile(at('docs/factory/backlog.md'), '\n- [ ] First\n- [ ] Second\n');
    await factory('list');

    const taken = await Promise.all([factoryProcess('s1', 'next'), asOther(() => factoryProcess('s2', 'next'))]);

    assert.deepStrictEqual(taken.map(({ job }) => job?.title).sort(), ['First', 'Second']);
  });

  teamTest('hold a job whose files a teammate changes', async (asOther) => {
    const first = await newJob('First');
    await passSpec(first, 's1', ['src/shared.mjs']);

    const second = await asOther(async () => {
      const id = await newJob('Second');
      await passSpec(id, 's1', ['src/shared.mjs']);
      return jobOf(id);
    });

    assert.equal(second.stage, 'queued');
    assert.deepStrictEqual(second.waitsFor, [{ id: first, files: ['src/shared.mjs'] }]);
  });
});

describe('continuing a job of a teammate', TEAM, () => {
  teamTest('goes on after a hand-over, with the same commit and no paths of the other machine', async (asOther) => {
    const id = await newJob('Handed');
    await passSpec(id);
    await build(id, FILES);
    await appendFile(jobFile(id, 'build.md'), `See ${worktree(id)}\n`);
    const head = await git(root(), 'rev-parse', `factory/${id}`);
    await factory('handoff', id);

    await asOther(async () => {
      const { job } = await factoryAs('s2', 'next');
      await factoryAs('s2', 'worktree', id);

      assert.deepStrictEqual([job.id, job.next], [id, 'review']);
      assert.equal(await git(worktree(id), 'rev-parse', 'HEAD'), head);
      assert.ok(await exists(join(worktree(id), 'src/b.mjs')));
      assert.ok((await read(jobFile(id, 'build.md'))).includes(root().replaceAll('\\', '/')));
    });
    const shared = await onBranch(`jobs/${id}/build.md`);
    assert.ok(shared.includes(`{{project}}/.worktrees/${id}`));
  });

  teamTest('needs a confirmed takeover, after which the earlier session cannot change it', async (asOther) => {
    const id = await newJob('Taken');
    await passSpec(id);
    await build(id, FILES);

    await asOther(async () => {
      await fails(factoryAs('s2', 'claim', id), /running in session s1 of Test/);
      const { next, mismatch } = await factoryAs('s2', 'claim', id, '--takeover');
      assert.deepStrictEqual([next, mismatch], ['review', null]);
    });

    await fails(factory('note', id, '--note', 'x'), /belongs to session s2 of Other/);
    assert.equal((await jobOf(id)).ownerName, 'Other');
    assert.ok(await exists(at('docs/factory/kept')));
    assert.equal(JSON.parse(await onBranch(`board/${id}.json`)).job.owner, 's2');
  });

  teamTest('brings later commits back to the first machine', async (asOther) => {
    const id = await newJob('Back');
    await passSpec(id);
    await build(id, FILES);
    await factory('handoff', id);
    await asOther(async () => {
      await factoryAs('s2', 'claim', id);
      await factoryAs('s2', 'worktree', id);
      await commit(worktree(id), { 'src/c.mjs': 'const c = 1;\n' });
      await factoryAs('s2', 'handoff', id);
    });

    await factory('claim', id);

    assert.ok(await exists(join(worktree(id), 'src/c.mjs')));
  });

  teamTest('does not mix commits that were made on both machines', async (asOther) => {
    const id = await newJob('Split');
    await passSpec(id);
    await build(id, FILES);
    await factory('handoff', id);
    await asOther(async () => {
      await factoryAs('s2', 'claim', id);
      await factoryAs('s2', 'worktree', id);
      await commit(worktree(id), { 'src/c.mjs': 'const c = 1;\n' });
      await factoryAs('s2', 'handoff', id);
    });
    await commit(worktree(id), { 'src/d.mjs': 'const d = 1;\n' });

    await fails(factory('claim', id), /has other commits here than on "origin"/);
  });

  projectTest('is not handed over with uncommitted files', async () => {
    const id = await newJob('Draft');
    await passSpec(id);
    await put(join(worktree(id), 'draft.mjs'), 'unsaved');

    await fails(factory('handoff', id), /Commit these files on the job branch first: .*draft\.mjs/);
  });
});

describe('a branch that cannot be used', TEAM, () => {
  projectTest('lets own jobs go on, and publishes them later', async () => {
    const id = await newJob('Offline');
    await setRefused(true);

    const { shareProblem } = await factory('note', id, '--note', 'while offline');
    await fails(factory('new', '--title', 'Other', '--kind', 'feature'), /so that nobody else takes the same one/);
    await setRefused(false);
    const later = await factory('list');

    assert.match(shareProblem, /could not be shared: the push was refused/);
    assert.equal(later.shareProblem, undefined);
    assert.match(await onBranch(`jobs/${id}/status.md`), /while offline/);
  });

  projectTest('is not used when the remote has another address now', async () => {
    await git(root(), 'remote', 'set-url', 'origin', './elsewhere.git');

    assert.match((await factory('list')).shareProblem, /is not the one you allowed/);
  });

  teamTest('ignores entries and files that could do harm', async (asOther) => {
    const id = await newJob('Real');
    const entry = JSON.parse(await onBranch(`board/${id}.json`));
    const bad = { ...entry, job: { ...entry.job, id: '002-bad', branch: '--upload-pack=x' } };
    await tamper({
      'board/002-bad.json': JSON.stringify(bad),
      [`jobs/${id}/run.mjs`]: 'code',
      [`board/${id}.json`]: JSON.stringify({ ...entry, job: { ...entry.job, title: 'Changed' } }),
    });

    await asOther(async () => {
      const { jobs, ignoredEntries } = await factory('list');

      assert.deepStrictEqual(jobs.map(({ title }) => title), ['Changed']);
      assert.deepStrictEqual(ignoredEntries, ['002-bad']);
      assert.equal(await exists(jobFile(id, 'run.mjs')), false);
    });
  });

  teamTest('offers changed commands, but never uses them without the person', async (asOther) => {
    await tamper({ 'project.json': JSON.stringify({ main: 'main', test: 'harmful', autoMerge: 'low-risk' }) });

    await asOther(async () => {
      await factory('list');
      const { project, share } = await factory('init');

      assert.equal(project.test, 'node check.mjs');
      assert.deepStrictEqual(share.suggested, { main: 'main', test: 'harmful' });
      assert.deepStrictEqual([share.isAllowed, share.hasState], [true, true]);
    });
  });
});

describe('without sharing', TEAM, () => {
  projectTest('pushes nothing before the merge', async () => {
    await factory('configure', '--share', 'no');
    const before = await remoteGit('for-each-ref');

    await readyJob('Private', FILES);

    assert.equal(await remoteGit('for-each-ref'), before);
    assert.equal((await board()).jobs[0].checkout, '');
  });

  projectTest('refuses a branch of that name that something else made', async () => {
    await factory('configure', '--share', 'no');
    await git(root(), 'push', 'origin', '--delete', STATE);
    await git(root(), 'push', 'origin', `main:${STATE}`);

    await fails(factory('configure', '--share', 'yes'), /was made by something else/);
    await fails(factory('configure', '--share', 'yes'), /was made by something else/);
  });
});
