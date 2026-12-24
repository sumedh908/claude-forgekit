import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { findJob, readBoard, updateJob } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { firstLine } from './files.mjs';
import { git, gitList } from './git.mjs';
import { baseRefOf } from './remote.mjs';
import { REVIEWER_NAMES, changedSourceLines, reviewersFor } from './scope.mjs';
import { VERDICT_CHANGES, VERDICT_PASS, complete, goTo, roundFolder, stop } from './steps.mjs';
import { uncommittedFiles } from './worktree.mjs';

const VERDICTS = new Map([
  [`VERDICT: ${VERDICT_PASS}`, VERDICT_PASS],
  [`VERDICT: ${VERDICT_CHANGES}`, VERDICT_CHANGES],
]);
const PENDING = 'pending';
const SKIPPED = 'skipped';

async function readChange(context, job) {
  const { paths } = context;
  const base = await git(paths.root, ['merge-base', await baseRefOf(context), job.branch]);
  const range = `${base}..${job.branch}`;
  const files = await gitList(paths.root, ['diff', '--name-only', '--no-renames', '-z', range]);
  const deleted = await gitList(paths.root, ['diff', '--name-only', '--no-renames', '--diff-filter=D', '-z', range]);
  const diff = await git(paths.root, ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '-U0', range]);
  return { base, files, deleted, lines: changedSourceLines(diff) };
}

/** Lists the changed files and which reviewers apply, without changing the job. */
export async function showScope(context, id) {
  const job = findJob(await readBoard(context.paths), id);
  const { base, files, deleted, lines } = await readChange(context, job);
  return { base, files, deleted, ...reviewersFor({ files, lines }) };
}

function assertNames(names) {
  const unknown = names.find((name) => !REVIEWER_NAMES.includes(name));
  if (unknown) throw new FactoryError(`Unknown reviewer "${unknown}". Use one of: ${REVIEWER_NAMES.join(', ')}.`);
}

/** `name: reason` entries as an object. */
function parseExclusions(exclude) {
  return Object.fromEntries(
    exclude.map((entry) => {
      const [name, ...reason] = entry.split(':');
      if (!reason.join(':').trim()) throw new FactoryError(`Say why ${name} is skipped: --exclude "${name}: <reason>"`);
      return [name.trim(), reason.join(':').trim()];
    }),
  );
}

/** @throws {FactoryError} when a review is left out that must always run */
function assertMayExclude({ applies }, excluded) {
  if (excluded.security && applies.includes('security')) {
    throw new FactoryError('The security review cannot be left out when code or configuration changed.');
  }
}

/** The orchestrator's judgment on top of what the changed files say. */
function adjust({ applies, skipped }, { include, excluded }) {
  const wanted = [...applies, ...include];
  const names = REVIEWER_NAMES.filter((name) => wanted.includes(name) && !excluded[name]);
  const reasons = { ...skipped, ...excluded };
  const left = REVIEWER_NAMES.filter((name) => !names.includes(name));
  return { applies: names, skipped: Object.fromEntries(left.map((name) => [name, reasons[name]])) };
}

/** A reviewer that passed in an earlier round does not run again, unless main was merged in. */
const hasPassed = (job, name) => !job.needsFullReview && job.reviews[name] === VERDICT_PASS;

function describeRound(paths, job, change) {
  const folder = roundFolder(paths, job);
  const pending = Object.keys(job.reviews).filter((name) => job.reviews[name] === PENDING);
  return {
    round: job.round,
    folder,
    base: change.base,
    files: change.files,
    deleted: change.deleted,
    reviewers: pending.map((name) => ({ name, report: join(folder, `review-${name}.md`) })),
    skipped: job.skipReasons,
  };
}

async function assertCommitted(paths, id) {
  const files = await uncommittedFiles(paths.worktree(id));
  if (files.length) throw new FactoryError(`The builder left uncommitted files: ${files.join(', ')}`);
}

/**
 * Starts a review round: decides who reviews and marks the others as skipped.
 * @param {object} context
 * @param {string} id
 * @param {{include?: string[], exclude?: string[]}} options names to add, and `name: reason` entries to leave out
 */
export async function startRound(context, id, { include = [], exclude = [] } = {}) {
  const { paths } = context;
  const excluded = parseExclusions(exclude);
  assertNames([...include, ...Object.keys(excluded)]);
  const before = findJob(await readBoard(paths), id);
  if (before.next !== 'review') {
    throw new FactoryError(`Job ${id} is not ready for review. Its next step is ${before.next}.`);
  }
  if (Object.values(before.reviews).includes(PENDING)) {
    throw new FactoryError(`Round ${before.round} of job ${id} is still running. Use "round ${id} --current".`);
  }
  await assertCommitted(paths, id);
  const change = await readChange(context, before);
  const needed = reviewersFor(change);
  assertMayExclude(needed, excluded);
  const scope = adjust(needed, { include, excluded });
  const job = await updateJob(context, id, (current) => {
    const verdictOf = (name) => (hasPassed(current, name) ? VERDICT_PASS : PENDING);
    const reviews = REVIEWER_NAMES.map((name) => [name, scope.applies.includes(name) ? verdictOf(name) : SKIPPED]);
    current.round += 1;
    current.attempts.rounds += 1;
    Object.assign(current, {
      reviews: Object.fromEntries(reviews),
      skipReasons: scope.skipped,
      base: change.base,
      needsFullReview: false,
    });
    const running = reviews.filter(([, verdict]) => verdict === PENDING).map(([name]) => name);
    return `Review round ${current.round} started: ${running.join(', ') || 'no reviewer applies'}.`;
  });
  await mkdir(roundFolder(paths, job), { recursive: true });
  return describeRound(paths, job, change);
}

/** The round that is under way, for a session that resumes it. */
export async function showRound(context, id) {
  const job = findJob(await readBoard(context.paths), id);
  if (!job.round) throw new FactoryError(`Job ${id} has no review round yet.`);
  return describeRound(context.paths, job, await readChange(context, job));
}

async function readVerdicts(paths, job) {
  const running = Object.keys(job.reviews).filter((name) => ![SKIPPED, VERDICT_PASS].includes(job.reviews[name]));
  const lines = await Promise.all(running.map((name) => firstLine(join(roundFolder(paths, job), `review-${name}.md`))));
  const found = {};
  const problems = {};
  running.forEach((name, index) => {
    const verdict = VERDICTS.get(lines[index]);
    if (verdict) found[name] = verdict;
    else problems[name] = lines[index] ? `the report starts with "${lines[index]}"` : 'there is no report';
  });
  return { found, problems };
}

/** Moves the job on after a complete round. Edits the job in place and returns the note. */
function decide(job, limits) {
  const failed = Object.keys(job.reviews).filter((name) => job.reviews[name] === VERDICT_CHANGES);
  if (!failed.length) {
    complete(job, 'review');
    return `Review round ${job.round} passed.`;
  }
  const names = failed.join(', ');
  if (job.attempts.rounds >= limits.rounds) {
    const question = 'Accept the findings as they are, or have it reworked?';
    stop(job, `Still changes requested after round ${job.round}: ${names}. ${question}`, 'rounds');
    return `Stopped: no review rounds left. Changes requested by ${names}.`;
  }
  goTo(job, 'build');
  job.fix = { kind: 'review', round: job.round };
  return `Review round ${job.round}: changes requested by ${names}. Back to the builder.`;
}

/**
 * Copies the verdicts of the current round to the board. The round ends only when every reviewer
 * in it has a valid report.
 */
export async function collectVerdicts(context, id) {
  const { paths, project } = context;
  const before = findJob(await readBoard(paths), id);
  if (before.next !== 'review' || !before.round) throw new FactoryError(`Job ${id} is not in a review round.`);
  const { found, problems } = await readVerdicts(paths, before);
  const isComplete = !Object.keys(problems).length;
  const job = await updateJob(context, id, (current) => {
    const news = Object.entries(found).filter(([name, verdict]) => current.reviews[name] !== verdict);
    Object.assign(current.reviews, found);
    for (const [name, verdict] of Object.entries(found)) {
      if (verdict === VERDICT_PASS) current.passedRound[name] = current.round;
    }
    const notes = news.map(([name, verdict]) => `Review by ${name}: ${verdict}.`);
    return isComplete ? [...notes, decide(current, project.limits)] : notes;
  });
  const { reviews, next, stage, reason } = job;
  return { reviews, waitingFor: problems, isComplete, next, stage, reason };
}
