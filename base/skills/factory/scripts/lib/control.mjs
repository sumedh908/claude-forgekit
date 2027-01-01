import { mkdir, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { assertOwner, describeOwner, findJob, readBoard, record, updateBoard, updateJob } from './board.mjs';
import { readChange } from './change.mjs';
import { retireDecisions, retireFile } from './decisions.mjs';
import { FactoryError } from './errors.mjs';
import { firstLine, hasContent, readText, sectionOf, writeAtomic } from './files.mjs';
import { commitOf, git, isAncestor } from './git.mjs';
import { assertJobList, hasJobList, start } from './jobs.mjs';
import { baseRefOf, fetchJobBranch } from './remote.mjs';
import { assertRoom, blockersOf, describeBlockers, hasRoom, own, park, parseTouches } from './schedule.mjs';
import { oneLine } from './status.mjs';
import {
  APPROVE,
  DECISION_FILES,
  DESIGN_FILE,
  ESCALATE,
  REBUILD,
  acceptedFile,
  complete,
  count as countInHistory,
  firstStepOf,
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
      `Job ${job.id} is running in ${describeOwner(job)}, last update ${job.updated}. ` +
        'Ask the person whether that session has stopped, then use --takeover.',
    );
  }
}

/** @throws {FactoryError} when the job has to wait for others, or too many run already */
function assertCanRun(board, job, { project, now }) {
  const blockers = job.stage === 'queued' && !now ? blockersOf(board, job, project) : [];
  if (blockers.length) {
    throw new FactoryError(
      `Job ${job.id} waits for ${describeBlockers(blockers)}. "next" starts it when they are merged. ` +
        'To start it now, ask the person, because it may conflict with them, then use --now.',
    );
  }
  if (job.status !== 'running') assertRoom(board, project, job.id);
}

/**
 * Takes a job for this session and checks its saved state against its files and commits.
 * A step without evidence is done again. With `now`, a job starts although it should wait for others.
 */
export async function claimJob(context, id, { takeover = false, now = false } = {}) {
  const { paths, project, session } = context;
  const before = findJob(await readBoard(paths), id);
  assertCanTake(before, session, takeover);
  await fetchJobBranch(context, before);
  const mismatch = await findMismatch(context, before);
  const isMerged = !mismatch && (await isAlreadyMerged(context, before));
  const job = await updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    assertCanTake(current, session, takeover);
    if (current.updated !== before.updated) throw new FactoryError(`Job ${id} changed meanwhile. Try again.`);
    assertCanRun(board, current, { project, now });
    if (mismatch) await retireDecisions(paths, current, mismatch.step);
    const isTaken = current.owner && current.owner !== session;
    const notes = [`Resumed by session ${session}${isTaken ? `, taken over from ${describeOwner(current)}` : ''}.`];
    own(current, context);
    if (now) current.ignoresBlockers = true;
    if (current.stage === 'queued') start(current, context);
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

/** Where a gate sends a job back to, and what kind of fix that is. */
const SENT_BACK = Object.freeze({
  gate: { to: firstStepOf, kind: 'spec' },
  approval: { to: () => 'build', kind: 'approval' },
});

/** Retires what the spec gate judged, so that the next attempt has to leave new files. */
async function retireSpec(paths, job) {
  const folder = paths.job(job.id);
  const earlier = await retireFile(folder, 'spec.md');
  const earlierDesign = await retireFile(folder, DESIGN_FILE);
  if (!needsEvalPlan(job)) return { earlier, earlierDesign };
  // The plan of a parent job stays where it is, because other jobs use it too
  const earlierPlan = (await retireFile(folder, EVAL_PLAN_FILE)) ?? (await findEvalPlan(paths, job));
  return { earlier, earlierDesign, earlierPlan };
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
  const { to: stepAfter, kind } = SENT_BACK[step];
  const to = stepAfter(job);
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
  const { files: touches } = await readChange(context, job);
  return (current) => {
    Object.assign(current, { fix: null, touches });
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

async function isDesignChanged(paths, job) {
  if (!job.fix.earlierDesign) return false;
  const [now, earlier] = await Promise.all([join(paths.job(job.id), DESIGN_FILE), job.fix.earlierDesign].map(readOptional));
  return now !== earlier;
}

async function assertSpecChanged({ paths }, job) {
  if (job.fix?.kind !== 'spec') return;
  const [now, earlier] = await Promise.all([join(paths.job(job.id), 'spec.md'), job.fix.earlier].map(readText));
  if (now.trim() !== earlier?.trim()) return;
  if (!(await isDesignChanged(paths, job)) && !(await isEvalPlanChanged(paths, job))) {
    throw new FactoryError(`spec.md is the same as before. Fix what ${job.fix.detail} says.`);
  }
}

const finishDesign = () => (current) => {
  complete(current, 'design');
  return 'Design written.';
};

async function finishSpec(context, job) {
  const { paths } = context;
  const spec = await readSpec(context, job);
  // A plan is not built itself: each of its jobs gets a spec with its own files
  const isPlan = job.kind === 'product' || hasJobList(spec);
  const touches = isPlan ? [] : parseTouches(spec);
  const evalPlan = needsEvalPlan(job) ? await findEvalPlan(paths, job) : null;
  return (current) => {
    Object.assign(current, { fix: null, evalPlan, touches });
    complete(current, 'spec');
    if (!current.signoff) return 'Spec written.';
    stop(current, 'The spec is ready. Approve it, or have it reworked with a note.', 'signoff');
    return 'Spec written. It waits for sign-off.';
  };
}

/** The steps that an agent ends by leaving files. Each function returns what changes on the job. */
const FINISH = Object.freeze({ design: finishDesign, spec: finishSpec, build: finishBuild });

/**
 * Puts a job back in the queue when its spec is approved but others change the same files. Its spec is judged again
 * when it continues, because the main branch is different then. What a person approved is not asked again.
 * @returns {Promise<string[]>} what to note
 */
async function holdIfBlocked({ paths, project }, { board, job, isApprovedByPerson }) {
  const blockers = job.next === 'build' ? blockersOf(board, job, project) : [];
  if (!blockers.length) return [];
  if (!isApprovedByPerson) {
    await retireDecisions(paths, job, 'gate');
    goTo(job, 'gate');
  }
  park(job, blockers);
  return [`Back in the queue. It waits for ${describeBlockers(blockers)}.`];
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
  else if (FINISH[step]) {
    const problem = await missingEvidence(context, job, step);
    if (problem) throw new FactoryError(`The ${step} step is not finished: ${problem}.`);
    if (step === 'spec') {
      assertJobList(job, await readSpec(context, job));
      await assertSpecChanged(context, job);
    }
    change = await FINISH[step](context, job);
  } else throw new FactoryError(`The ${step} step has its own command.`);
  const finished = await updateJob(context, id, async (current, board) => {
    const note = change(current);
    return [note, ...(await holdIfBlocked(context, { board, job: current, isApprovedByPerson: false }))];
  });
  return { ...describe(context.paths, finished), waitsFor: finished.waitsFor ?? [] };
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

/** Puts a job back in the queue when as many others run as the project allows. Returns what to note. */
function queueIfFull(board, job, project) {
  if (job.status !== 'running' || hasRoom(board, project, job.id)) return [];
  park(job);
  return [`Back in the queue, because ${project.parallel.max} other jobs run.`];
}

/**
 * The person approves a stopped job. It continues from the step where it stopped, in this session, or later when
 * it has to wait for other jobs.
 */
export async function approveJob(context, id, note) {
  const { paths, project } = context;
  await fetchJobBranch(context, findJob(await readBoard(paths), id));
  const job = await updateBoard(paths, async (board) => {
    const current = findJob(board, id);
    if (current.stage !== 'needs-human') {
      throw new FactoryError(`Job ${id} does not wait for approval. Its stage is ${current.stage}.`);
    }
    await applyApproval(context, current, oneLine(note));
    own(current, context);
    const notes = [`Approved by the person${note ? `: ${note}` : '.'}`];
    notes.push(...(await holdIfBlocked(context, { board, job: current, isApprovedByPerson: true })));
    notes.push(...queueIfFull(board, current, project));
    await record(paths, current, notes);
    return current;
  });
  return { ...describe(paths, job), fix: job.fix, waitsFor: job.waitsFor ?? [] };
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
    sharedHead: null,
    team: {},
    evalPlan: null,
    touches: [],
    waitsFor: [],
    ignoresBlockers: false,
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
  goTo(job, firstStepOf(job));
}

/** Starts a job again from the current main branch. The earlier branch and files are kept. */
export async function reworkJob(context, id, { note, takeover = false }) {
  const { paths, project, session } = context;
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
    own(current, context);
    const queued = queueIfFull(board, current, project);
    await record(paths, current, [`Rework ${attempt} started${note ? `: ${note}` : '.'}`, ...kept, ...queued]);
    return current;
  });
  return describe(paths, job);
}

/** Adds a line to the timeline. */
export async function addNote(context, id, note) {
  if (!note?.trim()) throw new FactoryError('Give the text: --note "<text>"');
  return describe(context.paths, await updateJob(context, id, () => note));
}

/**
 * Puts a job of this session back in the queue, so that any session, also one of a teammate, can continue it.
 * @throws {FactoryError} when work would stay behind on this machine
 */
export async function handOff(context, id) {
  const before = findJob(await readBoard(context.paths), id);
  assertOwner(before, context.session);
  if (before.status !== 'running') {
    throw new FactoryError(`Job ${id} does not run now (${before.stage}), so anyone can already continue it.`);
  }
  const files = before.base ? await uncommittedFiles(context.paths.worktree(id)) : [];
  if (files.length) throw new FactoryError(`Commit these files on the job branch first: ${files.join(', ')}`);
  const job = await updateJob(context, id, (current) => {
    park(current);
    return `Handed over by session ${context.session}. Anyone can continue it.`;
  });
  return describe(context.paths, job);
}
