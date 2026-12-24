import { FactoryError } from './errors.mjs';
import { readText, writeAtomic } from './files.mjs';
import { withLock } from './lock.mjs';
import { writeStatus } from './status.mjs';

const BOARD_LOCK = Object.freeze({ label: 'a board update', timeoutMs: 30_000, pollMs: 20 });

export async function readBoard(paths) {
  const text = await readText(paths.board);
  if (text === null) return { jobs: [] };
  try {
    const board = JSON.parse(text);
    if (Array.isArray(board?.jobs)) return board;
  } catch (error) {
    throw new FactoryError(`docs/factory/board.json is not valid JSON, fix it first: ${error.message}`);
  }
  throw new FactoryError('docs/factory/board.json has no list of jobs, fix it first.');
}

export function findJob(board, id) {
  const job = board.jobs.find((candidate) => candidate.id === id);
  if (job) return job;
  const known = board.jobs.map((candidate) => candidate.id).join(', ') || 'none yet';
  throw new FactoryError(`There is no job "${id}". Jobs: ${known}.`);
}

/** @returns {string} the session of a job, and who runs it when that is known */
export const describeOwner = ({ owner, ownerName }) => `session ${owner}${ownerName ? ` of ${ownerName}` : ''}`;

/** @throws {FactoryError} when another session owns the job */
export function assertOwner(job, session) {
  if (job.owner === session) return;
  const owner = job.owner ? describeOwner(job) : 'no session';
  throw new FactoryError(`Job ${job.id} belongs to ${owner}. Run "claim ${job.id}" first.`);
}

/**
 * Changes the board while no other process can. This is the only writer of `board.json`.
 * @template T
 * @param {object} paths
 * @param {(board: object) => Promise<T>|T} change edits the board in place
 * @returns {Promise<T>}
 */
export function updateBoard(paths, change) {
  return withLock(paths.boardLock, BOARD_LOCK, async () => {
    const board = await readBoard(paths);
    const result = await change(board);
    await writeAtomic(paths.board, `${JSON.stringify(board, null, 2)}\n`);
    return result;
  });
}

/** Stamps a job and rewrites its `status.md`. Call it inside `updateBoard`. */
export async function record(paths, job, notes) {
  job.updated = new Date().toISOString();
  await writeStatus(paths.job(job.id), job, [notes].flat());
}

/**
 * Changes one job that this session owns.
 * @param {{paths: object, session: string}} context
 * @param {string} id
 * @param {(job: object, board: object) => string|string[]|Promise<string|string[]>} change edits the job and returns
 *   what to note in the timeline
 * @returns {Promise<object>} the changed job
 */
export function updateJob({ paths, session }, id, change) {
  return updateBoard(paths, async (board) => {
    const job = findJob(board, id);
    assertOwner(job, session);
    await record(paths, job, await change(job, board));
    return job;
  });
}
