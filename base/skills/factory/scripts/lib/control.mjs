import { mkdir, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { assertOwner, findJob, readBoard, record, updateBoard, updateJob } from './board.mjs';
import { retireDecisions, retireFile } from './decisions.mjs';
import { FactoryError } from './errors.mjs';
import { firstLine, hasContent, readText, sectionOf, writeAtomic } from './files.mjs';
import { commitOf, git, isAncestor } from './git.mjs';
import { assertJobList, hasJobList } from './jobs.mjs';
import { baseRefOf } from './remote.mjs';
import { oneLine } from './status.mjs';
import {
  APPROVE,
  DECISION_FILES,
  ESCALATE,
  REBUILD,
  acceptedFile,
  complete,
  count as countInHistory,
  goTo,
  missingEvidence,
  stepsOf,
  stop,
} from './steps.mjs';
import { EVAL_PLAN_FILE, findEvalPlan, needsEvalPlan } from './team.mjs';
import { uncommittedFiles } from './worktree.mjs';

const KEPT_ON_REWORK = Object.freeze(['request.md', 'rework.md', 'status.md']);
const EARLIER_ATTEMPT = /^attempt-\d+$/;

const describe = (paths, job) => ({
  job,
  next: job.next,
  stage: job.stage,
  reason: job.reason,
  folder: paths.job(job.id),
  worktree: paths.worktree(job.id),
  pullRequest: job.pr?.url ?? null,
});

/** The first step that the board calls done but that left no evidence, with what is missing. */
async function findMismatch(context, job) {
  for (const step of stepsOf(job).filter((name) => job.completed.includes(name))) {
    const problem = await missingEvidence(context, job, step);
    if (problem) return { step, problem };
  }
  return null;
}

/** Whether the merge happened but its session ended before the board said so. */
const isAlreadyMerged = async (context, job) =>
  job.next === 'merge' && (await missingEvidence(context, job, 'merge')) === null;

function assertCanTake(job, session, takeover) {
  if (job.stage === 'merged') throw new FactoryError(`Job ${job.id} is already merged.`);
  if (job.stage === 'needs-human') {
    throw new FactoryError(`Job ${job.id} waits for a person: ${job.reason} Use approve or rework.`);
  }
  if (job.status === 'running' && job.owner !== session && !takeover) {
    throw new FactoryError(
      `Job ${job.id} is running in session ${job.owner}, last update ${job.updated}. ` +
        'Ask the person whether that session has stopped, then use --takeover.',
    );
  }
}

/**
 * Takes a job for this session and checks its saved state against its files and commits.
 * A step without evidence is done again.
 */
export async function claimJob(context, id, { takeover = false } = {}) {
  const { paths, session } = context;
  const before = findJob(await readBoard(paths), id);
  assertCanTake(before, session, takeover);
  const mismatch = await findMismatch(context, before);
  const isMerged = !mismatch && (await isAlreadyMerged(context, before));
  const job = await updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    assertCanTake(current, session, takeover);
    if (current.updated !== before.updated) throw new FactoryError(`Job ${id} changed meanwhile. Try again.`);
    if (mismatch) await retireDecisions(paths, current, mismatch.step);
    const isTaken = current.owner && current.owner !== session;
    const notes = [`Resumed by session ${session}${isTaken ? `, taken over from ${current.owner}` : ''}.`];
    current.owner = session;
    if (current.stage === 'queued') {
      goTo(current, 'spec');
      current.startedAt = new Date().toISOString();
    }
    if (current.stage === 'pull-request') goTo(current, 'merge');
    if (mismatch) {
      goTo(current, mismatch.step);
      notes.push(`Saved state did not match: ${mismatch.problem}. Repeating from the ${mismatch.step} step.`);
    }
    if (isMerged) {
      complete(current, 'merge');
      notes.push('The branch was already merged.');
    }
    await record(paths, current, notes);
    return current;
  });
  return { ...describe(paths, job), mismatch, fix: job.fix, main: await baseRefOf(context) };
}

/** The first text after the verdict line: the approver's reason in one line. */
async function readReason(path) {
  const lines = ((await readText(path)) ?? '').split(/\r?\n/).slice(1).map(oneLine).filter(Boolean);
  return lines.find((line) => !line.startsWith('#')) ?? 'The approver gave no reason.';
}

const readSpec = async ({ paths }, job) => (await readText(join(paths.job(job.id), 'spec.md'))) ?? '';

/** Whether approving this step turns a feature into a plan, because its spec lists jobs. */
const isSplitBy = async (context, job, step) =>
  step === 'gate' && job.kind === 'feature' && !job.parent && hasJobList(await readSpec(context, job));

/** Where a gate sends a job back to, and the file that holds what was wrong. */
const SENT_BACK = Object.freeze({
  gate: { to: 'spec', kind: 'spec' },
  approval: { to: 'build', kind: 'approval' },
});

/** Retires what the spec gate judged, so that the next attempt has to leave new files. */
async function retireSpec(paths, job) {
  const folder = paths.job(job.id);
  const earlier = await retireFile(folder, 'spec.md');
  if (!needsEvalPlan(job)) return { earlier };
  // The plan of a parent job stays where it is, because other jobs use it too
  const earlierPlan = (await retireFile(folder, EVAL_PLAN_FILE)) ?? (await findEvalPlan(paths, job));
  return { earlier, earlierPlan };
}

/** Sends a job back to the agent that can fix it, or stops it after the last time. */
async function sendBack({ paths, project }, job, step, reason) {
  const count = (job.attempts.rebuilds?.[step] ?? 0) + 1;
  const limit = project.limits.rebuilds;
  if (count > limit) {
    return (current) => {
      stop(current, `Sent back ${limit} times and still not right: ${reason}`, 'escalated');
      return `Escalated to a person, because it was already sent back ${limit} times: ${reason}`;
    };
  }
  const { to, kind } = SENT_BACK[step];
  const detail = await retireFile(paths.job(job.id), DECISION_FILES[step]);
  const retired = step === 'gate' ? await retireSpec(paths, job) : {};
  return (current) => {
    goTo(current, to);
    countInHistory(current, 'sentBack');
    current.attempts.rebuilds = { ...current.attempts.rebuilds, [step]: count };
    current.fix = { kind, number: count, detail, ...retired };
    if (step === 'gate') current.evalPlan = null;
    if (step === 'approval') {
      current.attempts.rounds = 0;
      current.needsFullReview = true;
    }
    return `Sent back to the ${to} step (${count} of ${limit}): ${reason}`;
  };
}

/** An approval has to say how the change behaved, not only that its tests pass. */
async function assertScenarios(path) {
  if (sectionOf(await readText(path), 'Scenarios')) return;
  throw new FactoryError('decision.md has no "## Scenarios" section with what was tried and what happened.');
}

async function finishDecision(context, job, step) {
  const path = join(context.paths.job(job.id), DECISION_FILES[step]);
  const verdict = await firstLine(path);
  if (![APPROVE, REBUILD, ESCALATE].includes(verdict)) {
    const allowed = `${APPROVE}, ${REBUILD} or ${ESCALATE}`;
    throw new FactoryError(`${DECISION_FILES[step]} must start with ${allowed}, not "${verdict}".`);
  }
  const reason = await readReason(path);
  if (verdict === ESCALATE) {
    return (current) => {
      stop(current, reason, 'escalated');
      return `Escalated to a person: ${reason}`;
    };
  }
  if (verdict === REBUILD) return sendBack(context, job, step, reason);
  if (step === 'approval') await assertScenarios(path);
  const approvedSha = step === 'approval' ? await commitOf(context.paths.root, job.branch) : job.approvedSha;
  const isSplit = await isSplitBy(context, job, step);
  return (current) => {
    Object.assign(current, { approvedSha, isSplit: current.isSplit || isSplit });
    complete(current, step);
    return `${step === 'gate' ? 'Spec' : 'Change'} approved: ${reason}`;
  };
}

/** The section of build.md that answers what was wrong, for a job that was sent back with findings. */
const ANSWER_HEADINGS = Object.freeze({
  review: ({ round }) => `## Round ${round}`,
  approval: ({ number }) => `## Rebuild ${number}`,
});

async function assertFixAnswered(context, job) {
  if (!job.fix) return;
  const { paths } = context;
  const heading = ANSWER_HEADINGS[job.fix.kind]?.(job.fix);
  if (heading) {
    const report = (await readText(join(paths.job(job.id), 'build.md'))) ?? '';
    if (!report.includes(heading)) {
      throw new FactoryError(`build.md has no "${heading}" section answering the findings.`);
    }
    return;
  }
  const base = await baseRefOf(context);
  if (!(await isAncestor(paths.root, base, job.branch))) {
    throw new FactoryError(`The job branch does not contain the latest ${base}.`);
  }
}

async function finishBuild(context, job) {
  const files = await uncommittedFiles(context.paths.worktree(job.id));
  if (files.length) throw new FactoryError(`The builder left uncommitted files: ${files.join(', ')}`);
  // Checked only here, because jobs of earlier versions have none
  if (!(await hasContent(join(context.paths.job(job.id), 'pr.md')))) {
    throw new FactoryError('The build step is not finished: pr.md is missing or empty.');
  }
  await assertFixAnswered(context, job);
  return (current) => {
    current.fix = null;
    countInHistory(current, 'builds');
    complete(current, 'build');
    return 'Build finished.';
  };
}

const readOptional = async (path) => (path ? (await readText(path))?.trim() : undefined);

async function isEvalPlanChanged(paths, job) {
  if (!needsEvalPlan(job)) return false;
  const [now, earlier] = await Promise.all([await findEvalPlan(paths, job), job.fix.earlierPlan].map(readOptional));
  return now !== earlier;
}

async function assertSpecChanged({ paths }, job) {
  if (job.fix?.kind !== 'spec') return;
  const [now, earlier] = await Promise.all([join(paths.job(job.id), 'spec.md'), job.fix.earlier].map(readText));
  if (now.trim() === earlier?.trim() && !(await isEvalPlanChanged(paths, job))) {
    throw new FactoryError(`spec.md is the same as before. Fix what ${job.fix.detail} says.`);
  }
}

async function finishSpec({ paths }, job) {
  const evalPlan = needsEvalPlan(job) ? await findEvalPlan(paths, job) : null;
  return (current) => {
    Object.assign(current, { fix: null, evalPlan });
    complete(current, 'spec');
    if (!current.signoff) return 'Spec written.';
    stop(current, 'The spec is ready. Approve it, or have it reworked with a note.', 'signoff');
    return 'Spec written. It waits for sign-off.';
  };
}

/**
 * Ends a step after checking what its agent left behind.
 * @throws {FactoryError} when something is missing, so that the caller can retry the step
 */
export async function finishStep(context, id, step) {
  const job = findJob(await readBoard(context.paths), id);
  assertOwner(job, context.session);
  if (job.next !== step || job.stage === 'needs-human') {
    throw new FactoryError(`Job ${id} is not at the ${step} step. Its next step is ${job.next} (${job.stage}).`);
  }
  let change;
  if (DECISION_FILES[step]) change = await finishDecision(context, job, step);
  else if (step === 'spec' || step === 'build') {
    const problem = await missingEvidence(context, job, step);
    if (problem) throw new FactoryError(`The ${step} step is not finished: ${problem}.`);
    if (step === 'spec') {
      assertJobList(job, await readSpec(context, job));
      await assertSpecChanged(context, job);
    }
    change = await (step === 'spec' ? finishSpec : finishBuild)(context, job);
  } else throw new FactoryError(`The ${step} step has its own command.`);
  return describe(context.paths, await updateJob(context, id, change));
}

/** Records a failed step. Returns whether it may be tried again; after the last retry the job stops. */
export async function failStep(context, id, note) {
  let canRetry = false;
  const job = await updateJob(context, id, (current) => {
    const step = current.next;
    const failures = (current.attempts.steps[step] ?? 0) + 1;
    current.attempts.steps[step] = failures;
    canRetry = failures <= context.project.limits.retries;
    if (canRetry) return `The ${step} step failed: ${note} Retry ${failures} of ${context.project.limits.retries}.`;
    stop(current, `The ${step} step failed ${failures} times. Last problem: ${oneLine(note)}`, 'retries');
    return `The ${step} step failed: ${note} No retries left.`;
  });
  return { canRetry, ...describe(context.paths, job) };
}

/** Stops a job for a question that only a person can answer. */
export async function stopJob(context, id, reason) {
  if (!reason?.trim()) throw new FactoryError('Say what the person has to decide: --reason "<text>"');
  const job = await updateJob(context, id, (current) => {
    stop(current, oneLine(reason), 'blocked');
    return `Stopped: ${reason}`;
  });
  return describe(context.paths, job);
}

async function writeApproval(path, note) {
  const earlier = await readText(path);
  const text = [APPROVE, '', `Approved by the person on ${new Date().toISOString()}.${note ? ` Note: ${note}` : ''}`];
  if (earlier) text.push('', '## Earlier decision', '', earlier.trim());
  await writeAtomic(path, `${text.join('\n')}\n`);
}

/** What an approval changes, by the reason the job stopped for. Edits the job in place. */
async function applyApproval(context, job, note) {
  const { paths } = context;
  const { step, cause } = job.stoppedAt;
  if (['escalated', 'signoff'].includes(cause)) {
    await writeApproval(join(paths.job(job.id), DECISION_FILES[step]), note);
    if (step === 'approval') job.approvedSha = await commitOf(paths.root, job.branch);
    job.isSplit ||= await isSplitBy(context, job, step);
    complete(job, step);
    return;
  }
  if (cause === 'rounds') {
    const text = `The person accepted the open findings of round ${job.round}.${note ? ` Note: ${note}` : ''}\n`;
    await writeAtomic(acceptedFile(paths, job), text);
    complete(job, 'review');
    return;
  }
  job.attempts.steps[step] = 0;
  if (cause === 'closed') job.pr = null;
  if (cause === 'merges') job.attempts.merges = 0;
  goTo(job, step);
}

/** The person approves a stopped job. It continues from the step where it stopped, in this session. */
export async function approveJob(context, id, note) {
  const { paths, session } = context;
  const job = await updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    if (current.stage !== 'needs-human') {
      throw new FactoryError(`Job ${id} does not wait for approval. Its stage is ${current.stage}.`);
    }
    await applyApproval(context, current, oneLine(note));
    current.owner = session;
    await record(paths, current, `Approved by the person${note ? `: ${note}` : '.'}`);
    return current;
  });
  return { ...describe(paths, job), fix: job.fix };
}

/** Moves the files of the attempt into their own folder, so they stay readable. */
async function archiveFiles(folder, attempt) {
  const target = join(folder, `attempt-${attempt}`);
  await mkdir(target, { recursive: true });
  for (const name of await readdir(folder)) {
    if (KEPT_ON_REWORK.includes(name) || EARLIER_ATTEMPT.test(name)) continue;
    await rename(join(folder, name), join(target, name));
  }
}

/** Frees the job's branch name and worktree folder. Uncommitted work moves along and is not deleted. */
async function archiveBranch({ paths }, job, attempt) {
  const worktree = paths.worktree(job.id);
  const notes = [];
  await git(paths.root, ['worktree', 'prune']);
  const listed = await git(paths.root, ['worktree', 'list', '--porcelain']);
  if (listed.split('\n').includes(`branch refs/heads/${job.branch}`)) {
    if ((await uncommittedFiles(worktree)).length) {
      await git(paths.root, ['worktree', 'move', worktree, `${worktree}-attempt-${attempt}`]);
      notes.push(`Uncommitted work is kept in .worktrees/${job.id}-attempt-${attempt}.`);
    } else await git(paths.root, ['worktree', 'remove', worktree]);
  }
  if (job.isPushed) {
    notes.push(`The earlier branch is kept: ${job.branch}.`);
    if (job.pr) notes.push(`Close the earlier pull request if you do not need it: ${job.pr.url}`);
  } else if (await commitOf(paths.root, job.branch)) {
    await git(paths.root, ['branch', '-m', job.branch, `${job.branch}-attempt-${attempt}`]);
    notes.push(`The earlier branch is ${job.branch}-attempt-${attempt}.`);
  }
  return notes;
}

function reset(job, attempt) {
  Object.assign(job, {
    // A pushed branch keeps its name, because using it again would need a force push
    branch: job.isPushed ? `factory/${job.id}-rework-${attempt}` : job.branch,
    pr: null,
    isPushed: false,
    team: {},
    evalPlan: null,
    round: 0,
    reviews: {},
    skipReasons: {},
    passedRound: {},
    completed: [],
    isSplit: false,
    base: null,
    approvedSha: null,
    baseline: null,
    tested: null,
    trial: null,
    fix: null,
    needsFullReview: false,
    risk: null,
    isHeld: false,
    wouldMerge: null,
    isMergeAsked: false,
    attempts: { steps: {}, rounds: 0, merges: 0, reworks: attempt },
  });
  goTo(job, 'spec');
}

/** Starts a job again from the current main branch. The earlier branch and files are kept. */
export async function reworkJob(context, id, { note, takeover = false }) {
  const { paths, session } = context;
  const job = await updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    if (current.stage === 'merged') throw new FactoryError(`Job ${id} is already merged. Start a new job instead.`);
    if (current.status === 'running') assertCanTake(current, session, takeover);
    const attempt = current.attempts.reworks + 1;
    const kept = await archiveBranch(context, current, attempt);
    await archiveFiles(paths.job(id), attempt);
    if (note) {
      const path = join(paths.job(id), 'rework.md');
      await writeAtomic(path, `${(await readText(path)) ?? ''}## Rework ${attempt}\n\n${note.trim()}\n\n`);
    }
    reset(current, attempt);
    current.owner = session;
    await record(paths, current, [`Rework ${attempt} started${note ? `: ${note}` : '.'}`, ...kept]);
    return current;
  });
  return describe(paths, job);
}

/** Adds a line to the timeline. */
export async function addNote(context, id, note) {
  if (!note?.trim()) throw new FactoryError('Give the text: --note "<text>"');
  return describe(context.paths, await updateJob(context, id, () => note));
}
