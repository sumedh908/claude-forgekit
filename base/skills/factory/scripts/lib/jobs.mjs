import { copyFile, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { assertOwner, findJob, readBoard, record, updateBoard } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { hasContent, readText, writeAtomic } from './files.mjs';
import { git } from './git.mjs';
import { blockersOf, hasRoom, own, parsePaths, runningJobs } from './schedule.mjs';
import { KINDS, complete, firstStepOf, goTo } from './steps.mjs';
import { discardPlanWorktree } from './worktree.mjs';

const MAX_SLUG_LENGTH = 40;
const ID_DIGITS = 3;
const OPEN_ITEM = /^\s*[-*] \[ \] (.+)$/;
const JOB_HEADING = /^### (J\d+): (.+)$/;
const JOB_SECTION = /^## Jobs\s*$/m;
const BLOCKED_BY = /^\**Blocked by\**:\**\s*(.*)$/im;
const JOB_FILES = /^\**Files\**:\**\s*(\S.*)$/im;

function slugOf(title) {
  const words = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return words.slice(0, MAX_SLUG_LENGTH).replace(/^-+|-+$/g, '') || 'job';
}

/** The next free number, counting jobs, their folders and branches left by earlier ones. */
async function nextNumber(paths, board) {
  const folders = await readdir(paths.jobs);
  const branches = await git(paths.root, ['for-each-ref', '--format=%(refname:lstrip=3)', 'refs/heads/factory/']);
  const names = [...board.jobs.map(({ id }) => id), ...folders, ...branches.split('\n')];
  return Math.max(0, ...names.map((name) => Number.parseInt(name, 10) || 0)) + 1;
}

async function addJob(paths, board, { title, kind, signoff = false, after = [], touches = [], ...origin }) {
  const { backlogItem = null, parent = null } = origin;
  const id = `${String(await nextNumber(paths, board)).padStart(ID_DIGITS, '0')}-${slugOf(title)}`;
  const job = {
    id,
    title,
    kind,
    branch: `factory/${id}`,
    stage: 'queued',
    status: 'queued',
    round: 0,
    reviews: {},
    owner: '',
    ownerName: '',
    checkout: '',
    updated: '',
    reason: '',
    next: firstStepOf({ kind }),
    stoppedAt: null,
    signoff,
    team: {},
    evalPlan: null,
    after,
    touches,
    waitsFor: after.map((name) => ({ id: name, files: [] })),
    ignoresBlockers: false,
    completed: [],
    skipReasons: {},
    passedRound: {},
    base: null,
    approvedSha: null,
    baseline: null,
    tested: null,
    trial: null,
    pr: null,
    isPushed: false,
    sharedHead: null,
    fix: null,
    needsFullReview: false,
    attempts: { steps: {}, rounds: 0, merges: 0, reworks: 0 },
    history: {},
    startedAt: null,
    finishedAt: null,
    backlogItem,
    parent,
    isSplit: false,
  };
  board.jobs.push(job);
  await mkdir(paths.job(id), { recursive: true });
  return job;
}

/** Starts a queued job, or continues one that was put back in the queue, at its next step. Edits the job in place. */
export function start(job, context) {
  own(job, context);
  Object.assign(job, { startedAt: job.startedAt ?? new Date().toISOString(), waitsFor: [] });
  goTo(job, job.next);
}

const describeRunning = (board, project) =>
  runningJobs(board, project).map(({ id, next, owner, updated }) => ({ id, next, owner, updated }));

const describeJob = (paths, job) => ({ job, folder: paths.job(job.id), worktree: paths.worktree(job.id) });

function assertKind(kind) {
  if (!KINDS.includes(kind)) throw new FactoryError(`Unknown kind "${kind}". Use one of: ${KINDS.join(', ')}.`);
}

/**
 * Creates a job and starts it for this session. When no more jobs may run, it waits in the queue.
 * @param {object} context
 * @param {{title: string, kind: string, signoff?: boolean, request?: string}} options `request` is a
 *   document to copy. Without it the caller writes `request.md`.
 */
export async function createJob(context, { title, kind, signoff, request }) {
  const { cwd, paths, project } = context;
  assertKind(kind);
  if (!title?.trim()) throw new FactoryError('A job needs a title: --title "<short title>"');
  const source = request && resolve(cwd, request);
  if (source && !(await stat(source).catch(() => null))?.isFile()) {
    throw new FactoryError(`There is no document at ${source}.`);
  }
  return updateBoard(paths, async (board) => {
    const job = await addJob(paths, board, { title: title.trim(), kind, signoff });
    if (source) await copyFile(source, join(paths.job(job.id), 'request.md'));
    const canStart = hasRoom(board, project, job.id);
    if (canStart) start(job, context);
    const what = canStart ? 'created and started' : 'created. It waits in the queue, because enough others run';
    await record(paths, job, `Job ${what}${source ? ` (from ${request})` : ''}.`);
    return { ...describeJob(paths, job), running: describeRunning(board, project) };
  });
}

/** Notes on every queued job what it waits for, and returns the first that can start. */
async function findReady(paths, board, project) {
  const queued = board.jobs.filter(({ stage }) => stage === 'queued');
  for (const job of queued) job.waitsFor = blockersOf(board, job, project);
  for (const job of queued.filter(({ waitsFor }) => !waitsFor.length)) {
    // Another session may have created it a moment ago and still has to write the request
    if (await hasContent(join(paths.job(job.id), 'request.md'))) return job;
  }
  return null;
}

/** Why nothing was started. */
function describeIdle(board, project, isFull) {
  const waiting = board.jobs.filter((job) => job.stage === 'queued');
  const open = board.jobs.filter((job) => job.stage === 'pull-request');
  return {
    job: null,
    isFull,
    running: describeRunning(board, project),
    waiting: waiting.map(({ id, waitsFor }) => ({ id, waitsFor })),
    pullRequests: open.map(({ id, pr, reason }) => ({ id, url: pr?.url ?? null, reason })),
  };
}

async function findBacklogItem(paths, board) {
  const lines = ((await readText(paths.backlog)) ?? '').split(/\r?\n/);
  const taken = new Set(board.jobs.map(({ backlogItem }) => backlogItem));
  return lines.map((line) => line.match(OPEN_ITEM)?.[1].trim()).find((item) => item && !taken.has(item));
}

/**
 * Starts the next queued job, or the next backlog item, for this session. Two sessions never get the same one.
 * Nothing starts while as many jobs run as the project allows. With `queued`, the backlog is left alone.
 */
export async function startNext(context, { signoff, queued } = {}) {
  const { paths, project } = context;
  return updateBoard(paths, async (board) => {
    const ready = await findReady(paths, board, project);
    if (!hasRoom(board, project)) return describeIdle(board, project, true);
    if (ready) {
      start(ready, context);
      if (signoff) ready.signoff = true;
      await record(paths, ready, 'Taken from the queue.');
      return describeJob(paths, ready);
    }
    const item = queued ? undefined : await findBacklogItem(paths, board);
    if (item) {
      const job = await addJob(paths, board, { title: item, kind: 'feature', signoff, backlogItem: item });
      await writeFile(join(paths.job(job.id), 'request.md'), `${item}\n`);
      start(job, context);
      await record(paths, job, 'Taken from the backlog.');
      return describeJob(paths, job);
    }
    return describeIdle(board, project, false);
  });
}

/**
 * Reads the job list of a product spec: `### J1: Title` headings, each with a `Blocked by:` line, and
 * a `Files:` line if it is known what the job changes.
 * @throws {FactoryError} when the list is empty or refers to a job that does not come earlier
 */
export function parseJobList(spec) {
  const items = [];
  for (const line of spec.split(/\r?\n/)) {
    const heading = line.match(JOB_HEADING);
    if (heading) items.push({ key: heading[1], title: heading[2].trim(), lines: [] });
    else if (/^#{1,3} /.test(line)) items.push(null);
    else items.at(-1)?.lines.push(line);
  }
  const jobs = items.filter(Boolean).map(({ key, title, lines }) => {
    const body = lines.join('\n').trim();
    const files = body.match(JOB_FILES)?.[1];
    return {
      key,
      title,
      body,
      after: body.match(BLOCKED_BY)?.[1].match(/J\d+/g) ?? [],
      touches: files ? parsePaths(files) : [],
    };
  });
  if (!jobs.length) throw new FactoryError('The product spec lists no jobs ("### J1: <title>").');
  jobs.forEach(({ key, after }, index) => {
    const earlier = jobs.slice(0, index).map((job) => job.key);
    const unknown = after.find((name) => !earlier.includes(name));
    if (unknown) throw new FactoryError(`${key} is blocked by ${unknown}, which is not listed before it.`);
    if (earlier.includes(key)) throw new FactoryError(`${key} is listed twice.`);
  });
  return jobs;
}

export const hasJobList = (spec) => JOB_SECTION.test(spec);

/**
 * Checks the job list of a new spec, so that a list the factory cannot queue goes back to its writer.
 * @throws {FactoryError} when a job that must be built as one has a list, or the list cannot be read
 */
export function assertJobList(job, spec) {
  if (!hasJobList(spec)) return;
  if (job.kind === 'bug' || job.parent) {
    const what = job.parent ? 'A queued job' : 'A bug';
    throw new FactoryError(`${what} is built as one job. Remove the "## Jobs" section from spec.md.`);
  }
  parseJobList(spec);
}

/** Turns the approved job list of a spec into queued jobs and finishes the planning job. */
export async function queueJobs(context, id) {
  const { paths, session } = context;
  const items = parseJobList((await readText(join(paths.job(id), 'spec.md'))) ?? '');
  const { plan: finished, queued } = await updateBoard(paths, async (board) => {
    const plan = findJob(board, id);
    assertOwner(plan, session);
    if (plan.next !== 'queue') throw new FactoryError(`Job ${id} has no approved job list to queue.`);
    const ids = new Map();
    for (const { key, title, body, after, touches } of items) {
      const job = await addJob(paths, board, {
        title,
        kind: 'feature',
        signoff: plan.signoff,
        after: after.map((name) => ids.get(name)),
        touches,
        backlogItem: plan.backlogItem,
        parent: id,
      });
      ids.set(key, job.id);
      const whole = plan.kind === 'product' ? 'product' : 'feature';
      const request = `# ${title}\n\n${body}\n\nPart of the ${whole} in \`docs/factory/jobs/${id}/spec.md\`.\n`;
      await writeFile(join(paths.job(job.id), 'request.md'), request);
      await record(paths, job, `Queued from the plan of ${id}.`);
    }
    complete(plan, 'queue');
    await record(paths, plan, `Queued ${items.length} jobs: ${[...ids.values()].join(', ')}.`);
    return { plan, queued: [...ids.values()] };
  });
  await discardPlanWorktree(context, finished);
  return { queued };
}

/** Ticks the backlog line that a merging job came from, once no other job of that line is unmerged. */
export async function tickBacklog({ paths }, { id, backlogItem: item }) {
  const text = await readText(paths.backlog);
  if (!item || text === null) return;
  const { jobs } = await readBoard(paths);
  if (jobs.some((job) => job.id !== id && job.backlogItem === item && job.stage !== 'merged')) return;
  let isTicked = false;
  const lines = text.split('\n').map((line) => {
    if (isTicked || line.match(OPEN_ITEM)?.[1].trim() !== item) return line;
    isTicked = true;
    return line.replace('[ ]', '[x]');
  });
  if (isTicked) await writeAtomic(paths.backlog, lines.join('\n'));
}

/** What a person can do with a job now. */
function actionsFor(job) {
  if (job.stage === 'merged') return [];
  if (job.stage === 'needs-human') return [`approve ${job.id}`, `rework ${job.id} <note>`];
  return [`run ${job.id}`, `rework ${job.id} <note>`];
}

export async function listJobs({ paths, project }) {
  const { jobs } = await readBoard(paths);
  return {
    jobs: jobs.map((job) => ({
      id: job.id,
      title: job.title,
      stage: job.stage,
      owner: job.owner,
      ownerName: job.ownerName ?? '',
      reason: job.reason,
      waitsFor: job.stage === 'queued' ? blockersOf({ jobs }, job, project) : [],
      pullRequest: job.pr?.url ?? null,
      actions: actionsFor(job),
    })),
  };
}
