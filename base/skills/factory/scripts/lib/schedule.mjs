// Decides which jobs may run next to each other: how many, and never two that change the same files.

import { FactoryError } from './errors.mjs';
import { sectionOf } from './files.mjs';

export const FILES_HEADING = 'Files likely to change';
const WHOLE_PROJECT = '.';
const LIST_ITEM = /^\s*[-*]\s+(.+)$/;
/** The quoted paths that a line starts with, so that code in the explanation after them is left out. */
const LEADING_QUOTED = /^`[^`]+`(?:\s*(?:,|and)\s*`[^`]+`)*/;

function cleanPath(text) {
  const slashed = text.trim().replaceAll('\\', '/');
  const path = slashed.replace(/^(\.\/)+/, '').replace(/(\/\*{1,2})?\/*$/, '');
  if (!path || path === '*' || path === '**') return WHOLE_PROJECT;
  if (/^([a-z]:)?\//i.test(path) || path.split('/').includes('..')) {
    throw new FactoryError(`"${text.trim()}" is not a path inside the project.`);
  }
  if (path.includes('*')) throw new FactoryError(`"${text.trim()}" has a pattern. Name the file or its folder instead.`);
  return path;
}

/**
 * Reads the paths at the start of a line, such as "`src/a.mjs`, `src/b/`: the new parser".
 * @returns {string[]}
 * @throws {FactoryError} when one is not a file or folder of the project
 */
export function parsePaths(line) {
  const quoted = line.trim().match(LEADING_QUOTED)?.[0];
  if (quoted) return quoted.match(/`[^`]+`/g).map((path) => cleanPath(path.slice(1, -1)));
  const [first] = line.trim().split(/\s/);
  return [cleanPath(first.replace(/[:,;]+$/, ''))];
}

/**
 * The files and folders that a spec says the job will change.
 * @param {string} spec
 * @returns {string[]}
 * @throws {FactoryError} when the spec has no such list
 */
export function parseTouches(spec) {
  const items = sectionOf(spec, FILES_HEADING).split(/\r?\n/).map((line) => line.match(LIST_ITEM)?.[1]);
  const paths = [...new Set(items.filter(Boolean).flatMap(parsePaths))];
  if (paths.length) return paths;
  throw new FactoryError(
    `spec.md needs a "## ${FILES_HEADING}" section with one file or folder per line ("- \`src/a.ts\`").`,
  );
}

/** Without regard to case, because some file systems have none. */
function contains(folder, path) {
  const [outer, inner] = [folder, path].map((text) => text.toLowerCase().replace(/\/+$/, ''));
  return outer === WHOLE_PROJECT || outer === inner || inner.startsWith(`${outer}/`);
}

/**
 * @param {string[]} paths files and folders of one job
 * @param {string[]} others those of another job
 * @param {string[]} [ignored] files and folders that do not count
 * @returns {string[]} what both change
 */
export function overlap(paths, others, ignored = []) {
  const isCounted = (path) => !ignored.some((entry) => contains(entry, path));
  const theirs = others.filter(isCounted);
  const shared = paths.filter(isCounted).flatMap((path) =>
    theirs.flatMap((other) => {
      if (contains(path, other)) return [other];
      return contains(other, path) ? [path] : [];
    }),
  );
  return [...new Set(shared)];
}

/** Whether a job has files that another one must not change now: from its approved spec until it is merged. */
function holdsFiles(job) {
  if (job.stage === 'merged') return false;
  return Boolean(job.base) || (job.stage !== 'queued' && job.completed.includes('gate'));
}

/**
 * What a job has to wait for: jobs it depends on, and jobs that change the same files. It is worked out each time,
 * so it is never out of date. A job that is being built already does not wait for files; the merge settles the rest.
 * @param {{jobs: object[]}} board
 * @param {object} job
 * @param {{parallel: {ignore: string[]}}} project
 * @returns {{id: string, files: string[]}[]} `files` is empty for a dependency
 */
export function blockersOf(board, job, { parallel }) {
  if (job.ignoresBlockers) return [];
  const isMerged = (id) => board.jobs.some((other) => other.id === id && other.stage === 'merged');
  const dependencies = job.after.filter((id) => !isMerged(id)).map((id) => ({ id, files: [] }));
  if (job.base) return dependencies;
  const conflicts = board.jobs
    .filter((other) => other.id !== job.id && !job.after.includes(other.id) && holdsFiles(other))
    .map((other) => ({ id: other.id, files: overlap(job.touches ?? [], other.touches ?? [], parallel.ignore) }))
    .filter(({ files }) => files.length);
  return [...dependencies, ...conflicts];
}

/** @returns {string} blockers in words, for the timeline and for messages */
export const describeBlockers = (blockers) =>
  blockers.map(({ id, files }) => (files.length ? `${id} (both change ${files.join(', ')})` : id)).join('; ');

/** Whether a job counts for this checkout. Teammates have places of their own. */
export const isOwnPlace = (job, { checkout }) => !checkout || !job.checkout || job.checkout === checkout;

/** The jobs that take a place here now. Those that wait for a person take none. */
export const runningJobs = (board, project) =>
  board.jobs.filter((job) => job.status === 'running' && isOwnPlace(job, project));

/** Whether one more job may run, or this one again. */
export const hasRoom = (board, project, id) =>
  runningJobs(board, project).filter((job) => job.id !== id).length < project.parallel.max;

/** @throws {FactoryError} when as many jobs run as the project allows */
export function assertRoom(board, project, id) {
  if (hasRoom(board, project, id)) return;
  const running = runningJobs(board, project).map((job) => `${job.id} (session ${job.owner}, last update ${job.updated})`);
  throw new FactoryError(
    `${project.parallel.max} jobs may run at once, and these do: ${running.join(', ')}. ` +
      `Job ${id} can continue when one of them is done or waits for a person.`,
  );
}

/** Gives a job to this session. Edits the job in place. */
export const own = (job, { session, project }) =>
  Object.assign(job, { owner: session, ownerName: project.person ?? '', checkout: project.checkout ?? '' });

/** Puts a job back in the queue. It continues later at its next step. Edits the job in place. */
export function park(job, waitsFor = []) {
  const nobody = { owner: '', ownerName: '', checkout: '' };
  Object.assign(job, { stage: 'queued', status: 'queued', ...nobody, reason: '', stoppedAt: null, waitsFor });
}
