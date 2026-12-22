import { join } from 'node:path';
import { assertOwner, findJob, readBoard, updateJob } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { commitOf, git, isAncestor, tryGit } from './git.mjs';
import { tickBacklog } from './jobs.mjs';
import { withLock } from './lock.mjs';
import { runProjectCommand } from './shell.mjs';
import { oneLine } from './status.mjs';
import { complete, goTo, missingEvidence, stop } from './steps.mjs';
import { uncommittedFiles } from './worktree.mjs';

const MINUTE_MS = 60_000;
// Another job may run a whole test suite while it holds the lock
const MERGE_WAIT_MS = 60 * MINUTE_MS;
const MERGE_POLL_MS = 500;

const result = (outcome, job, extra = {}) => ({
  outcome,
  next: job.next,
  stage: job.stage,
  reason: job.reason,
  fix: job.fix,
  ...extra,
});

/** @returns {Promise<string|null>} why nothing can be merged into the main checkout now */
async function findObstacle({ paths, project }) {
  const { stdout } = await tryGit(paths.root, ['symbolic-ref', '--short', 'HEAD']);
  const branch = stdout.trim() || 'no branch';
  if (branch !== project.main) return `The main checkout is on ${branch}. Switch it to ${project.main}, then approve.`;
  const changes = await git(paths.root, ['status', '--porcelain', '--untracked-files=no']);
  if (changes) return 'The main checkout has uncommitted changes. Commit them, then approve.';
  return null;
}

async function stopMerge(context, id, reason) {
  const job = await updateJob(context, id, (current) => {
    stop(current, reason, 'blocked');
    return `Merge stopped: ${reason}`;
  });
  return result('needs-human', job);
}

/** Sends the job back to the builder with the latest main branch, or stops it after the last attempt. */
async function returnToBuilder(context, id, { kind, detail }) {
  const { limits, main } = context.project;
  const job = await updateJob(context, id, (current) => {
    current.attempts.merges += 1;
    current.trial = null;
    const summary = kind === 'conflict' ? `it conflicts with ${main}` : `tests fail together with ${main}`;
    if (current.attempts.merges > limits.merges) {
      stop(current, `The merge failed ${current.attempts.merges} times, ${summary}: ${detail}`, 'merges');
      return `Merge not possible: ${summary}. No attempts left.`;
    }
    goTo(current, 'build');
    current.attempts.rounds = 0;
    Object.assign(current, { needsFullReview: true, fix: { kind, detail } });
    return `Merge not possible: ${summary} (${detail}). Back to the builder.`;
  });
  return result(job.stage === 'needs-human' ? 'needs-human' : kind, job);
}

/**
 * Brings the main branch into the job branch, inside the worktree.
 * @returns {Promise<string[]|null>} conflicting files, after undoing the merge, or null when it worked
 */
async function mergeMainIntoJob({ paths, project }, job) {
  if (await isAncestor(paths.root, project.main, job.branch)) return null;
  const cwd = paths.worktree(job.id);
  const { code, stdout, stderr } = await tryGit(cwd, ['merge', '--no-edit', project.main]);
  if (code === 0) return null;
  const files = (await git(cwd, ['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
  await tryGit(cwd, ['merge', '--abort']);
  if (!files.length) throw new FactoryError(`Could not merge ${project.main}: ${oneLine(stderr || stdout)}`);
  return files;
}

/** Runs the tests on the exact tree that would become the main branch. */
async function testTrial({ paths, project }, job) {
  if (!project.test) return { code: 0, log: null };
  const log = join(paths.job(job.id), 'logs', `merge-${job.attempts.merges + 1}.log`);
  return { code: await runProjectCommand(project.test, { cwd: paths.worktree(job.id), log }), log };
}

async function removeWorktree(paths, id) {
  const path = paths.worktree(id);
  if ((await uncommittedFiles(path)).length) return `The worktree has uncommitted files and is kept: ${path}`;
  const { code, stderr } = await tryGit(paths.root, ['worktree', 'remove', path]);
  return code === 0 ? 'Worktree removed.' : `The worktree could not be removed (${oneLine(stderr)}): ${path}`;
}

async function mergeIntoMain(context, job) {
  const { paths, project } = context;
  const obstacle = await findObstacle(context);
  if (obstacle) return stopMerge(context, job.id, obstacle);
  const message = `chore: merge factory job ${job.id}`;
  const { code, stdout, stderr } = await tryGit(paths.root, ['merge', '--no-ff', '-m', message, job.branch]);
  if (code !== 0) {
    if (await commitOf(paths.root, 'MERGE_HEAD')) await tryGit(paths.root, ['merge', '--abort']);
    return stopMerge(context, job.id, `Git refused the merge: ${oneLine(stderr || stdout)}`);
  }
  await tickBacklog(context, job.backlogItem);
  const cleanup = await removeWorktree(paths, job.id);
  const merged = await updateJob(context, job.id, (current) => {
    complete(current, 'merge');
    current.trial = null;
    return [`Merged into ${project.main} locally. Nothing was pushed.`, cleanup];
  });
  return result('merged', merged, { commit: await commitOf(paths.root, project.main), cleanup });
}

/** Records a tested merge of main and the approved commit, so that a crash does not lose it. */
const acceptTrial = (context, id, head) =>
  updateJob(context, id, (current) => {
    current.approvedSha = head;
    return `Tested together with ${context.project.main}.`;
  });

async function askToCompare(context, job, { head, main, log }) {
  const updated = await updateJob(context, job.id, (current) => {
    current.trial = { head, main };
    return 'Tests fail after the merge, as they did before the change. The two results are compared.';
  });
  const baseline = join(context.paths.job(job.id), 'logs', 'baseline.log');
  return result('compare', updated, { baseline, log });
}

async function tryMerge(context, id, { hasNoNewFailures, failure }) {
  const { paths, project } = context;
  const job = findJob(await readBoard(paths), id);
  const mainHead = await commitOf(paths.root, project.main);
  const isTrialCurrent =
    job.trial && job.trial.main === mainHead && job.trial.head === (await commitOf(paths.root, job.branch));
  if (failure && isTrialCurrent) return returnToBuilder(context, id, { kind: 'tests', detail: failure });
  if (hasNoNewFailures && isTrialCurrent) {
    return mergeIntoMain(context, await acceptTrial(context, id, job.trial.head));
  }
  const problem = await missingEvidence(context, job, 'approval');
  if (problem && !isTrialCurrent) throw new FactoryError(`Job ${id} cannot be merged: ${problem}. Run "claim ${id}".`);
  const obstacle = await findObstacle(context);
  if (obstacle) return stopMerge(context, id, obstacle);
  const conflicts = await mergeMainIntoJob(context, job);
  if (conflicts) return returnToBuilder(context, id, { kind: 'conflict', detail: conflicts.join(', ') });
  const { code, log } = await testTrial(context, job);
  const head = await commitOf(paths.root, job.branch);
  if (code !== 0 && job.baseline?.code) return askToCompare(context, job, { head, main: mainHead, log });
  if (code !== 0) return returnToBuilder(context, id, { kind: 'tests', detail: `exit code ${code}, see ${log}` });
  return mergeIntoMain(context, await acceptTrial(context, id, head));
}

/**
 * Merges an approved job, one job at a time. The main branch is first merged into the job branch and
 * tested there, so the main branch never holds an untested state.
 * @param {object} context
 * @param {string} id
 * @param {{hasNoNewFailures?: boolean, failure?: string}} options the answer to an earlier `compare` outcome
 */
export async function mergeJob(context, id, options = {}) {
  const job = findJob(await readBoard(context.paths), id);
  assertOwner(job, context.session);
  if (job.next !== 'merge' || job.stage === 'needs-human') {
    throw new FactoryError(`Job ${id} is not ready to merge. Its next step is ${job.next} (${job.stage}).`);
  }
  const lock = { label: `the merge of ${id}`, timeoutMs: MERGE_WAIT_MS, pollMs: MERGE_POLL_MS };
  return withLock(context.paths.mergeLock, lock, () => tryMerge(context, id, options));
}
