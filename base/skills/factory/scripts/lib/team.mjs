// The reviewers that the intent of a job calls for, on top of those that its changed files call for.

import { join } from 'node:path';
import { findJob, readBoard, updateJob } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { hasContent } from './files.mjs';
import { REVIEWER_NAMES } from './scope.mjs';

export const EVAL_PLAN_FILE = 'eval-plan.md';
const EVALS = 'evals';

/** The names on a job's team. A job of an earlier version has none. */
export const teamOf = (job) => Object.keys(job.team ?? {});
export const needsEvalPlan = (job) => teamOf(job).includes(EVALS);

/** @throws {FactoryError} when a name is not one of a reviewer */
export function assertReviewers(names) {
  const unknown = names.find((name) => !REVIEWER_NAMES.includes(name));
  if (unknown) throw new FactoryError(`Unknown reviewer "${unknown}". Use one of: ${REVIEWER_NAMES.join(', ')}.`);
}

/**
 * @param {string[]} entries each `name: reason`
 * @param {(name: string) => string} complain what to say about an entry without a reason
 * @returns {Record<string, string>} reasons by name
 */
export function parseReasons(entries, complain) {
  return Object.fromEntries(
    entries.map((entry) => {
      const [name, ...rest] = entry.split(':');
      const reason = rest.join(':').trim();
      if (!reason) throw new FactoryError(complain(name));
      return [name.trim(), reason];
    }),
  );
}

/**
 * The evaluation plan of a job. A job queued from a plan uses the one of that plan, unless it has its own.
 * @returns {Promise<string|null>} its path, or null when there is none
 */
export async function findEvalPlan(paths, job) {
  for (const id of [job.id, job.parent].filter(Boolean)) {
    const path = join(paths.job(id), EVAL_PLAN_FILE);
    if (await hasContent(path)) return path;
  }
  return null;
}

/**
 * Replaces the team of a job whose spec is being written.
 * @param {object} context
 * @param {string} id
 * @param {string[]} [entries] each `name: reason`. None clears the team.
 */
export async function setTeam(context, id, entries = []) {
  const { paths } = context;
  const team = parseReasons(entries, (name) => `Say why ${name} is on the team: --with "${name}: <reason>"`);
  assertReviewers(Object.keys(team));
  const { next, stage } = findJob(await readBoard(paths), id);
  if (next !== 'spec' || stage === 'needs-human') {
    throw new FactoryError(`The team is chosen in the spec step. Job ${id} is at ${next} (${stage}).`);
  }
  const job = await updateJob(context, id, (current) => {
    current.team = team;
    const members = Object.entries(team).map(([name, reason]) => `${name} (${reason})`);
    return `Team: ${members.join(', ') || 'only the reviewers that the change needs'}.`;
  });
  return { team, needsEvalPlan: needsEvalPlan(job), evalPlan: await findEvalPlan(paths, job) };
}
