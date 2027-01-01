import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { findJob, readBoard, updateJob } from './board.mjs';
import { readChange } from './change.mjs';
import { FactoryError } from './errors.mjs';
import { firstLine, hasContent } from './files.mjs';
import { REVIEWER_NAMES, reviewersFor } from './scope.mjs';
import { VERDICT_CHANGES, VERDICT_PASS, complete, count, goTo, roundFolder, stop } from './steps.mjs';
import { assertReviewers, parseReasons, teamOf } from './team.mjs';
import { uncommittedFiles } from './worktree.mjs';

const VERDICTS = new Map([
  [`VERDICT: ${VERDICT_PASS}`, VERDICT_PASS],
  [`VERDICT: ${VERDICT_CHANGES}`, VERDICT_CHANGES],
]);
const PENDING = 'pending';
const SKIPPED = 'skipped';

/** Lists the changed files and which reviewers apply, without changing the job. */
export async function showScope(context, id) {
  const job = findJob(await readBoard(context.paths), id);
  const { base, files, deleted, lines } = await readChange(context, job);
  const scope = adjust(reviewersFor({ files, lines }), { include: teamOf(job), excluded: {} });
  return { base, files, deleted, ...scope, team: job.team ?? {} };
}

/** @throws {FactoryError} when a review is left out that must always run */
function assertMayExclude({ applies }, excluded) {
  if (excluded.security && applies.includes('security')) {
    throw new FactoryError('The security review cannot be left out when code or configuration changed.');
  }
}

/** The team of the job and the orchestrator's judgment on top of what the changed files say. */
function adjust({ applies, skipped }, { include, excluded }) {
  const wanted = [...applies, ...include];
  const names = REVIEWER_NAMES.filter((name) => wanted.includes(name) && !excluded[name]);
  const reasons = { ...skipped, ...excluded };
  const left = REVIEWER_NAMES.filter((name) => !names.includes(name));
  return { applies: names, skipped: Object.fromEntries(left.map((name) => [name, reasons[name]])) };
}

/** A reviewer that passed in an earlier round does not run again, unless main was merged in. */
const hasPassed = (job, name) => !job.needsFullReview && job.reviews[name] === VERDICT_PASS;

const reportFile = (paths, job, name, round = job.round) => join(roundFolder(paths, job, round), `review-${name}.md`);

/** @returns {Promise<string|null>} the newest report of a reviewer before the current round. It may have skipped rounds. */
async function findEarlierReport(paths, job, name) {
  for (let round = job.round - 1; round >= 1; round--) {
    const path = reportFile(paths, job, name, round);
    if (await hasContent(path)) return path;
  }
  return null;
}

async function describeRound(paths, job, change) {
  const folder = roundFolder(paths, job);
  const pending = Object.keys(job.reviews).filter((name) => job.reviews[name] === PENDING);
  const describeReviewer = async (name) => ({
    name,
    report: reportFile(paths, job, name),
    earlierReport: await findEarlierReport(paths, job, name),
  });
  return {
    round: job.round,
    folder,
    base: change.base,
    files: change.files,
    deleted: change.deleted,
    reviewers: await Promise.all(pending.map(describeReviewer)),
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
  const excluded = parseReasons(exclude, (name) => `Say why ${name} is skipped: --exclude "${name}: <reason>"`);
  assertReviewers([...include, ...Object.keys(excluded)]);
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
  const scope = adjust(needed, { include: [...teamOf(before), ...include], excluded });
  const job = await updateJob(context, id, (current) => {
    const verdictOf = (name) => (hasPassed(current, name) ? VERDICT_PASS : PENDING);
    const reviews = REVIEWER_NAMES.map((name) => [name, scope.applies.includes(name) ? verdictOf(name) : SKIPPED]);
    current.round += 1;
    current.attempts.rounds += 1;
    count(current, 'rounds');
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
  const lines = await Promise.all(running.map((name) => firstLine(reportFile(paths, job, name))));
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
  const isLastRound = job.attempts.rounds >= limits.rounds;
  const freshBuilders = job.attempts.freshBuilders ?? 0;
  if (isLastRound && freshBuilders < limits.freshBuilders) {
    goTo(job, 'build');
    Object.assign(job.attempts, { freshBuilders: freshBuilders + 1, rounds: limits.rounds - 1 });
    job.fix = { kind: 'review', round: job.round, isFresh: true };
    return `Still changes requested after round ${job.round}: ${names}. A fresh builder gets one more round.`;
  }
  if (isLastRound) {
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
