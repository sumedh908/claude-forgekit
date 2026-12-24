import { readBoard } from './board.mjs';
import { blockersOf, isOwnPlace } from './schedule.mjs';

/**
 * Where the factory stands, for somebody who continues it.
 * @param {{paths: object, project: object, session: string}} context
 * @returns {Promise<object>} the jobs by what can be done with them
 */
export async function describeProgress({ paths, project, session }) {
  const board = await readBoard(paths);
  const withStatus = (status) => board.jobs.filter((job) => job.status === status);
  const base = ({ id, title }) => ({ id, title });
  return {
    running: withStatus('running').map((job) => ({
      ...base(job),
      next: job.next,
      ownerName: job.ownerName ?? '',
      updated: job.updated,
      isThisSession: job.owner === session,
      isThisCheckout: isOwnPlace(job, project),
    })),
    needsPerson: withStatus('waiting').map((job) => ({
      ...base(job),
      stage: job.stage,
      reason: job.reason,
      pullRequest: job.pr?.url ?? null,
    })),
    queued: withStatus('queued').map((job) => ({
      ...base(job),
      next: job.next,
      waitsFor: blockersOf(board, job, project),
    })),
    done: withStatus('done').map((job) => ({ ...base(job), finishedAt: job.finishedAt })),
  };
}
