import { join, resolve } from 'node:path';
import { FactoryError } from './errors.mjs';
import { readText } from './files.mjs';
import { tryGit } from './git.mjs';

/** Review rounds, retries of a failed step, and merges that go back to the builder. */
export const DEFAULT_LIMITS = Object.freeze({ rounds: 2, retries: 2, merges: 2 });

/**
 * How long a pull request waits for its checks: `graceSeconds` for the first one to appear, and `settleSeconds`
 * for others to appear next to it.
 */
export const DEFAULT_CHECKS = Object.freeze({
  graceSeconds: 60,
  settleSeconds: 20,
  pollSeconds: 10,
  timeoutMinutes: 30,
});
export const DEFAULT_REMOTE = 'origin';

/** Every path the factory uses in a project. */
export function pathsOf(root) {
  const state = join(root, 'docs', 'factory');
  const worktrees = join(root, '.worktrees');
  return {
    root,
    state,
    worktrees,
    board: join(state, 'board.json'),
    project: join(state, 'project.json'),
    backlog: join(state, 'backlog.md'),
    jobs: join(state, 'jobs'),
    boardLock: join(state, '.board.lock'),
    fetchLock: join(state, '.fetch.lock'),
    mergeLock: join(state, '.merge.lock'),
    job: (id) => join(state, 'jobs', id),
    worktree: (id) => join(worktrees, id),
  };
}

/**
 * The main checkout, also when called from inside a worktree.
 * @throws {FactoryError} outside a Git repository
 */
export async function findRoot(cwd) {
  const { code, stdout } = await tryGit(cwd, ['worktree', 'list', '--porcelain']);
  const root = stdout.match(/^worktree (.+)$/m)?.[1];
  if (code !== 0 || !root) {
    throw new FactoryError(`${cwd} is not in a Git repository. Run "git init" and make a first commit.`);
  }
  return resolve(root);
}

function parseProject(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new FactoryError(`docs/factory/project.json is not valid JSON: ${error.message}`);
  }
}

const withDefaults = (project) => ({
  ...project,
  remote: project.remote ?? DEFAULT_REMOTE,
  limits: { ...DEFAULT_LIMITS, ...project.limits },
  checks: { ...DEFAULT_CHECKS, ...project.checks },
});

/**
 * @param {string} cwd
 * @param {string} [session] id of the Claude Code session that runs the factory
 * @returns {Promise<{cwd: string, paths: object, project: object, session: string|undefined}>}
 * @throws {FactoryError} when `init` has not been run
 */
export async function openContext(cwd, session) {
  const paths = pathsOf(await findRoot(cwd));
  const text = await readText(paths.project);
  if (text === null) throw new FactoryError('The factory is not set up here. Run "/forgekit:factory init" first.');
  const project = withDefaults(parseProject(text));
  return { cwd, paths, project, session };
}
