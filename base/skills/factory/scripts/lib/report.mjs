import { join } from 'node:path';
import { readBoard } from './board.mjs';
import { readText } from './files.mjs';
import { commitOf, tryGit } from './git.mjs';
import { baseRefOf, fetchBase } from './remote.mjs';
import { DOCS } from './scope.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after its merge a change is watched for reverts and follow-up fixes. */
const WATCH_DAYS = 28;
const MINUTE_MS = 60_000;
const FIX_SUBJECT = /^(fix|hotfix|bugfix)\b/i;
const JOB_NUMBER = /^#?(\d{3,})\b/;
const FIELD = '\x1f';
const RECORD = '\x1e';

function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null; // a line that was cut off must not hide the others
  }
}

/**
 * Sums the log of the token usage hook by job number. The orchestrator starts each agent's description with it.
 * @param {string|null} text lines of JSON. A later line of the same agent replaces the earlier one
 * @returns {Map<number, {total: number, isEstimate: boolean}>}
 */
export function tokensByJob(text) {
  const entries = new Map();
  (text ?? '').split('\n').forEach((line, index) => {
    const entry = parseLine(line);
    if (entry) entries.set(entry.agentId ?? index, entry);
  });
  const sums = new Map();
  for (const { skill, total, totalEst, source, scope } of entries.values()) {
    const number = Number(String(skill).match(JOB_NUMBER)?.[1]);
    if (!number) continue;
    const sum = sums.get(number) ?? { total: 0, isEstimate: false };
    const isEstimate = sum.isEstimate || source !== 'usage' || scope !== 'run';
    sums.set(number, { total: sum.total + (total ?? totalEst ?? 0), isEstimate });
  }
  return sums;
}

async function commitsSince(root, commit, base) {
  const format = `--format=${RECORD}%H${FIELD}%cI${FIELD}%s${FIELD}%b${FIELD}`;
  const args = ['-c', 'core.quotepath=off', 'log', '--no-merges', '--name-only', format, `${commit}..${base}`];
  const { code, stdout } = await tryGit(root, args);
  if (code !== 0) return null;
  return stdout.split(RECORD).slice(1).map((record) => {
    const [sha, date, subject, body, files] = record.split(FIELD);
    return { sha, date, subject, body, files: files.split('\n').filter(Boolean) };
  });
}

function isRevertOf({ mergeCommit, approvedSha, pr }, { subject, body }) {
  const reverted = body.match(/This reverts commit ([0-9a-f]{7,40})/)?.[1];
  const isNamed = reverted && [mergeCommit, approvedSha].some((sha) => sha?.startsWith(reverted));
  return Boolean(isNamed) || Boolean(pr?.title && subject.startsWith(`Revert "${pr.title}`));
}

/** What happened to a merged change on the main branch since, or null when that is not known. */
async function findFollowUps(root, job, { base, now }) {
  if (job.stage !== 'merged' || !job.mergeCommit || !(await commitOf(root, job.mergeCommit))) return null;
  const commits = await commitsSince(root, job.mergeCommit, base);
  if (!commits) return null;
  const end = Date.parse(job.finishedAt) + WATCH_DAYS * DAY_MS;
  const watched = commits.filter(({ date }) => Date.parse(date) <= end);
  const source = (job.files ?? []).filter((file) => !DOCS.test(file));
  const isFix = ({ subject, files }) => FIX_SUBJECT.test(subject) && files.some((file) => source.includes(file));
  const describe = ({ sha, subject }) => `${sha.slice(0, 7)} ${subject}`;
  const reverts = watched.filter((commit) => isRevertOf(job, commit));
  return {
    reverts: reverts.map(describe),
    possibleFixes: watched.filter((commit) => !reverts.includes(commit) && isFix(commit)).map(describe),
    isWatchOver: now >= end,
  };
}

function describeJob(job, { tokens, followUps }) {
  const { builds = 0, rounds = 0, stops = [] } = job.history ?? {};
  const isTimed = job.startedAt && job.finishedAt;
  return {
    id: job.id,
    title: job.title,
    kind: job.kind,
    stage: job.stage,
    minutes: isTimed ? Math.round((Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / MINUTE_MS) : null,
    builds,
    rounds,
    sentBack: job.history?.sentBack ?? 0,
    stops: stops.map(({ step, cause }) => `${step}: ${cause}`),
    risk: job.risk?.level ?? null,
    wouldMerge: job.wouldMerge ?? null,
    mergedBy: job.mergedBy ?? null,
    tokens: tokens?.total ?? null,
    isTokenEstimate: tokens?.isEstimate ?? null,
    followUps,
  };
}

const share = (part, whole) => (whole ? `${part} of ${whole} (${Math.round((part / whole) * 100)}%)` : 'none yet');

function summarize(jobs, autoMerge) {
  const started = jobs.filter(({ stage }) => stage !== 'queued');
  const merged = jobs.filter(({ mergedBy }) => mergedBy);
  const followed = jobs.filter(({ followUps }) => followUps);
  const judged = jobs.filter(({ wouldMerge }) => wouldMerge !== null);
  const count = (list, test) => share(list.filter(test).length, list.length);
  return {
    autoMerge,
    stoppedForPerson: count(started, ({ stops }) => stops.length > 0),
    mergedByFactory: count(merged, ({ mergedBy }) => mergedBy === 'factory'),
    lowRiskAndTested: count(judged, ({ wouldMerge }) => wouldMerge),
    reverted: count(followed, ({ followUps }) => followUps.reverts.length > 0),
    possiblyFixedLater: count(followed, ({ followUps }) => followUps.possibleFixes.length > 0),
  };
}

const NOTES = Object.freeze([
  `Reverts and fixes are looked for on the main branch for ${WATCH_DAYS} days after the merge.`,
  'A possible fix is a commit whose subject starts with "fix" and that changes a file of the job. It may be unrelated.',
  'Tokens leave out the orchestrator, and may leave out work of an agent that was resumed.',
  'Jobs that an earlier version of the factory ran have fewer figures.',
]);

/**
 * How the jobs of this project went: time, rounds, stops, tokens, who merged them, and what happened afterwards.
 * @param {{paths: object, project: object}} context
 * @param {number} [now] in milliseconds
 */
export async function reportJobs(context, now = Date.now()) {
  const { paths, project } = context;
  const problem = await fetchBase(context);
  const base = await baseRefOf(context);
  const usage = tokensByJob(await readText(join(paths.root, '.claude', 'logs', 'token-usage.jsonl')));
  const board = await readBoard(paths);
  const jobs = [];
  for (const job of board.jobs) {
    const followUps = await findFollowUps(paths.root, job, { base, now });
    jobs.push(describeJob(job, { tokens: usage.get(Number.parseInt(job.id, 10)), followUps }));
  }
  const notes = [
    ...NOTES,
    ...(usage.size ? [] : ['Tokens were not measured: the token-usage-tracker hook has logged nothing here.']),
    ...(problem ? [`The main branch may be out of date: ${problem}`] : []),
  ];
  return { summary: summarize(jobs, project.autoMerge), jobs, notes };
}
