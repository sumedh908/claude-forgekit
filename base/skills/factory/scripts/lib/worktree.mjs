import { copyFile, mkdir, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { findJob, readBoard, updateJob } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { commitOf, git, gitList, isAncestor, tryGit } from './git.mjs';
import { baseRefOf, fetchBase, fetchJobBranch } from './remote.mjs';
import { runProjectCommand } from './shell.mjs';
import { oneLine } from './status.mjs';

const INCLUDE_FILE = '.worktreeinclude';
const PLANNING_STEPS = Object.freeze(['design', 'spec', 'gate']);

const isFolder = async (path) => Boolean((await stat(path).catch(() => null))?.isDirectory());

/** @returns {Promise<string[]>} uncommitted files in a checkout, untracked ones included */
export async function uncommittedFiles(checkout) {
  const { code, stdout } = await tryGit(checkout, ['status', '--porcelain', '-z']);
  return code === 0 ? stdout.split('\0').filter(Boolean) : [];
}

/** Whether git knows the folder as a worktree on this branch. */
async function isWorktreeOn(path, branch) {
  if (!(await isFolder(path))) return false;
  const top = await tryGit(path, ['rev-parse', '--show-toplevel']);
  const head = await tryGit(path, ['symbolic-ref', '--short', 'HEAD']);
  return relative(top.stdout.trim(), path) === '' && head.stdout.trim() === branch;
}

/** Copies the git-ignored files that the project lists in `.worktreeinclude`, as Claude Code's own worktrees do. */
async function copyIncludedFiles(root, worktree) {
  if (!(await stat(join(root, INCLUDE_FILE)).catch(() => null))) return;
  const listed = await gitList(root, ['ls-files', '-z', '-o', '-i', `--exclude-from=${INCLUDE_FILE}`]);
  const candidates = listed.filter((file) => !/^(\.worktrees|docs\/factory)\//.test(file));
  if (!candidates.length) return;
  const { stdout } = await tryGit(root, ['check-ignore', '-z', '--stdin'], { input: candidates.join('\0') });
  for (const file of stdout.split('\0').filter(Boolean)) {
    await mkdir(dirname(join(worktree, file)), { recursive: true });
    await copyFile(join(root, file), join(worktree, file));
  }
}

/** Removes a finished job's worktree, unless it has uncommitted files. Returns what to tell the person. */
export async function removeWorktree(paths, id) {
  const path = paths.worktree(id);
  if (!(await isFolder(path))) return 'The worktree was already gone.';
  if ((await uncommittedFiles(path)).length) return `The worktree has uncommitted files and is kept: ${path}`;
  const { code, stderr } = await tryGit(paths.root, ['worktree', 'remove', path]);
  return code === 0 ? 'Worktree removed.' : `The worktree could not be removed (${oneLine(stderr)}): ${path}`;
}

/** Warns about commits that a job does not contain because they are only on this machine. */
async function describeUnpushed({ paths, project }, base) {
  if (base === project.main || !(await commitOf(paths.root, project.main))) return [];
  const count = Number(await git(paths.root, ['rev-list', '--count', `${base}..${project.main}`]));
  return count ? [`This job does not contain ${count} commits of local ${project.main} that are not in ${base}.`] : [];
}

/** @returns {Promise<string[]>} notes for the timeline */
async function addWorktree(context, job) {
  const { paths, project } = context;
  const path = paths.worktree(job.id);
  if (await isFolder(path)) {
    throw new FactoryError(`${path} exists but is not the worktree of ${job.branch}. Move it away.`);
  }
  await git(paths.root, ['worktree', 'prune']);
  if (await commitOf(paths.root, job.branch)) {
    await git(paths.root, ['worktree', 'add', path, job.branch]);
    return ['Worktree recreated from the job branch.'];
  }
  const problem = await fetchBase(context);
  const base = await baseRefOf(context);
  if (!(await commitOf(paths.root, base))) {
    throw new FactoryError(`The main branch "${project.main}" has no commit yet. Make a first commit.`);
  }
  await git(paths.root, ['worktree', 'add', '--no-track', '-b', job.branch, path, base]);
  return [
    `Worktree created on ${job.branch} from ${base}.`,
    ...(problem ? [`${base} may be out of date: ${problem}.`] : []),
    ...(await describeUnpushed(context, base)),
  ];
}

/**
 * Moves a worktree in which nothing was built yet to the latest main branch, which may have changed while the job
 * was planned or waited.
 * @returns {Promise<string[]>} a note for the timeline when it moved
 */
async function followMain(context, job) {
  const { paths } = context;
  const cwd = paths.worktree(job.id);
  await fetchBase(context);
  const base = await baseRefOf(context);
  const [head, latest] = await Promise.all([commitOf(paths.root, job.branch), commitOf(paths.root, base)]);
  const isUntouched = !job.pr && !job.completed.includes('build') && (await isAncestor(paths.root, head, latest));
  if (head === latest || !isUntouched || (await uncommittedFiles(cwd)).length) return [];
  await git(cwd, ['merge', '--ff-only', latest]);
  return [`Worktree moved to the latest ${base}.`];
}

/** Removes the worktree and the branch of a plan whose jobs are queued. Nothing was built there. */
export async function discardPlanWorktree(context, job) {
  const { paths } = context;
  const head = await commitOf(paths.root, job.branch);
  if (!head || !(await isAncestor(paths.root, head, await baseRefOf(context)))) return;
  await removeWorktree(paths, job.id);
  // Git refuses this while a worktree with uncommitted files still uses the branch
  await tryGit(paths.root, ['branch', '-D', job.branch]);
}

/** Whether the job still has to create the project: it is part of a product of which nothing is built or merged. */
async function isBeforeProject(paths, job, base) {
  if (!job.parent || (await git(paths.worktree(job.id), ['rev-parse', 'HEAD'])) !== base) return false;
  const { jobs } = await readBoard(paths);
  return !jobs.some(({ parent, stage }) => parent === job.parent && stage === 'merged');
}

async function prepare({ paths, project }, job, base) {
  const cwd = paths.worktree(job.id);
  const log = (name) => join(paths.job(job.id), 'logs', `${name}.log`);
  await copyIncludedFiles(paths.root, cwd);
  if (project.setup) {
    const code = await runProjectCommand(project.setup, { cwd, log: log('setup') });
    // No test could fail before, so a failing test of this job is never taken for an old one
    if (code !== 0 && (await isBeforeProject(paths, job, base))) return { code: 0, isBeforeProject: true };
    if (code !== 0) throw new FactoryError(`The setup command failed with exit code ${code}. See ${log('setup')}.`);
  }
  if (job.baseline || !project.test) return job.baseline;
  return { code: await runProjectCommand(project.test, { cwd, log: log('baseline') }) };
}

function describeBaseline({ code, isBeforeProject: isNew }) {
  if (isNew) return 'The project cannot be set up yet, because this job creates it. Every failing test counts as new.';
  return `Tests ${code === 0 ? 'pass' : 'already fail'} before the change.`;
}

/**
 * Makes a job's worktree ready: creates, reuses or recreates it. While the job is planned, it only shows the code of
 * the latest main branch. From the build on, it also installs what the project needs and records whether the tests
 * passed before the change.
 */
export async function ensureWorktree(context, id) {
  const { paths } = context;
  const job = findJob(await readBoard(paths), id);
  await updateJob(context, id, () => []);
  await fetchJobBranch(context, job);
  const isReady = await isWorktreeOn(paths.worktree(id), job.branch);
  const added = isReady ? [] : await addWorktree(context, job);
  const moved = await followMain(context, job);
  const base = await git(paths.root, ['merge-base', await baseRefOf(context), job.branch]);
  const location = { worktree: paths.worktree(id), branch: job.branch, base };
  if (PLANNING_STEPS.includes(job.next)) {
    const notes = [...added, ...moved];
    // A recorded base would mean that the job is being built, so it is not saved yet
    if (notes.length) await updateJob(context, id, () => notes);
    return { ...location, baseline: null, notes };
  }
  const notes = [...(isReady ? ['Worktree reused.'] : added), ...moved];
  const known = moved.length ? null : job.baseline;
  const baseline = await prepare(context, { ...job, baseline: known }, base);
  const result = baseline && describeBaseline(baseline);
  await updateJob(context, id, (current) => {
    Object.assign(current, { base, baseline });
    return [...notes, ...(result && !known ? [result] : [])];
  });
  return { ...location, baseline, notes };
}
