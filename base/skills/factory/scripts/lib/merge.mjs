import { join } from 'node:path';
import { assertOwner, findJob, readBoard, updateJob } from './board.mjs';
import { readChange } from './change.mjs';
import { waitForChecks } from './checks.mjs';
import { retireDecisions } from './decisions.mjs';
import { FactoryError } from './errors.mjs';
import { readText, sectionOf, writeAtomic } from './files.mjs';
import { commitOf, git, isAncestor, tryGit } from './git.mjs';
import {
  checkRepository,
  createPullRequest,
  editPullRequest,
  findPullRequest,
  mergePullRequest,
  readFailedLog,
  viewPullRequest,
} from './github.mjs';
import { withLock } from './lock.mjs';
import { closedReason, finishMerged } from './pull-requests.mjs';
import { baseRefOf, fetchBase } from './remote.mjs';
import { assessRisk } from './risk.mjs';
import { pushState } from './share.mjs';
import { runProjectCommand } from './shell.mjs';
import { oneLine } from './status.mjs';
import { goTo, missingEvidence, stop, waitForPerson } from './steps.mjs';

const MINUTE_MS = 60_000;
// Other jobs may run their tests and wait for their checks while they hold the lock
const MERGE_WAIT_MS = 240 * MINUTE_MS;
const MERGE_POLL_MS = 500;
/** How often the main branch may move on while a pull request waits for its checks. */
const MAX_UPDATES = 5;
const NEEDS_PERSON = 'Needs a person';

const result = (outcome, job, extra = {}) => ({
  outcome,
  next: job.next,
  stage: job.stage,
  reason: job.reason,
  fix: job.fix,
  pullRequest: job.pr?.url ?? null,
  ...extra,
});

const loadJob = async ({ paths }, id) => findJob(await readBoard(paths), id);

async function stopMerge(context, id, reason, cause = 'blocked') {
  const job = await updateJob(context, id, (current) => {
    stop(current, reason, cause);
    return `Merge stopped: ${reason}`;
  });
  return result('needs-human', job);
}

/**
 * Leaves an open pull request to the person. Any session can continue the job later. A held one is never merged by
 * the factory, also not when it is run again.
 */
async function leaveWaiting(context, id, reason, isHeld = false) {
  const job = await updateJob(context, id, (current) => {
    current.isHeld = isHeld;
    waitForPerson(current, `The pull request is not merged yet: ${reason}. ${current.pr.url}`);
    return `Waiting for the pull request: ${reason}.`;
  });
  return result('waiting', job);
}

const FAILURES = Object.freeze({
  conflict: (main) => `it conflicts with ${main}`,
  tests: (main) => `tests fail together with ${main}`,
  checks: () => 'checks of the pull request fail',
});

/** Sends the job back to the builder with the latest main branch, or stops it after the last attempt. */
async function returnToBuilder(context, id, { kind, detail }) {
  const { limits, main } = context.project;
  await retireDecisions(context.paths, await loadJob(context, id), 'build');
  const job = await updateJob(context, id, (current) => {
    current.attempts.merges += 1;
    current.trial = null;
    const summary = FAILURES[kind](main);
    if (current.attempts.merges > limits.merges) {
      stop(current, `The merge failed ${current.attempts.merges} times, ${summary}: ${detail}`, 'merges');
      return `Merge not possible: ${summary}. No attempts left.`;
    }
    goTo(current, 'build');
    current.attempts.rounds = 0;
    Object.assign(current, { needsFullReview: true, fix: { kind, detail } });
    return `Merge not possible: ${summary} (${detail}). Back to the builder.`;
  });
  const outcome = job.stage === 'needs-human' ? 'needs-human' : kind;
  return result(outcome, job, { main: await baseRefOf(context) });
}

/** @returns {Promise<{problem: string|null, method?: string}>} why no pull request can be used now */
async function findObstacle({ paths, project }) {
  const agreed = project.pullRequests;
  if (!agreed?.allowed) {
    const reason = 'The factory may not open and merge pull requests here.';
    return { problem: `${reason} Run "/forgekit:factory init" to allow it, then approve.` };
  }
  const { repository, method, problem } = await checkRepository(paths.root, project);
  if (problem) return { problem: `No pull request is possible: ${problem} Then approve.` };
  if (repository !== agreed.repository) {
    const change = `The remote "${project.remote}" is now ${repository}, but you allowed ${agreed.repository}.`;
    return { problem: `${change} Run "/forgekit:factory init" to allow it, then approve.` };
  }
  return { problem: null, method };
}

/**
 * Brings the main branch into the job branch, inside the worktree.
 * @returns {Promise<string[]|null>} conflicting files, after undoing the merge, or null when it worked
 */
async function mergeMainIntoJob({ paths }, job, base) {
  if (await isAncestor(paths.root, base, job.branch)) return null;
  const cwd = paths.worktree(job.id);
  const { code, stdout, stderr } = await tryGit(cwd, ['merge', '--no-edit', base]);
  if (code === 0) return null;
  const files = (await git(cwd, ['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
  await tryGit(cwd, ['merge', '--abort']);
  if (!files.length) throw new FactoryError(`Could not merge ${base}: ${oneLine(stderr || stdout)}`);
  return files;
}

/** Runs the tests on the exact tree that would become the main branch. */
async function testTrial({ paths, project }, job) {
  if (!project.test) return { code: 0, log: null };
  const log = join(paths.job(job.id), 'logs', `merge-${job.attempts.merges + 1}.log`);
  return { code: await runProjectCommand(project.test, { cwd: paths.worktree(job.id), log }), log };
}

/**
 * Records a tested merge of main and the approved commit, so that a crash does not lose it. `hasPassed` is about
 * the test command itself: an agent's judgment that the failures are not new does not count.
 */
const acceptTrial = (context, id, { head, main, hasPassed }) =>
  updateJob(context, id, (current) => {
    Object.assign(current, { approvedSha: head, tested: { head, main, hasPassed }, trial: null });
    return `Tested together with ${context.project.main}.`;
  });

async function askToCompare(context, job, { head, main, log }) {
  const updated = await updateJob(context, job.id, (current) => {
    current.trial = { head, main };
    return 'Tests fail after the merge, as they did before the change. The two results are compared.';
  });
  const baseline = join(context.paths.job(job.id), 'logs', 'baseline.log');
  return result('compare', updated, { baseline, log });
}

const isFor = (record, { head, main }) => record?.head === head && record?.main === main;

/**
 * Makes sure that the job branch contains the latest main branch and was tested with it.
 * @returns {Promise<object|null>} the answer to give when that is not so, or null
 */
async function updateAndTest(context, id, { hasNoNewFailures, failure }) {
  const { paths } = context;
  const fetchProblem = await fetchBase(context);
  if (fetchProblem) return stopMerge(context, id, `No pull request is possible: ${fetchProblem}. Then approve.`);
  const job = await loadJob(context, id);
  const base = await baseRefOf(context);
  const now = { head: await commitOf(paths.root, job.branch), main: await commitOf(paths.root, base) };
  const isTrialCurrent = isFor(job.trial, now);
  if (failure && isTrialCurrent) return returnToBuilder(context, id, { kind: 'tests', detail: failure });
  if (hasNoNewFailures && isTrialCurrent) {
    await acceptTrial(context, id, { ...now, hasPassed: false });
    return null;
  }
  const problem = await missingEvidence(context, job, 'approval');
  if (problem && !isTrialCurrent) throw new FactoryError(`Job ${id} cannot be merged: ${problem}. Run "claim ${id}".`);
  // Without `hasPassed` it was recorded by an earlier version, so it is tested again
  if (isFor(job.tested, now) && job.tested.hasPassed !== undefined) return null;
  const conflicts = await mergeMainIntoJob(context, job, base);
  if (conflicts) return returnToBuilder(context, id, { kind: 'conflict', detail: conflicts.join(', ') });
  const { code, log } = await testTrial(context, job);
  const tried = { head: await commitOf(paths.root, job.branch), main: now.main };
  if (code !== 0 && job.baseline?.code) return askToCompare(context, job, { ...tried, log });
  if (code !== 0) return returnToBuilder(context, id, { kind: 'tests', detail: `exit code ${code}, see ${log}` });
  await acceptTrial(context, id, { ...tried, hasPassed: Boolean(context.project.test) });
  return null;
}

/** The title and text that the builder wrote, with the risks and the known limits from the final approval. */
async function describePullRequest(paths, job) {
  const [first = '', ...rest] = ((await readText(join(paths.job(job.id), 'pr.md'))) ?? '').trim().split(/\r?\n/);
  const limits = sectionOf(await readText(join(paths.job(job.id), 'decision.md')), 'Known limits');
  const risks = job.risk.reasons.map((reason) => `- It ${reason}`).join('\n');
  const parts = [
    rest.join('\n').trim(),
    risks && `## ${NEEDS_PERSON}\n\n${risks}`,
    limits && `## Known limits\n\n${limits}`,
  ];
  return { title: oneLine(first.replace(/^#+\s*/, '')) || job.title, body: `${parts.filter(Boolean).join('\n\n')}\n` };
}

/** Opens the pull request, or updates the open one when its text has changed. */
async function openPullRequest(context, job) {
  const { paths, project } = context;
  const { repository } = project.pullRequests;
  const { title, body } = await describePullRequest(paths, job);
  const bodyFile = join(paths.job(job.id), 'pr-published.md');
  const isSameText = job.pr?.title === title && (await readText(bodyFile)) === body;
  if (job.pr && isSameText) return { pr: job.pr, note: 'The pull request has the latest commits.' };
  await writeAtomic(bodyFile, body);
  if (!job.pr) {
    const created = await createPullRequest(paths.root, repository, {
      base: project.main,
      branch: job.branch,
      title,
      bodyFile,
    });
    return { pr: { ...created, title }, note: `Pull request opened: ${created.url}` };
  }
  await editPullRequest(paths.root, repository, job.pr.number, { title, bodyFile });
  return { pr: { ...job.pr, title }, note: 'The pull request has the latest commits and text.' };
}

/** The risk that the script finds, raised by what the final approver saw. An approver cannot lower it. */
async function findRisk(context, job) {
  const { paths, project } = context;
  const change = await readChange(context, job);
  const { files } = change;
  const risk = assessRisk(change, project.risk);
  const noted = oneLine(sectionOf(await readText(join(paths.job(job.id), 'decision.md')), NEEDS_PERSON));
  if (!noted || /^[-*]?\s*none\.?$/i.test(noted)) return { risk, files };
  const reasons = [...risk.reasons, `has a risk that the approver noted: ${noted}`];
  return { risk: { level: 'high', reasons }, files };
}

/**
 * Pushes the tested commit and makes sure that it has a pull request.
 * @returns {Promise<string|null>} why that failed, or null
 */
async function publish(context, id) {
  const { paths, project } = context;
  const { risk, files } = await findRisk(context, await loadJob(context, id));
  // Saved first: a branch that may be on the remote never gets its name used again by a rework
  const job = await updateJob(context, id, (current) => {
    Object.assign(current, { isPushed: true, risk, files });
    return `Pushing ${current.branch}.`;
  });
  const refs = `${job.approvedSha}:refs/heads/${job.branch}`;
  const { code, stdout, stderr } = await tryGit(paths.root, ['push', project.remote, refs]);
  if (code !== 0) {
    const cause = `The push of ${job.branch} was refused: ${oneLine(stderr || stdout)}`;
    return job.pr ? `${cause} If somebody added commits, merge ${job.pr.url} yourself.` : cause;
  }
  try {
    const { pr, note } = await openPullRequest(context, job);
    await updateJob(context, id, (current) => {
      Object.assign(current, { pr, stage: 'pull-request' });
      return note;
    });
    await pushState(context); // waiting for the checks can take long
    return null;
  } catch (error) {
    if (error instanceof FactoryError) return `The pull request could not be opened or updated: ${error.message}`;
    throw error;
  }
}

/** Saves the logs of failed checks and returns what the builder needs to know. */
async function describeFailedChecks({ paths, project }, job, failed) {
  const logs = [];
  for (const { name, url } of failed) {
    const text = await readFailedLog(paths.root, project.pullRequests.repository, url).catch(() => null);
    if (text) logs.push(`# ${name}\n\n${text}`);
  }
  const names = failed.map(({ name, url }) => (url ? `${name} (${url})` : name)).join(', ');
  if (!logs.length) return names;
  const path = join(paths.job(job.id), 'logs', `checks-${job.attempts.merges + 1}.log`);
  await writeAtomic(path, logs.join('\n'));
  return `${names}, see ${path}`;
}

async function finish(context, id) {
  const { job, cleanup } = await finishMerged(context, id);
  return result('merged', job, { cleanup });
}

/** Whether the main branch has commits that were not tested with the job. */
async function hasMainMoved(context, job) {
  if (await fetchBase(context)) return false; // GitHub has the last word on whether it can be merged
  return !(await isAncestor(context.paths.root, await baseRefOf(context), job.approvedSha));
}

const setMergeAsked = (context, id, isMergeAsked) =>
  updateJob(context, id, (current) => {
    current.isMergeAsked = isMergeAsked;
    return [];
  });

/** Merges the pull request on GitHub. */
async function mergeOnGitHub(context, job, method) {
  const { paths, project } = context;
  const { repository } = project.pullRequests;
  // Saved first, so that the report knows who merged it, also when this run ends before it can say so
  await setMergeAsked(context, job.id, true);
  let refusal = null;
  try {
    await mergePullRequest(paths.root, repository, job.pr.number, { method, sha: job.approvedSha });
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    refusal = error.message;
  }
  const { state } = await viewPullRequest(paths.root, repository, job.pr.number);
  if (state === 'MERGED') return finish(context, job.id);
  if (refusal) await setMergeAsked(context, job.id, false);
  if (refusal) return stopMerge(context, job.id, `GitHub refused the merge of ${job.pr.url} ${oneLine(refusal)}`);
  return leaveWaiting(context, job.id, 'GitHub accepted it and will merge it later');
}

/**
 * Finds the pull request that an earlier run left.
 * @returns {Promise<object|null>} the answer when it is already merged or closed, or null to go on
 */
async function settleEarlier(context, id) {
  const { paths, project } = context;
  const { repository } = project.pullRequests;
  const job = await loadJob(context, id);
  if (!job.isPushed) return null;
  const found = job.pr
    ? await viewPullRequest(paths.root, repository, job.pr.number)
    : await findPullRequest(paths.root, repository, job.branch);
  if (!found) return null;
  const { state, number, url, headRefOid } = found;
  // Work that was added after a person merged or closed it needs a pull request of its own
  const hasNewerWork = headRefOid !== job.approvedSha && (await isAncestor(paths.root, headRefOid, job.approvedSha));
  if (state !== 'OPEN' && (hasNewerWork || (state === 'CLOSED' && !job.pr))) {
    await updateJob(context, id, (current) => {
      current.pr = null;
      return `The earlier pull request is ${state.toLowerCase()}. A new one is needed: ${url}`;
    });
    return null;
  }
  if (!job.pr) {
    await updateJob(context, id, (current) => {
      current.pr = { number, url };
      return `Found the pull request of an earlier run: ${url}`;
    });
  }
  if (state === 'MERGED') return finish(context, id);
  return state === 'CLOSED' ? stopMerge(context, id, closedReason({ url }), 'closed') : null;
}

/** Leaves a ready pull request to the person when the project's policy says so, or returns null. */
async function hold(context, job, { hasPassed }) {
  const isTested = job.tested.hasPassed || hasPassed;
  const reasons = [
    ...job.risk.reasons.map((reason) => `it ${reason}`),
    ...(isTested ? [] : ['no test command and no check on GitHub passed']),
  ];
  const wouldMerge = !reasons.length;
  await updateJob(context, job.id, (current) => {
    current.wouldMerge = wouldMerge;
    return [];
  });
  if (context.project.autoMerge !== 'low-risk') {
    reasons.push(`automatic merging is off${wouldMerge ? ' (otherwise this one would have been merged)' : ''}`);
  }
  if (!reasons.length) return null;
  return leaveWaiting(context, job.id, `you decide, because ${reasons.join('; ')}`, true);
}

/** One attempt: test, publish, wait, merge. Returns null when the main branch moved on meanwhile. */
async function attempt(context, id, method, options) {
  const answer = await updateAndTest(context, id, options);
  if (answer) return answer;
  const problem = await publish(context, id);
  if (problem) return stopMerge(context, id, problem);
  const job = await loadJob(context, id);
  const checks = await waitForChecks(context, job.pr, job.approvedSha);
  const { outcome, reason, failed } = checks;
  if (outcome === 'merged') return finish(context, id);
  if (outcome === 'closed') return stopMerge(context, id, closedReason(job.pr), 'closed');
  if (outcome === 'failed') {
    return returnToBuilder(context, id, { kind: 'checks', detail: await describeFailedChecks(context, job, failed) });
  }
  if (await hasMainMoved(context, job)) return null;
  if (outcome === 'outdated') return leaveWaiting(context, id, 'GitHub says that it conflicts or is out of date');
  if (outcome === 'held') return leaveWaiting(context, id, reason);
  return (await hold(context, job, checks)) ?? mergeOnGitHub(context, job, method);
}

async function tryMerge(context, id, options) {
  const { problem, method } = await findObstacle(context);
  if (problem) return stopMerge(context, id, problem);
  const settled = await settleEarlier(context, id);
  if (settled) return settled;
  for (let count = 1; count <= MAX_UPDATES; count++) {
    const answer = await attempt(context, id, method, options);
    if (answer) return answer;
  }
  return leaveWaiting(context, id, `${context.project.main} keeps changing`);
}

/**
 * Merges an approved job through a pull request, one job at a time. The latest main branch is first merged into
 * the job branch and tested there, so the main branch never holds an untested state.
 * @param {object} context
 * @param {string} id
 * @param {{hasNoNewFailures?: boolean, failure?: string}} options the answer to an earlier `compare` outcome
 */
export async function mergeJob(context, id, options = {}) {
  const job = await loadJob(context, id);
  assertOwner(job, context.session);
  if (job.next !== 'merge' || job.stage === 'needs-human') {
    throw new FactoryError(`Job ${id} is not ready to merge. Its next step is ${job.next} (${job.stage}).`);
  }
  if (job.stage === 'pull-request') {
    await updateJob(context, id, (current) => {
      goTo(current, 'merge');
      return 'Checking the pull request again.';
    });
  }
  const lock = { label: `the merge of ${id}`, timeoutMs: MERGE_WAIT_MS, pollMs: MERGE_POLL_MS };
  return withLock(context.paths.mergeLock, lock, () => tryMerge(context, id, options));
}
