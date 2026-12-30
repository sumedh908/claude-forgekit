// How a job looks on the state branch. What comes from there was written on another machine, by anyone who can push
// to the repository, so it is checked before this machine uses it.

import { KINDS, STAGE_NAMES } from './steps.mjs';
import { blockersOf, describeBlockers } from './schedule.mjs';
import { REVIEWER_NAMES } from './scope.mjs';
import { oneLine } from './status.mjs';

const FORMAT = 1;
/** Stands for the project folder, which is a different one on each machine. */
const ROOT = '{{project}}';
const JOB_ID = /^\d{3,}-[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_ID_LENGTH = 60;
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const JOB_FILE = /^(?:[a-z0-9][\w-]*\/){0,2}[a-z0-9][\w-]*\.md$/i;
/** The only log that is shared: the approver compares with it when tests already failed before the change. */
export const BASELINE_LOG = 'logs/baseline.log';
const STATUSES = Object.freeze(['queued', 'running', 'waiting', 'done']);
const COMMIT_FIELDS = Object.freeze(['base', 'approvedSha', 'mergeCommit', 'sharedHead']);
/** Settings that a teammate may take over after confirming them. What the factory may do is decided by each person. */
const SUGGESTED = Object.freeze({
  text: ['main', 'setup', 'test', 'start'],
  objects: ['limits', 'checks', 'risk', 'parallel'],
});

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTextList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
const isJobId = (id) => typeof id === 'string' && id.length <= MAX_ID_LENGTH && JOB_ID.test(id);

/** Whether a file of a job folder is shared, by its path in that folder. */
export const isSharedFile = (path) => JOB_FILE.test(path) || path === BASELINE_LOG;

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces the project folder in a text, and writes the paths in it with `/`. */
export function toPortableText(text, root) {
  const spellings = [...new Set([root, root.replaceAll('\\', '/')])].map(escaped).join('|');
  return text.replace(new RegExp(`(?:${spellings})([\\\\/][^\\s"'\`<>|]*)?(?![\\w-])`, 'g'), (match, rest = '') =>
    `${ROOT}${rest.replaceAll('\\', '/')}`,
  );
}

export const toLocalText = (text, root) => text.replaceAll(ROOT, () => root.replaceAll('\\', '/'));

/** Applies a change to every text in a JSON value. */
function mapTexts(value, change) {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((item) => mapTexts(item, change));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapTexts(item, change)]));
}

/**
 * @param {object} job
 * @param {{root: string, checkout: string, digest?: string|null}} options `digest` stands for the files of the job, so
 *   that the entry also changes when only a file did
 * @returns {string} the entry of a job on the state branch
 */
export function formatEntry(job, { root, checkout, digest = null }) {
  // `waitsFor` depends on the other jobs and is worked out on each machine
  const { waitsFor, ...shared } = job;
  const entry = { ...shared, checkout: job.checkout || (job.owner ? checkout : '') };
  const portable = mapTexts(entry, (text) => toPortableText(text, root));
  return `${JSON.stringify({ format: FORMAT, digest, job: portable }, null, 2)}\n`;
}

/** Whether a path that an agent will open is one of the shared job files. */
function isJobPath(path) {
  if (path === null || path === undefined) return true;
  const [, id, file] = String(path).match(/^\{\{project\}\}\/docs\/factory\/jobs\/([^/]+)\/(.+)$/) ?? [];
  return isJobId(id) && isSharedFile(file);
}

const isPullRequest = (pr) =>
  pr === null || pr === undefined || (isObject(pr) && Number.isInteger(pr.number) && /^https:\/\/\S+$/.test(pr.url));

function isValidJob(job, id) {
  const branches = new RegExp(`^factory/${escaped(id)}(-rework-\\d+)?$`);
  const commits = COMMIT_FIELDS.map((name) => job[name]).filter((value) => value !== null && value !== undefined);
  const reviewers = [job.reviews, job.team ?? {}, job.passedRound];
  return (
    job.id === id &&
    [job.title, job.owner, job.updated, job.reason].every((text) => typeof text === 'string') &&
    [job.ownerName ?? '', job.checkout ?? ''].every((text) => typeof text === 'string') &&
    KINDS.includes(job.kind) &&
    STAGE_NAMES.includes(job.stage) &&
    STATUSES.includes(job.status) &&
    branches.test(job.branch) &&
    Number.isInteger(job.round) &&
    Array.isArray(job.after) &&
    [...job.after, ...(job.parent ? [job.parent] : [])].every(isJobId) &&
    [job.completed, job.touches ?? []].every(isTextList) &&
    [...reviewers, job.skipReasons, job.attempts, job.attempts?.steps].every(isObject) &&
    reviewers.flatMap(Object.keys).every((name) => REVIEWER_NAMES.includes(name)) &&
    commits.every((commit) => COMMIT.test(commit)) &&
    isPullRequest(job.pr) &&
    [job.evalPlan, job.fix?.earlier, job.fix?.earlierPlan, job.fix?.earlierDesign].every(isJobPath)
  );
}

/**
 * Reads an entry of the state branch.
 * @param {string} text
 * @param {{id: string, root: string}} options the id that its file name says
 * @returns {object|null} the job for this machine, or null when the entry cannot be trusted or read
 */
export function parseEntry(text, { id, root }) {
  if (!isJobId(id)) return null;
  try {
    const { format, job } = JSON.parse(text);
    if (format !== FORMAT || !isObject(job) || !isValidJob(job, id)) return null;
    return mapTexts(job, (value) => toLocalText(value, root));
  } catch {
    return null; // not JSON, or not in this form
  }
}

/** @returns {object} the settings that teammates are offered */
export function suggestedSettings(project) {
  const texts = SUGGESTED.text.filter((name) => typeof project?.[name] === 'string');
  const objects = SUGGESTED.objects.filter((name) => isObject(project?.[name]));
  return Object.fromEntries([...texts, ...objects].map((name) => [name, project[name]]));
}

/** Keeps text of a job from changing the table or the page it is shown in. */
const cell = (text) => oneLine(text).replace(/[\\|`*_[\]<>#@!]/g, '\\$&');

function describeJob(board, job, project) {
  if (job.stage === 'queued') return cell(describeBlockers(blockersOf(board, job, project)) || 'can start');
  if (job.stage === 'merged') return job.finishedAt ? cell(job.finishedAt.slice(0, 10)) : '';
  return cell(job.reason || `${job.next} step`);
}

const TABLE_HEAD = Object.freeze(['| Job | Title | Who | State | Pull request |', '| --- | --- | --- | --- | --- |']);
const INTRO =
  'Written by `/forgekit:factory`. Do not edit or merge this branch. To continue here: `/forgekit:factory resume`.';
const GROUPS = Object.freeze([
  ['Running', ({ status }) => status === 'running'],
  ['Needs a person', ({ status }) => status === 'waiting'],
  ['Waiting in the queue', ({ status }) => status === 'queued'],
  ['Done', ({ status }) => status === 'done'],
]);

/** The page that GitHub shows for the state branch. */
export function renderOverview(board, project) {
  const sections = GROUPS.flatMap(([title, isIn]) => {
    const rows = board.jobs.filter(isIn).map((job) => {
      const link = `[${job.id}](jobs/${job.id}/status.md)`;
      const pullRequest = job.pr ? `[#${job.pr.number}](${job.pr.url})` : '';
      const cells = [link, cell(job.title), cell(job.ownerName), describeJob(board, job, project), pullRequest];
      return `| ${cells.join(' | ')} |`;
    });
    return rows.length ? [`## ${title} (${rows.length})`, '', ...TABLE_HEAD, ...rows, ''] : [];
  });
  return ['# Factory', '', INTRO, '', ...(sections.length ? sections : ['No jobs yet.', ''])].join('\n');
}
