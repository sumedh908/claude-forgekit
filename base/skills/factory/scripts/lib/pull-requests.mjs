import { findJob, readBoard, record, updateBoard } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { viewPullRequest } from './github.mjs';
import { tickBacklog } from './jobs.mjs';
import { fetchBase } from './remote.mjs';
import { complete, stop } from './steps.mjs';
import { removeWorktree } from './worktree.mjs';

/** Jobs whose pull request a person may have merged or closed. A running job looks after its own. */
const isWaiting = (job) => Boolean(job.pr) && job.next === 'merge' && job.status === 'waiting';

/** The commit that the merge made on the main branch, or null when GitHub does not say. */
async function findMergeCommit({ paths, project }, { pr }) {
  try {
    const { mergeCommit } = await viewPullRequest(paths.root, project.pullRequests.repository, pr.number);
    return mergeCommit?.oid ?? null;
  } catch (error) {
    if (error instanceof FactoryError) return null; // only the report needs it
    throw error;
  }
}

/** Marks a job as done after its pull request was merged. Any session may do it. */
export async function finishMerged(context, id) {
  const { paths } = context;
  const before = findJob(await readBoard(paths), id);
  const problem = await fetchBase(context); // the next job starts from what was just merged
  await tickBacklog(context, before);
  const mergeCommit = await findMergeCommit(context, before);
  const cleanup = await removeWorktree(paths, id);
  const job = await updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    if (current.next !== 'merge') return current;
    complete(current, 'merge');
    Object.assign(current, { trial: null, mergeCommit, mergedBy: current.isMergeAsked ? 'factory' : 'person' });
    const notes = [`Pull request merged: ${current.pr.url}`, cleanup, ...(problem ? [`Note: ${problem}`] : [])];
    await record(paths, current, notes);
    return current;
  });
  return { job, cleanup };
}

const markClosed = ({ paths }, id) =>
  updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    if (!isWaiting(current) || current.stage === 'needs-human') return;
    stop(current, closedReason(current.pr), 'closed');
    await record(paths, current, 'The pull request was closed without merging.');
  });

export const closedReason = (pr) =>
  `The pull request was closed without merging: ${pr.url} Approve to open a new one, or have it reworked.`;

async function syncJob(context, { id, pr }) {
  const { state } = await viewPullRequest(context.paths.root, context.project.pullRequests.repository, pr.number);
  if (state === 'MERGED') await finishMerged(context, id);
  if (state === 'CLOSED') await markClosed(context, id);
}

/**
 * Asks GitHub about the pull requests that wait for a person, and updates their jobs.
 * @returns {Promise<string|null>} why GitHub could not be asked, or null
 */
export async function syncPullRequests(context) {
  const { jobs } = await readBoard(context.paths);
  const waiting = context.project.pullRequests ? jobs.filter(isWaiting) : [];
  try {
    for (const job of waiting) await syncJob(context, job);
    return null;
  } catch (error) {
    if (error instanceof FactoryError) return `The pull requests could not be checked: ${error.message}`;
    throw error;
  }
}
