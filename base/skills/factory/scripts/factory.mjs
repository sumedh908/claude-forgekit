#!/usr/bin/env node
// Keeps the state of the software factory: jobs, ids, locks, worktrees and merges.
// It prints JSON. It never decides what to build or whether work is good, and it never pushes.

import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openContext } from './lib/context.mjs';
import { addNote, approveJob, claimJob, failStep, finishStep, reworkJob, stopJob } from './lib/control.mjs';
import { FactoryError } from './lib/errors.mjs';
import { createJob, listJobs, queueJobs, startNext } from './lib/jobs.mjs';
import { mergeJob } from './lib/merge.mjs';
import { collectVerdicts, showRound, showScope, startRound } from './lib/review.mjs';
import { configure, initialize } from './lib/setup.mjs';
import { ensureWorktree } from './lib/worktree.mjs';

const TEMPLATE = fileURLToPath(new URL('../assets/dashboard.html', import.meta.url));

const OPTIONS = Object.freeze({
  session: { type: 'string' },
  'project-dir': { type: 'string' },
  main: { type: 'string' },
  setup: { type: 'string' },
  test: { type: 'string' },
  title: { type: 'string' },
  kind: { type: 'string' },
  request: { type: 'string' },
  signoff: { type: 'boolean' },
  takeover: { type: 'boolean' },
  step: { type: 'string' },
  note: { type: 'string' },
  reason: { type: 'string' },
  include: { type: 'string', multiple: true },
  exclude: { type: 'string', multiple: true },
  current: { type: 'boolean' },
  'no-new-failures': { type: 'boolean' },
  'new-failure': { type: 'string' },
});

/** Commands that work before the factory is set up. */
const SETUP_COMMANDS = Object.freeze({
  init: (cwd, options) => initialize(cwd, { template: TEMPLATE, projectDir: options['project-dir'] }),
  configure,
});

const COMMANDS = Object.freeze({
  list: (context) => listJobs(context),
  new: (context, id, options) => createJob(context, options),
  next: (context, id, options) => startNext(context, options),
});

/** Commands that need a job id. */
const JOB_COMMANDS = Object.freeze({
  claim: claimJob,
  worktree: ensureWorktree,
  done: (context, id, { step }) => finishStep(context, id, step),
  fail: (context, id, { note }) => failStep(context, id, note ?? 'no details.'),
  stop: (context, id, { reason }) => stopJob(context, id, reason),
  note: (context, id, { note }) => addNote(context, id, note),
  scope: showScope,
  round: (context, id, options) => (options.current ? showRound(context, id) : startRound(context, id, options)),
  verdicts: collectVerdicts,
  merge: (context, id, options) =>
    mergeJob(context, id, { hasNoNewFailures: options['no-new-failures'], failure: options['new-failure'] }),
  queue: queueJobs,
  approve: (context, id, { note }) => approveJob(context, id, note),
  rework: reworkJob,
});

async function runCommand(cwd, command, id, options) {
  if (Object.hasOwn(SETUP_COMMANDS, command)) return SETUP_COMMANDS[command](cwd, options);
  const isJobCommand = Object.hasOwn(JOB_COMMANDS, command);
  if (!isJobCommand && !Object.hasOwn(COMMANDS, command)) {
    const known = [SETUP_COMMANDS, COMMANDS, JOB_COMMANDS].flatMap(Object.keys).join(', ');
    throw new FactoryError(`Unknown command "${command ?? ''}". Commands: ${known}.`);
  }
  if (command !== 'list' && !options.session) throw new FactoryError('Pass the session id: --session <id>');
  if (isJobCommand && !id) throw new FactoryError(`Which job? ${command} <job-id>`);
  const context = await openContext(cwd, options.session);
  return (isJobCommand ? JOB_COMMANDS : COMMANDS)[command](context, id, options);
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
