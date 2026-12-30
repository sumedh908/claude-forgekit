import { join } from 'node:path';
import { firstLine, hasContent } from './files.mjs';
import { commitOf, git, isAncestor } from './git.mjs';
import { baseRefOf } from './remote.mjs';
import { EVAL_PLAN_FILE, findEvalPlan, needsEvalPlan } from './team.mjs';

export const STEPS = Object.freeze({
  change: Object.freeze(['spec', 'gate', 'build', 'review', 'approval', 'merge']),
  product: Object.freeze(['design', 'spec', 'gate', 'queue']),
  split: Object.freeze(['spec', 'gate', 'queue']),
});

const STAGES = Object.freeze({
  design: 'spec',
  spec: 'spec',
  gate: 'spec',
  queue: 'spec',
  build: 'build',
  review: 'review',
  approval: 'approval',
  merge: 'approval',
});

export const KINDS = Object.freeze(['feature', 'bug', 'product']);
export const STAGE_NAMES = Object.freeze([
  ...new Set(['queued', ...Object.values(STAGES), 'pull-request', 'needs-human', 'merged']),
]);

export const DESIGN_FILE = 'design.md';
export const VERDICT_PASS = 'PASS';
export const VERDICT_CHANGES = 'CHANGES';
export const APPROVE = 'APPROVE';
export const ESCALATE = 'ESCALATE';
export const REBUILD = 'REBUILD';
/** The file that holds the decision of each step an approver judges. */
export const DECISION_FILES = Object.freeze({ gate: 'spec-decision.md', approval: 'decision.md' });

/** A product, or a feature whose approved spec lists jobs, is only planned: its jobs do the building. */
export function stepsOf(job) {
  if (job.kind === 'product') return STEPS.product;
  return job.isSplit ? STEPS.split : STEPS.change;
}

/** The step that a new job starts with, and one that is planned again. */
export const firstStepOf = (job) => stepsOf(job)[0];
export const roundFolder = (paths, job, round = job.round) => join(paths.job(job.id), `round-${round}`);
export const acceptedFile = (paths, job) => join(roundFolder(paths, job), 'accepted.md');

/** Adds to what the report counts. It survives a rework, unlike the attempts. Edits the job in place. */
export function count(job, name) {
  job.history = { ...job.history, [name]: (job.history?.[name] ?? 0) + 1 };
}

/** Moves a job to a step, dropping what it had completed from there on. Edits the job in place. */
export function goTo(job, step) {
  const steps = stepsOf(job);
  const position = steps.indexOf(step);
  job.completed = steps.slice(0, position).filter((name) => job.completed.includes(name));
  Object.assign(job, { next: step, stage: STAGES[step], status: 'running', reason: '', stoppedAt: null });
}

/** Marks a step as done and moves on. Edits the job in place. */
export function complete(job, step) {
  const steps = stepsOf(job);
  const next = steps[steps.indexOf(step) + 1];
  job.completed = [...new Set([...job.completed, step])];
  if (next) goTo(job, next);
  else {
    const finishedAt = new Date().toISOString();
    Object.assign(job, { next: null, stage: 'merged', status: 'done', reason: '', stoppedAt: null, finishedAt });
  }
}

/** Stops a job until a person decides. Edits the job in place. */
export function stop(job, reason, cause) {
  const stops = [...(job.history?.stops ?? []), { step: job.next, cause, at: new Date().toISOString() }];
  job.history = { ...job.history, stops };
  Object.assign(job, { stage: 'needs-human', status: 'waiting', reason, stoppedAt: { step: job.next, cause } });
}

/** Leaves a job at its open pull request until a person or a later run continues it. Edits the job in place. */
export function waitForPerson(job, reason) {
  Object.assign(job, { stage: 'pull-request', status: 'waiting', reason, stoppedAt: null });
}

async function checkDesign({ paths }, job) {
  return (await hasContent(join(paths.job(job.id), DESIGN_FILE))) ? null : `${DESIGN_FILE} is missing or empty`;
}

async function checkSpec({ paths }, job) {
  if (!(await hasContent(join(paths.job(job.id), 'spec.md')))) return 'spec.md is missing or empty';
  if (!needsEvalPlan(job) || (await findEvalPlan(paths, job))) return null;
  return `${EVAL_PLAN_FILE} is missing or empty, and evals is on the team`;
}

async function checkBuild({ paths }, job) {
  const head = await commitOf(paths.root, job.branch);
  if (!head) return `the branch ${job.branch} does not exist`;
  if (!(await hasContent(join(paths.job(job.id), 'build.md')))) return 'build.md is missing or empty';
  const count = await git(paths.root, ['rev-list', '--count', `${job.base}..${head}`]);
  return Number(count) > 0 ? null : 'the job branch has no commit of its own';
}

async function hasReport(paths, job, name) {
  for (let round = job.round; round >= 1; round--) {
    const line = await firstLine(join(roundFolder(paths, job, round), `review-${name}.md`));
    if (line === `VERDICT: ${VERDICT_PASS}`) return true;
  }
  return false;
}

async function checkReview({ paths }, job) {
  if (await hasContent(acceptedFile(paths, job))) return null;
  const verdicts = Object.entries(job.reviews);
  if (!verdicts.length) return 'no review round has been run';
  for (const [name, verdict] of verdicts) {
    if (verdict === 'skipped') continue;
    if (verdict !== VERDICT_PASS || !(await hasReport(paths, job, name))) return `there is no passing ${name} review`;
  }
  return null;
}

async function checkDecision({ paths }, job, step) {
  const line = await firstLine(join(paths.job(job.id), DECISION_FILES[step]));
  return line === APPROVE ? null : `${DECISION_FILES[step]} does not start with ${APPROVE}`;
}

async function checkApproval(context, job) {
  const problem = await checkDecision(context, job, 'approval');
  if (problem) return problem;
  const head = await commitOf(context.paths.root, job.branch);
  return head && head === job.approvedSha ? null : 'the branch has changed since it was approved';
}

async function checkMerge(context, job) {
  const base = await baseRefOf(context);
  const isMerged = job.approvedSha && (await isAncestor(context.paths.root, job.approvedSha, base));
  return isMerged ? null : `the approved commit is not in ${base}`;
}

const CHECKS = Object.freeze({
  design: checkDesign,
  spec: checkSpec,
  gate: (context, job) => checkDecision(context, job, 'gate'),
  build: checkBuild,
  review: checkReview,
  approval: checkApproval,
  merge: checkMerge,
  queue: async () => null,
});

/**
 * Compares a step with the files and commits it should have left.
 * @returns {Promise<string|null>} what is missing, or null when the step is really done
 */
export const missingEvidence = (context, job, step) => CHECKS[step](context, job);
