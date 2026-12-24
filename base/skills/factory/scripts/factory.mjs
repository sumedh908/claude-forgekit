#!/usr/bin/env node
// Keeps the state of the software factory: jobs, ids, locks, worktrees and merges.
// It prints JSON. It never decides what to build or whether work is good.
// It pushes only after the person has allowed it: `merge` with `configure --pull-requests yes`, and the state and the
// branches of unfinished jobs with `configure --share yes`.

import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openContext } from './lib/context.mjs';
import { findJob, readBoard } from './lib/board.mjs';
import { addNote, approveJob, claimJob, failStep, finishStep, handOff, reworkJob, stopJob } from './lib/control.mjs';
import { FactoryError } from './lib/errors.mjs';
import { assertIsolated } from './lib/isolation.mjs';
import { createJob, listJobs, queueJobs, startNext } from './lib/jobs.mjs';
import { mergeJob } from './lib/merge.mjs';
import { syncPullRequests } from './lib/pull-requests.mjs';
import { reportJobs } from './lib/report.mjs';
import { describeProgress } from './lib/resume.mjs';
import { collectVerdicts, showRound, showScope, startRound } from './lib/review.mjs';
import { configure, initialize } from './lib/setup.mjs';
import { inTurn, isSharing, newsOf, pullState, pushState } from './lib/share.mjs';
import { setTeam } from './lib/team.mjs';
import { ensureWorktree } from './lib/worktree.mjs';

const OPTIONS = Object.freeze({
  session: { type: 'string' },
  'project-dir': { type: 'string' },
  main: { type: 'string' },
  setup: { type: 'string' },
  test: { type: 'string' },
  start: { type: 'string' },
  remote: { type: 'string' },
  'pull-requests': { type: 'string' },
  'auto-merge': { type: 'string' },
  isolation: { type: 'string' },
  parallel: { type: 'string' },
  share: { type: 'string' },
  title: { type: 'string' },
  kind: { type: 'string' },
  request: { type: 'string' },
  signoff: { type: 'boolean' },
  queued: { type: 'boolean' },
  takeover: { type: 'boolean' },
  now: { type: 'boolean' },
  step: { type: 'string' },
  note: { type: 'string' },
  reason: { type: 'string' },
  with: { type: 'string', multiple: true },
  include: { type: 'string', multiple: true },
  exclude: { type: 'string', multiple: true },
  current: { type: 'boolean' },
  'no-new-failures': { type: 'boolean' },
  'new-failure': { type: 'string' },
});

/** Saves the settings and offers them to the team. */
async function configureAndShare(cwd, options) {
  const answer = await configure(cwd, options);
  const context = await openContext(cwd);
  await pullState(context);
  await pushState(context, { withSettings: true });
  return { ...answer, ...newsOf(context) };
}

/** Commands that work before the factory is set up. */
const SETUP_COMMANDS = Object.freeze({
  init: (cwd, options) => initialize(cwd, { projectDir: options['project-dir'] }),
  configure: configureAndShare,
});

const COMMANDS = Object.freeze({
  list: (context) => listJobs(context),
  report: (context) => reportJobs(context),
  resume: (context) => describeProgress(context),
  new: (context, id, options) => createJob(context, options),
  next: (context, id, options) => startNext(context, options),
});

/** Commands that need a job id. */
const JOB_COMMANDS = Object.freeze({
  claim: claimJob,
  handoff: handOff,
  worktree: ensureWorktree,
  done: (context, id, { step }) => finishStep(context, id, step),
  fail: (context, id, { note }) => failStep(context, id, note ?? 'no details.'),
  stop: (context, id, { reason }) => stopJob(context, id, reason),
  note: (context, id, { note }) => addNote(context, id, note),
  team: (context, id, options) => setTeam(context, id, options.with),
  scope: showScope,
  round: (context, id, options) => (options.current ? showRound(context, id) : startRound(context, id, options)),
  verdicts: collectVerdicts,
  merge: (context, id, options) =>
    mergeJob(context, id, { hasNoNewFailures: options['no-new-failures'], failure: options['new-failure'] }),
  queue: queueJobs,
  approve: (context, id, { note }) => approveJob(context, id, note),
  rework: reworkJob,
});

/** Commands that start or continue a job, so they run only where the person wants jobs to run. */
const WORKING_COMMANDS = Object.freeze(['new', 'next', 'claim', 'worktree', 'merge', 'approve', 'rework']);

/** Commands that first look at what happened to the open pull requests on GitHub. */
const SYNCED_COMMANDS = Object.freeze(['list', 'report', 'resume', 'next', 'claim', 'rework']);
/** Commands that create jobs or take any of them, so nobody else in the team may do that at the same moment. */
const CREATING_COMMANDS = Object.freeze(['new', 'next', 'queue']);
/** The same for one job. When it is a job of this checkout, they also work without a connection. */
const TAKING_COMMANDS = Object.freeze(['claim', 'approve', 'rework']);

async function isOwnJob({ paths, project }, id) {
  const { checkout } = findJob(await readBoard(paths), id);
  return Boolean(checkout) && checkout === project.checkout;
}

/** Runs a command between taking over the state of the team and publishing its own changes. */
async function runShared(context, { command, id, options }, action) {
  if (CREATING_COMMANDS.includes(command)) return inTurn(context, { isRequired: true }, action);
  if (TAKING_COMMANDS.includes(command)) {
    return inTurn(context, { isRequired: isSharing(context) && !(await isOwnJob(context, id)) }, action);
  }
  // The end of the gate decides whether the job may be built next to those of the team
  if (command === 'done' && options.step === 'gate') return inTurn(context, { isRequired: false }, action);
  try {
    return await action();
  } finally {
    await pushState(context);
  }
}

async function runCommand(cwd, command, id, options) {
  if (Object.hasOwn(SETUP_COMMANDS, command)) return SETUP_COMMANDS[command](cwd, options);
  const isJobCommand = Object.hasOwn(JOB_COMMANDS, command);
  if (!isJobCommand && !Object.hasOwn(COMMANDS, command)) {
    const known = [SETUP_COMMANDS, COMMANDS, JOB_COMMANDS].flatMap(Object.keys).join(', ');
    throw new FactoryError(`Unknown command "${command ?? ''}". Commands: ${known}.`);
  }
  if (!['list', 'report'].includes(command) && !options.session) {
    throw new FactoryError('Pass the session id: --session <id>');
  }
  if (isJobCommand && !id) throw new FactoryError(`Which job? ${command} <job-id>`);
  const context = await openContext(cwd, options.session);
  if (WORKING_COMMANDS.includes(command)) assertIsolated(context);
  await pullState(context);
  const pullRequestProblem = SYNCED_COMMANDS.includes(command) ? await syncPullRequests(context) : null;
  const action = () => (isJobCommand ? JOB_COMMANDS : COMMANDS)[command](context, id, options);
  const answer = await runShared(context, { command, id, options }, action);
  return { ...answer, ...(pullRequestProblem ? { pullRequestProblem } : {}), ...newsOf(context) };
}

function parse(args) {
  try {
    return parseArgs({ args, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new FactoryError(error.message, { cause: error });
  }
}

/**
 * @param {string[]} args a command, its job id and its options
 * @param {string} cwd any folder of the project
 * @returns {Promise<object>} the answer that the command line prints as JSON
 */
export async function run(args, cwd) {
  const { values, positionals } = parse(args);
  const [command, id] = positionals;
  return runCommand(cwd, command, id, values);
}

if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await run(process.argv.slice(2), process.cwd()), null, 2));
  } catch (error) {
    // A FactoryError is an answer to act on. Anything else is a defect, so its stack helps.
    console.error(error instanceof FactoryError ? `Factory: ${error.message}` : error);
    process.exitCode = 1;
  }
}
