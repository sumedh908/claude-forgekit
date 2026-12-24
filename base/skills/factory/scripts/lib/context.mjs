import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { FactoryError } from './errors.mjs';
import { readText, writeIfMissing } from './files.mjs';
import { tryGit } from './git.mjs';

/**
 * Review rounds, retries of a failed step, merges that go back to the builder, times that each gate sends a job
 * back, and fresh builders that get one more round when the review rounds run out.
 */
export const DEFAULT_LIMITS = Object.freeze({ rounds: 2, retries: 2, merges: 2, rebuilds: 2, freshBuilders: 1 });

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
/** What a change may have and still be merged without a person. See risk.mjs. */
export const DEFAULT_RISK = Object.freeze({ paths: [], maxLines: 500 });
/** The most jobs that may run at once in this checkout, whatever the project says. */
export const MAX_PARALLEL = 3;
/** `ignore` holds files and folders that many jobs change, and that must not make them wait for each other. */
export const DEFAULT_PARALLEL = Object.freeze({ max: MAX_PARALLEL, ignore: [] });
/** `low-risk` merges tested changes of low risk. `never` leaves every merge to the person. */
export const AUTO_MERGE = Object.freeze(['low-risk', 'never']);
/** Where jobs run: on this machine as it is, or only inside the project's dev container. */
export const ISOLATION = Object.freeze(['none', 'container']);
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
    shareLock: join(state, '.share.lock'),
    checkout: join(state, 'checkout.json'),
    synced: join(state, '.shared.json'),
    syncedBacklog: join(state, '.shared-backlog.md'),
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

export const withDefaults = (project) => ({
  ...project,
  remote: project.remote ?? DEFAULT_REMOTE,
  autoMerge: project.autoMerge ?? AUTO_MERGE[0],
  isolation: project.isolation ?? ISOLATION[0],
  limits: { ...DEFAULT_LIMITS, ...project.limits },
  checks: { ...DEFAULT_CHECKS, ...project.checks },
  risk: { ...DEFAULT_RISK, ...project.risk },
  parallel: { ...DEFAULT_PARALLEL, ...project.parallel },
});

const isPathList = (paths) => Array.isArray(paths) && paths.every((path) => typeof path === 'string' && path);

export const isParallelMax = (max) => Number.isInteger(max) && max >= 1 && max <= MAX_PARALLEL;

/** Settings that decide what runs and what merges without a person must not be misread. */
function assertPolicy({ autoMerge, isolation, risk, parallel }) {
  const at = 'in docs/factory/project.json';
  if (!AUTO_MERGE.includes(autoMerge)) throw new FactoryError(`"autoMerge" ${at} must be ${AUTO_MERGE.join(' or ')}.`);
  if (!ISOLATION.includes(isolation)) throw new FactoryError(`"isolation" ${at} must be ${ISOLATION.join(' or ')}.`);
  if (!isPathList(risk.paths) || !Number.isInteger(risk.maxLines)) {
    throw new FactoryError(`"risk" ${at} needs "paths" (a list of files and folders) and "maxLines" (a number).`);
  }
  if (!isPathList(parallel.ignore) || !isParallelMax(parallel.max)) {
    throw new FactoryError(
      `"parallel" ${at} needs "max" (1 to ${MAX_PARALLEL}) and "ignore" (a list of files and folders).`,
    );
  }
}

/** Who works here, to tell the jobs of teammates apart. The name is the one in their commits. */
async function readIdentity(paths, project) {
  if (!project.share?.allowed) return {};
  await writeIfMissing(paths.checkout, `${JSON.stringify({ id: randomUUID() })}\n`);
  const { id } = JSON.parse(await readText(paths.checkout));
  const { stdout } = await tryGit(paths.root, ['config', 'user.name']);
  return { checkout: id, person: stdout.trim() };
}

/**
 * @param {string} cwd
 * @param {string} [session] id of the Claude Code session that runs the factory
 * @returns {Promise<{cwd: string, paths: object, project: object, session: string|undefined, news: object}>} `news`
 *   collects what the person has to know about the state that is shared with the team
 * @throws {FactoryError} when `init` has not been run
 */
export async function openContext(cwd, session) {
  const paths = pathsOf(await findRoot(cwd));
  const text = await readText(paths.project);
  if (text === null) throw new FactoryError('The factory is not set up here. Run "/forgekit:factory init" first.');
  const project = withDefaults(parseProject(text));
  assertPolicy(project);
  const identity = await readIdentity(paths, project);
  const news = { problem: null, takenOver: [], ignored: [] };
  return { cwd, paths, project: { ...project, ...identity }, session, news };
}
