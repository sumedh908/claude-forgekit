// Shares the state of the factory with the team through a branch of the repository. The files in docs/factory stay
// the working copy: changes of others are taken over before a command, and the own ones are published after it.

import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readBoard, updateBoard } from './board.mjs';
import { FactoryError } from './errors.mjs';
import { readText, writeAtomic } from './files.mjs';
import { commitOf, tryGit } from './git.mjs';
import { withLock } from './lock.mjs';
import { blockersOf } from './schedule.mjs';
import {
  BASELINE_LOG,
  formatEntry,
  isSharedFile,
  parseEntry,
  renderOverview,
  suggestedSettings,
  toLocalText,
  toPortableText,
} from './share-format.mjs';
import { fetchTip, listFiles, pushTip, readBlobs, readTip, writeCommit } from './state-branch.mjs';
import { oneLine } from './status.mjs';
import { removeWorktree } from './worktree.mjs';

const SHARE_LOCK = Object.freeze({ label: 'an exchange of the shared state', timeoutMs: 300_000, pollMs: 50 });
const TURN_FILE = 'turn.json';
/** After this time a turn counts as abandoned, because taking a job needs only seconds. */
const TURN_MS = 120_000;
const TURN_POLL_MS = 1500;
const MAX_ATTEMPTS = 8;
const MAX_FILE_LENGTH = 1024 * 1024;
const MAX_LOG_LENGTH = 200 * 1024;
const ENTRY = /^board\/([^/]+)\.json$/;
const BACKLOG = 'backlog.md';
const SETTINGS = 'project.json';
const NOTHING = Object.freeze({ jobs: {}, backlog: null });

export const isSharing = ({ project }) => Boolean(project.share?.allowed);

const hashOf = (text) => createHash('sha256').update(text).digest('hex');

/** What this checkout last exchanged: the blob and the local hash of each job, and the blob of the backlog. */
async function readSynced({ paths }) {
  return { ...structuredClone(NOTHING), ...JSON.parse((await readText(paths.synced)) ?? '{}') };
}

const saveSynced = ({ paths }, synced) => writeAtomic(paths.synced, `${JSON.stringify(synced, null, 2)}\n`);

/** @returns {Promise<string|null>} the address that the remote has now */
export async function remoteAddress({ paths, project }) {
  const { code, stdout } = await tryGit(paths.root, ['remote', 'get-url', project.remote]);
  return code === 0 ? stdout.trim() : null;
}

async function findObstacle(context) {
  if ((await remoteAddress(context)) === context.project.share.address) return null;
  return `the remote "${context.project.remote}" is not the one you allowed. Run "/forgekit:factory init" again`;
}

// --- Taking over what others did ---

/** The shared files of a job folder, by path. */
async function readJobFiles({ paths }, job) {
  const folder = paths.job(job.id);
  const names = await readdir(folder, { recursive: true }).catch(() => []);
  const wanted = names.map((name) => name.replaceAll('\\', '/')).filter(isSharedFile);
  const files = new Map();
  for (const name of wanted.filter((path) => path !== BASELINE_LOG || job.baseline?.code)) {
    const text = await readText(join(folder, name));
    if (name === BASELINE_LOG) files.set(name, text.slice(-MAX_LOG_LENGTH));
    else if (text.length <= MAX_FILE_LENGTH) files.set(name, text);
  }
  return files;
}

/** The entry of a job as it is here now, with its files. Those of a merged job do not change any more. */
async function describeLocal(context, job) {
  const { paths, project } = context;
  const texts = job.stage === 'merged' ? [] : [...(await readJobFiles(context, job))];
  const sorted = texts.sort(([a], [b]) => (a < b ? -1 : 1));
  const portable = sorted.map(([name, text]) => [name, toPortableText(text, paths.root)]);
  const digest = portable.length ? hashOf(JSON.stringify(portable)) : null;
  const entry = formatEntry(job, { root: paths.root, checkout: project.checkout, digest });
  return { job, entry, hash: hashOf(entry) };
}

/** The jobs that differ from what was last exchanged. */
async function findChanged(context, jobs, synced) {
  const described = [];
  for (const job of jobs) described.push(await describeLocal(context, job));
  return described.filter(({ job, hash }) => hash !== synced.jobs[job.id]?.hash);
}

/** Makes the shared files of a job folder the same as on the branch. */
async function replaceJobFiles(context, job, shared) {
  const folder = context.paths.job(job.id);
  await mkdir(folder, { recursive: true });
  for (const name of (await readJobFiles(context, job)).keys()) {
    if (!shared.has(name)) await rm(join(folder, name), { force: true });
  }
  for (const [name, text] of shared) await writeAtomic(join(folder, name), toLocalText(text, context.paths.root));
}

async function keepAside({ paths }, id) {
  const target = join(paths.state, 'kept', `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await cp(paths.job(id), target, { recursive: true }).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  return target;
}

/** The entries of the branch that this checkout has not seen, with their files. */
async function readNews(context, tip, synced) {
  const files = await listFiles(context, tip);
  const entries = [...files].map(([path, blob]) => ({ id: path.match(ENTRY)?.[1], blob })).filter(({ id }) => id);
  const fresh = entries.filter(({ id, blob }) => synced.jobs[id]?.blob !== blob);
  const own = fresh.map(({ id, blob }) => {
    const prefix = `jobs/${id}/`;
    const paths = [...files].filter(([path]) => path.startsWith(prefix) && isSharedFile(path.slice(prefix.length)));
    return { id, blob, files: paths.map(([path, content]) => [path.slice(prefix.length), content]) };
  });
  const backlog = files.get(BACKLOG) === synced.backlog ? null : files.get(BACKLOG);
  const texts = await readBlobs(context, [
    ...own.flatMap((entry) => [entry.blob, ...entry.files.map(([, blob]) => blob)]),
    ...(backlog ? [backlog] : []),
  ]);
  return {
    entries: own.map((entry) => ({
      ...entry,
      job: parseEntry(texts.get(entry.blob), { id: entry.id, root: context.paths.root }),
      files: new Map(entry.files.map(([path, blob]) => [path, texts.get(blob)])),
    })),
    backlog: backlog && { blob: backlog, text: texts.get(backlog) },
  };
}

/** Takes over one job in the board. Its latest writer on the branch wins, and local files that differ are kept. */
async function acceptEntry(context, board, synced, { id, blob, job, files }) {
  const { checkout } = context.project;
  if (!job) {
    context.news.ignored.push(id);
    return;
  }
  const index = board.jobs.findIndex((candidate) => candidate.id === id);
  const local = board.jobs[index];
  const isChanged = Boolean(local) && (await findChanged(context, [local], synced)).length > 0;
  if (isChanged && job.checkout === checkout && job.stage !== 'merged') {
    // Written by this checkout, which ended before it could note that. The local job is the same or newer.
    synced.jobs[id] = { blob, hash: null };
    return;
  }
  const isLost = Boolean(local?.owner) && local.checkout === checkout && job.checkout !== checkout;
  if (job.stage !== 'merged' && (isChanged || isLost)) {
    const kept = await keepAside(context, id);
    context.news.takenOver.push({ id, by: job.ownerName || 'a teammate', kept });
  }
  await replaceJobFiles(context, job, files);
  if (local) board.jobs[index] = job;
  else board.jobs.push(job);
  synced.jobs[id] = { blob, hash: (await describeLocal(context, job)).hash };
}

/** An item that one person ticked and another one's edit kept open is done. */
function dropTickedTwins(text) {
  const lines = text.split('\n');
  const ticked = new Set(lines.flatMap((line) => line.match(/^\s*[-*] \[x\] (.+)$/i)?.[1].trim() ?? []));
  return lines.filter((line) => !ticked.has(line.match(/^\s*[-*] \[ \] (.+)$/)?.[1].trim())).join('\n');
}

/** Combines the backlog of the team with the local edits since the last exchange. */
async function mergeBacklog({ paths }, theirs) {
  const base = (await readText(paths.syncedBacklog)) ?? '';
  const local = (await readText(paths.backlog)) ?? '';
  await writeAtomic(paths.syncedBacklog, theirs);
  if (local === base || local === theirs) return writeAtomic(paths.backlog, theirs);
  const older = `${paths.syncedBacklog}.base`;
  await writeAtomic(older, base);
  const args = ['merge-file', '-p', '--union', paths.backlog, older, paths.syncedBacklog];
  const { code, stdout } = await tryGit(paths.root, args);
  await rm(older, { force: true });
  if (code !== 0) throw new FactoryError('The backlog of the team could not be combined with yours.');
  return writeAtomic(paths.backlog, dropTickedTwins(stdout));
}

const byNumber = (a, b) => Number.parseInt(a.id, 10) - Number.parseInt(b.id, 10) || a.id.localeCompare(b.id);

/** Takes over the changes of others from the fetched commit. */
async function accept(context, tip) {
  const synced = await readSynced(context);
  const { entries, backlog } = await readNews(context, tip, synced);
  if (!entries.length && !backlog) return;
  await updateBoard(context.paths, async (board) => {
    for (const entry of entries) await acceptEntry(context, board, synced, entry);
    board.jobs.sort(byNumber);
    for (const job of board.jobs.filter(({ stage }) => stage === 'queued')) {
      job.waitsFor = blockersOf(board, job, context.project);
    }
  });
  if (backlog) {
    await mergeBacklog(context, backlog.text);
    synced.backlog = backlog.blob;
  }
  await saveSynced(context, synced);
  const merged = entries.filter(({ job }) => job?.stage === 'merged');
  for (const { id } of merged) await removeWorktree(context.paths, id);
}

/** @returns {Promise<string|null>} why the state of the team could not be read, or null */
async function pull(context) {
  const obstacle = await findObstacle(context);
  if (obstacle) return obstacle;
  const { tip, problem } = await fetchTip(context);
  if (!problem) await accept(context, tip);
  return problem;
}

// --- Publishing what happened here ---

/** Pushes the commits of unfinished jobs, so that a teammate can continue them. */
async function pushBranches(context, jobs) {
  const { paths, project } = context;
  const problems = [];
  for (const { id, branch, base, sharedHead } of jobs.filter((job) => job.base && job.stage !== 'merged')) {
    const head = await commitOf(paths.root, `refs/heads/${branch}`);
    if (!head || head === base || head === sharedHead) continue;
    const { code, stderr } = await tryGit(paths.root, ['push', project.remote, `${head}:refs/heads/${branch}`]);
    if (code !== 0) problems.push(`the push of ${branch} was refused: ${oneLine(stderr)}`);
    else {
      await updateBoard(paths, (board) => {
        const job = board.jobs.find((candidate) => candidate.id === id);
        Object.assign(job, { sharedHead: head, isPushed: true });
      });
    }
  }
  return problems;
}

/** The files of a job on the branch, with null for those that are gone. */
async function describeJobFiles(context, job, published) {
  const prefix = `jobs/${job.id}/`;
  const files = new Map([...published.keys()].filter((path) => path.startsWith(prefix)).map((path) => [path, null]));
  for (const [name, text] of await readJobFiles(context, job)) {
    files.set(`${prefix}${name}`, toPortableText(text, context.paths.root));
  }
  return files;
}

/** What differs from the branch: files to write, and what to remember once they are published. */
async function collectChanges(context, tip, { turn, withSettings }) {
  const { paths, project } = context;
  const synced = await readSynced(context);
  const published = await listFiles(context, tip);
  const board = await readBoard(paths);
  const changed = await findChanged(context, board.jobs, synced);
  const changes = new Map();
  for (const { job, entry } of changed) {
    for (const [path, text] of await describeJobFiles(context, job, published)) changes.set(path, text);
    changes.set(`board/${job.id}.json`, entry);
  }
  const backlog = (await readText(paths.backlog)) ?? '';
  const isBacklogChanged = !published.has(BACKLOG) || backlog !== (await readText(paths.syncedBacklog));
  if (isBacklogChanged) changes.set(BACKLOG, backlog);
  if (withSettings) changes.set(SETTINGS, `${JSON.stringify(suggestedSettings(project), null, 2)}\n`);
  if (changes.size || !tip) changes.set('README.md', renderOverview(board, project));
  if (turn && (await readTurn(context, published))?.token === turn) changes.set(TURN_FILE, null);
  const remember = async (blobs) => {
    for (const { job, hash } of changed) synced.jobs[job.id] = { blob: blobs.get(`board/${job.id}.json`), hash };
    if (isBacklogChanged) {
      synced.backlog = blobs.get(BACKLOG);
      await writeAtomic(paths.syncedBacklog, backlog);
    }
    await saveSynced(context, synced);
  };
  const ids = changed.map(({ job }) => job.id).join(', ');
  return { changes, remember, message: ids ? `update ${ids}` : 'update the factory' };
}

/**
 * Pushes a commit on top of the last known one. When somebody else was first, takes over their changes and tries again.
 * @param {object} context
 * @param {(tip: string|null) => Promise<{changes: Map, message: string, remember?: Function}|null>} prepare is asked
 *   again for every attempt. Null means that there is nothing to push
 * @returns {Promise<string|null>} what went wrong, or null
 */
async function pushChanges(context, prepare) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const tip = await readTip(context);
    const update = await prepare(tip);
    if (!update?.changes.size) return null;
    const { commit, blobs } = await writeCommit(context, tip, update);
    const refusal = await pushTip(context, commit);
    if (!refusal) {
      await update.remember?.(blobs);
      return null;
    }
    const problem = await pull(context);
    if (problem) return problem;
    if ((await readTip(context)) === tip) return `the push was refused: ${oneLine(refusal)}`;
  }
  return 'others kept changing it at the same time';
}

async function push(context, options = {}) {
  const obstacle = await findObstacle(context);
  if (obstacle) return obstacle;
  const synced = await readSynced(context);
  const { jobs } = await readBoard(context.paths);
  const changed = await findChanged(context, jobs, synced);
  const problems = await pushBranches(context, changed.map(({ job }) => job));
  const problem = await pushChanges(context, (tip) => collectChanges(context, tip, options));
  return [...problems, ...(problem ? [problem] : [])].join('; ') || null;
}

// --- Taking turns ---

async function readTurn(context, files) {
  const blob = files.get(TURN_FILE);
  if (!blob) return null;
  try {
    return JSON.parse((await readBlobs(context, [blob])).get(blob));
  } catch {
    return null; // nobody can hold a turn that cannot be read
  }
}

const isTurnOver = (turn) => !turn || !(Math.abs(Date.now() - Date.parse(turn.at)) < TURN_MS);

/**
 * Reserves the branch for a moment, so that two people never take the same job or number.
 * @returns {Promise<{token?: string, problem: string|null}>}
 */
async function takeTurn(context) {
  const token = randomUUID();
  const deadline = Date.now() + 2 * TURN_MS;
  while (Date.now() < deadline) {
    let isTaken = false;
    const problem = await pushChanges(context, async (tip) => {
      isTaken = !isTurnOver(await readTurn(context, await listFiles(context, tip)));
      if (isTaken) return null;
      const turn = JSON.stringify({ token, at: new Date().toISOString() });
      return { changes: new Map([[TURN_FILE, `${turn}\n`]]), message: 'reserve' };
    });
    if (problem || !isTaken) return { token, problem };
    await sleep(TURN_POLL_MS);
    const pullProblem = await pull(context);
    if (pullProblem) return { problem: pullProblem };
  }
  return { problem: 'a teammate is still taking a job' };
}

// --- What commands use ---

const exchange = (context, action) => withLock(context.paths.shareLock, SHARE_LOCK, action);

function note(context, problem) {
  if (problem) context.news.problem = `The state could not be shared: ${problem}.`;
  return problem;
}

/** Takes over what the team did. A problem is noted, so that the own jobs can go on without a connection. */
export async function pullState(context) {
  if (isSharing(context)) note(context, await exchange(context, () => pull(context)));
}

/** Publishes what happened here. What fails is published with the next command. */
export async function pushState(context, options) {
  if (isSharing(context)) note(context, await exchange(context, () => push(context, options)));
}

/**
 * Runs an action that takes or creates jobs while nobody else in the team can.
 * @template T
 * @param {object} context
 * @param {{isRequired: boolean}} options whether the action must not run when the branch cannot be reached
 * @param {() => Promise<T>} action
 * @returns {Promise<T>}
 * @throws {FactoryError} when it is required and not possible
 */
export async function inTurn(context, { isRequired }, action) {
  if (!isSharing(context)) return action();
  return exchange(context, async () => {
    const { token, problem } = await takeTurn(context);
    if (note(context, problem) && isRequired) {
      throw new FactoryError(
        `${context.news.problem} Taking or creating a job needs it, so that nobody else takes the same one. ` +
          'Jobs that already run here can go on.',
      );
    }
    try {
      return await action();
    } finally {
      note(context, await push(context, { turn: token }));
    }
  });
}

/** What the person has to know about the exchange, to add to the answer of a command. */
export function newsOf({ news }) {
  return {
    ...(news.problem ? { shareProblem: news.problem } : {}),
    ...(news.takenOver.length ? { takenOver: news.takenOver } : {}),
    ...(news.ignored.length ? { ignoredEntries: [...new Set(news.ignored)] } : {}),
  };
}

/**
 * What `init` tells about sharing.
 * @param {{paths: object, project: object}} context
 * @returns {Promise<{address: string|null, isAllowed: boolean, problem: string|null, hasState: boolean,
 *   suggested: object|null}>} `suggested` are the settings of the team, for the person to confirm
 */
export async function describeSharing(context) {
  const address = await remoteAddress(context);
  if (!address) return { address, isAllowed: false, problem: 'there is no remote', hasState: false, suggested: null };
  const { tip, problem } = await fetchTip(context);
  const files = await listFiles(context, tip);
  const blob = files.get(SETTINGS);
  let suggested = null;
  try {
    if (blob) suggested = suggestedSettings(JSON.parse((await readBlobs(context, [blob])).get(blob)));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error; // settings that cannot be read are not offered
  }
  const { share } = context.project;
  const isAllowed = Boolean(share?.allowed && share.address === address);
  return { address, isAllowed, problem, hasState: Boolean(tip), suggested };
}

/**
 * Checks that sharing can start.
 * @returns {Promise<string>} the address of the remote
 * @throws {FactoryError} when the branch cannot be used, or has other jobs with the ids of local ones
 */
export async function assertCanShare(context) {
  const { address, problem } = await describeSharing(context);
  if (problem) throw new FactoryError(`The state cannot be shared: ${problem}.`);
  const synced = await readSynced(context);
  const files = await listFiles(context, await readTip(context));
  const { jobs } = await readBoard(context.paths);
  const twins = jobs.filter(({ id }) => !synced.jobs[id] && files.has(`board/${id}.json`)).map(({ id }) => id);
  if (!twins.length) return address;
  throw new FactoryError(
    `The team already has other jobs named ${twins.join(', ')}. Finish these here before you share.`,
  );
}
