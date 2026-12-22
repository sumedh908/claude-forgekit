// Shared by the factory script's tests. It is named like a test so that the installer leaves it out.

import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { run } from './factory.mjs';

const exec = promisify(execFile);
const SCRIPT = fileURLToPath(new URL('./factory.mjs', import.meta.url));
// Passes unless a file named `broken` exists, or both `a.flag` and `b.flag` do
const CHECK = `import { existsSync as has } from 'node:fs';
process.exit(has('broken') || (has('a.flag') && has('b.flag')) ? 1 : 0);
`;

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

export async function newJob(title, session = 's1', ...options) {
  const { job } = await factoryAs(session, 'new', '--title', title, '--kind', 'feature', ...options);
  await put(jobFile(job.id, 'request.md'), title);
  return job.id;
}

export async function passSpec(id, session = 's1') {
  await put(jobFile(id, 'spec.md'), '# Spec');
  await factoryAs(session, 'done', id, '--step', 'spec');
  await put(jobFile(id, 'spec-decision.md'), 'APPROVE\n\nClear.');
  await factoryAs(session, 'done', id, '--step', 'gate');
  await factoryAs(session, 'worktree', id);
}

export async function build(id, files, session = 's1') {
  await commit(worktree(id), files);
  await put(jobFile(id, 'build.md'), '# Build\n');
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
  await put(jobFile(id, 'decision.md'), 'APPROVE\n\nAll criteria checked.');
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

const makeFolder = async (name) => realpath(await mkdtemp(join(tmpdir(), name)));

/** A repository with the factory set up. Copying it is much faster than running git for each test. */
async function fillTemplate() {
  await git(root(), 'init', '-b', 'main');
  await git(root(), 'config', 'user.email', 'test@example.com');
  await git(root(), 'config', 'user.name', 'Test');
  await git(root(), 'config', 'core.autocrlf', 'false');
  await commit(root(), { 'check.mjs': CHECK, 'src/a.mjs': 'const a = 1;\n' }, 'first');
  await factory('init');
  await factory('configure', '--main', 'main', '--test', 'node check.mjs');
}

const remove = (path) => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** Call once per file, before the tests. */
export function useTemplate() {
  before(async () => {
    template = await makeFolder('forgekit template-');
    await projects.run(template, fillTemplate);
  });
  after(() => remove(template));
}

/** A test with a project of its own, so that tests can run at the same time. */
export function projectTest(name, body) {
  it(name, async () => {
    const project = await makeFolder('forgekit factory-');
    try {
      await cp(template, project, { recursive: true });
      await projects.run(project, body);
    } finally {
      await remove(project);
    }
  });
}
