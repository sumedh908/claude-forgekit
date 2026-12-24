// Shared by the factory script's tests. It is named like a test so that the installer leaves it out.

import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { run } from './factory.mjs';

process.env.FORGEKIT_GH = fileURLToPath(new URL('./fake-gh.test.mjs', import.meta.url));

const exec = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('./factory.mjs', import.meta.url));
// Passes unless a file named `broken` exists, or both `a.flag` and `b.flag` do
const CHECK = `import { existsSync as has } from 'node:fs';
process.exit(has('broken') || (has('a.flag') && has('b.flag')) ? 1 : 0);
`;

const GITHUB = Object.freeze({
  repository: 'https://github.com/me/app',
  permission: 'ADMIN',
  mergeStateStatus: 'CLEAN',
  checks: [],
  events: [],
  prs: [],
  failedLog: '',
});

// The tests mostly wait for child processes, so a few can run at once
export const CONCURRENT = Object.freeze({ concurrency: 3 });

const projects = new AsyncLocalStorage();
let template;

/** The project of the running test. Its path has a space, on purpose. */
export const root = () => projects.getStore();

export const git = async (cwd, ...args) => (await exec('git', args, { cwd })).stdout.trim();
export const at = (...parts) => join(root(), ...parts);
export const jobFile = (id, name) => at('docs/factory/jobs', id, name);
export const worktree = (id) => at('.worktrees', id);
export const read = (path) => readFile(path, 'utf8');
export const exists = (path) => access(path).then(() => true, () => false);
export const board = async () => JSON.parse(await read(at('docs/factory/board.json')));
export const jobOf = async (id) => (await board()).jobs.find((job) => job.id === id);
export const mainHead = () => git(root(), 'rev-parse', 'main');
export const remoteGit = (...args) => git(at('docs/factory/remote.git'), ...args);
export const remoteHas = (path) => remoteGit('cat-file', '-e', `main:${path}`).then(() => true, () => false);

/** The state of the fake GitHub, see fake-gh.test.mjs. */
export const github = async () => JSON.parse(await read(at('docs/factory/gh.json')));
export const setGithub = async (changes) =>
  put(at('docs/factory/gh.json'), JSON.stringify({ ...(await github()), ...changes }));

export async function put(path, content) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

export const factoryAs = (session, ...args) => run([...args, '--session', session], root());

/** Runs the command line in a process of its own, as separate sessions do. */
export async function factoryProcess(session, ...args) {
  const { stdout } = await exec(process.execPath, [SCRIPT, ...args, '--session', session], { cwd: root() });
  return JSON.parse(stdout);
}

export const factory = (...args) => factoryAs('s1', ...args);

export const fails = (promise, pattern) =>
  assert.rejects(promise, (error) => {
    assert.match(error.message, pattern);
    return true;
  });

export async function commit(cwd, files, message = 'change') {
  for (const [name, content] of Object.entries(files)) await put(join(cwd, name), content);
  await git(cwd, 'add', '-A');
  await git(cwd, 'commit', '-m', message);
}

/** A commit on the main branch that is also on the remote. */
export async function commitToMain(files) {
  await commit(root(), files);
  await git(root(), 'push', 'origin', 'main');
}

export async function newJob(title, session = 's1', ...options) {
  const { job } = await factoryAs(session, 'new', '--title', title, '--kind', 'feature', ...options);
  await put(jobFile(job.id, 'request.md'), title);
  return job.id;
}

/** A spec for a change to these files. */
export const specFor = (...files) =>
  `# Spec\n\n## Files likely to change\n\n${files.map((file) => `- \`${file}\``).join('\n')}\n`;

/** By default each job plans a file of its own, so that jobs do not wait for each other. */
export async function passSpec(id, session = 's1', files = [`src/${id}.mjs`]) {
  await put(jobFile(id, 'spec.md'), specFor(...files));
  await factoryAs(session, 'done', id, '--step', 'spec');
  await put(jobFile(id, 'spec-decision.md'), 'APPROVE\n\nClear.');
  const { stage } = await factoryAs(session, 'done', id, '--step', 'gate');
  if (stage === 'build') await factoryAs(session, 'worktree', id);
}

export async function build(id, files, session = 's1') {
  await commit(worktree(id), files);
  await put(jobFile(id, 'build.md'), '# Build\n');
  await put(jobFile(id, 'pr.md'), 'feat: add it\n\nWhat it does.\n');
  await factoryAs(session, 'done', id, '--step', 'build');
}

export async function report(id, round, verdicts) {
  for (const { name } of round.reviewers) {
    await put(jobFile(id, `round-${round.round}/review-${name}.md`), `VERDICT: ${verdicts[name] ?? 'PASS'}\n`);
  }
}

export async function passReview(id, session = 's1') {
  await report(id, await factoryAs(session, 'round', id), {});
  await factoryAs(session, 'verdicts', id);
}

export async function approve(id, session = 's1') {
  await put(jobFile(id, 'decision.md'), `APPROVE\n\nAll criteria checked.\n${SCENARIOS}`);
  return factoryAs(session, 'done', id, '--step', 'approval');
}

/** A job that is approved and ready to merge. */
export async function readyJob(title, files, session = 's1') {
  const id = await newJob(title, session);
  await passSpec(id, session);
  await build(id, files, session);
  await passReview(id, session);
  await approve(id, session);
  return id;
}

export const FILES = Object.freeze({ 'src/b.mjs': 'const b = 1;\n' });
/** What a final approval has to hold besides its verdict. */
export const SCENARIOS = '\n## Scenarios\n\n- Opened the page: it shows b.\n';
/** The id of the job that `useTemplate(() => readyJob('Ready', FILES))` prepares. */
export const READY = '001-ready';

/** Leaves the prepared job with an open pull request that needs a review on GitHub. */
export async function waitingJob() {
  await setGithub({ mergeStateStatus: 'BLOCKED' });
  await factory('merge', READY);
  return READY;
}

/** Runs the body in a second checkout of the same remote, as a teammate has it. */
export const asTeammate = (clone, body) => projects.run(clone, body);

/** A second checkout that shares the state of the factory. */
export async function cloneProject() {
  const clone = await makeFolder('forgekit teammate-');
  await exec('git', ['clone', '-c', 'core.autocrlf=false', at('docs/factory/remote.git'), clone]);
  await asTeammate(clone, async () => {
    await git(clone, 'config', 'user.email', 'other@example.com');
    await git(clone, 'config', 'user.name', 'Other');
    await factory('init');
    await factory('configure', '--main', 'main', '--test', 'node check.mjs', '--share', 'yes');
  });
  return clone;
}

const makeFolder = async (name) => realpath(await mkdtemp(join(tmpdir(), name)));

/** A repository with the factory set up. Copying it is much faster than running git for each test. */
async function fillTemplate() {
  await git(root(), 'init', '-b', 'main');
  await git(root(), 'config', 'user.email', 'test@example.com');
  await git(root(), 'config', 'user.name', 'Test');
  await git(root(), 'config', 'core.autocrlf', 'false');
  await commit(root(), { 'check.mjs': CHECK, 'src/a.mjs': 'const a = 1;\n' }, 'first');
  await factory('init');
  await exec('git', ['init', '--bare', '-b', 'main', at('docs/factory/remote.git')]);
  await git(root(), 'remote', 'add', 'origin', './docs/factory/remote.git');
  await git(root(), 'push', 'origin', 'main');
  await put(at('docs/factory/gh.json'), JSON.stringify(GITHUB));
  await factory('configure', '--main', 'main', '--test', 'node check.mjs', '--pull-requests', 'yes');
  const project = JSON.parse(await read(at('docs/factory/project.json')));
  const checks = { graceSeconds: 0, settleSeconds: 0, pollSeconds: 0.01, timeoutMinutes: 0.1 };
  await put(at('docs/factory/project.json'), JSON.stringify({ ...project, checks }));
}

export const remove = (path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** Worktrees and the repository refer to each other by full path, which a copy has to correct. */
async function repairWorktrees() {
  const folders = await readdir(at('.worktrees'), { withFileTypes: true });
  const copied = folders.filter((entry) => entry.isDirectory()).map(({ name }) => worktree(name));
  if (copied.length) await git(root(), 'worktree', 'repair', ...copied);
}

/**
 * Call once per file, before the tests.
 * @param {() => Promise<unknown>} [prepare] adds what every test of the file starts from
 */
export function useTemplate(prepare = async () => {}) {
  before(async () => {
    template = await makeFolder('forgekit template-');
    await projects.run(template, async () => {
      await fillTemplate();
      await prepare();
    });
  });
  after(() => remove(template));
}

/** A test with a project of its own, so that tests can run at the same time. */
export function projectTest(name, body) {
  it(name, async () => {
    const project = await makeFolder('forgekit factory-');
    try {
      await cp(template, project, { recursive: true });
      await projects.run(project, async () => {
        await repairWorktrees();
        await body();
      });
    } finally {
      await remove(project);
    }
  });
}
