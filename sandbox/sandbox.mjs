#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { CASES } from './cases.mjs';

const exec = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const WORKING_TREE = 'working-tree';
const GIT_IDENTITY = ['-c', 'user.name=Sandbox', '-c', 'user.email=sandbox@example.com', '-c', 'core.autocrlf=false'];
const ALLOWED_TOOLS = [
  'Read', 'Grep', 'Glob', 'Agent', 'TaskStop', 'Bash',
  ...['src', 'test', 'docs'].flatMap((folder) => [`Edit(${folder}/**)`, `Edit(/${folder}/**)`]),
];
const RUN_TIMEOUT_MS = 20 * 60 * 1000;

/** What a sandbox can contain: a base project, then uncommitted changes, or a folder with factory jobs. */
export const SETUPS = Object.freeze({
  shop: { project: 'shop' },
  defects: { project: 'shop', changes: 'defects' },
  factory: { project: 'shop', jobs: 'factory' },
  systems: { project: 'systems' },
  tenants: { project: 'tenants' },
  empty: { project: 'empty' },
  product: { project: 'empty', jobs: 'product' },
});
const DEFAULT_SETUP = 'shop';

const USAGE = `Usage: node sandbox/sandbox.mjs create [--kit <git ref>] [--setup ${Object.keys(SETUPS).join('|')}]
       node sandbox/sandbox.mjs run <case> [--kit <git ref>]... [--runs <n>] [--parallel <n>]
       node sandbox/sandbox.mjs list

--kit is a commit, tag or branch of this repository. Without it, the kit in the working tree is used.`;

const git = async (dir, ...args) => (await exec('git', [...GIT_IDENTITY, ...args], { cwd: dir })).stdout.trim();

/**
 * Makes the kit of a git ref available as a folder.
 * @param {string} ref a git ref, or `working-tree`
 * @param {string} outDir where an older kit is unpacked
 * @returns {Promise<string>} the root folder of that kit
 */
export async function prepareKit(ref, outDir) {
  if (ref === WORKING_TREE) return ROOT;
  const dir = join(outDir, 'kit');
  await mkdir(dir, { recursive: true });
  await git(ROOT, 'archive', '--format=tar', '-o', join(outDir, 'kit.tar'), ref);
  await exec('tar', ['-xf', '../kit.tar'], { cwd: dir });
  await symlink(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

async function addWorktree(project, job, change) {
  const worktree = join(project, '.worktrees', job);
  await git(project, 'worktree', 'add', '-q', worktree, '-b', `factory/${job}`);
  await cp(change, worktree, { recursive: true });
  await git(worktree, 'add', '-A');
  await git(worktree, 'commit', '-qm', `feat: change of job ${job}`);
}

/** Adds each job of a folder. A job that is not built yet has no `change`, and `main` goes into the main checkout. */
async function addFactoryJobs(project, folder) {
  const entries = await readdir(join(HERE, folder));
  for (const job of entries.filter((name) => name !== 'main')) {
    const change = join(HERE, folder, job, 'change');
    if (existsSync(change)) await addWorktree(project, job, change);
    const jobDir = join(project, 'docs', 'factory', 'jobs', job);
    await cp(join(HERE, folder, job, 'job'), jobDir, { recursive: true });
    await mkdir(join(jobDir, 'round-1'), { recursive: true });
  }
  if (entries.includes('main')) await cp(join(HERE, folder, 'main'), project, { recursive: true });
}

/**
 * Creates a project as a git repository with the kit installed.
 * @param {string} project folder to create
 * @param {{ kitDir: string, setup?: string }} options `setup` is a name in `SETUPS`
 * @returns {Promise<string>} the commit that changes under test start from
 */
export async function createProject(project, { kitDir, setup = DEFAULT_SETUP }) {
  const { project: source, changes, jobs } = SETUPS[setup];
  await cp(join(HERE, source), project, { recursive: true });
  await git(project, 'init', '-q', '-b', 'main');
  await git(project, 'add', '-A');
  await git(project, 'commit', '-qm', `feat: add ${source}`);
  await exec(process.execPath, [join(kitDir, 'bin', 'forgekit.mjs'), '--all', '--yes', '--dir', project]);
  await git(project, 'add', '-A');
  await git(project, 'commit', '-qm', 'chore: install the kit');
  const base = await git(project, 'rev-parse', 'HEAD');
  if (changes) await cp(join(HERE, changes), project, { recursive: true });
  if (jobs) await addFactoryJobs(project, jobs);
  return base;
}

/**
 * Reads the outcome from the stream-json output of `claude -p`.
 * @param {string} output
 * @returns {{ ok: boolean, text: string, cost: number, severities: Record<string, number> }} `ok` is false if the run
 *   did not finish or reported an error, so that a failed run never counts as one without findings
 */
export function summarize(output) {
  const line = output.split('\n').findLast((entry) => entry.includes('"type":"result"'));
  if (!line) return { ok: false, text: 'no result', cost: 0, severities: {} };
  const { is_error: isError, result = '', total_cost_usd: cost = 0 } = JSON.parse(line);
  const severities = {};
  for (const [, severity] of result.matchAll(/^\s*- .*? — (CRITICAL|HIGH|MEDIUM|LOW) — /gm)) {
    severities[severity] = (severities[severity] ?? 0) + 1;
  }
  return { ok: !isError, text: result, cost, severities };
}

function runClaude(project, { agent, prompt }) {
  // Without these variables the run does not take itself for a part of the session that started it
  const { CLAUDECODE, CLAUDE_CODE_ENTRYPOINT, ...env } = process.env;
  const args = ['-p', '--output-format', 'stream-json', '--verbose', ...(agent ? ['--agent', agent] : []), '--allowedTools', ...ALLOWED_TOOLS];
  return new Promise((done, fail) => {
    const child = spawn('claude', args, { cwd: project, env, timeout: RUN_TIMEOUT_MS, stdio: ['pipe', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.on('error', fail).on('close', () => done(output));
    child.stdin.end(prompt);
  });
}

async function runCase(name, { kits, runs, parallel, outDir }) {
  const { setup, agent, prompt, expect } = CASES[name];
  const jobs = [];
  for (const [index, kit] of kits.entries()) {
    const kitOut = join(outDir, `${index + 1}-${kit.replace(/[^\w.-]/g, '_')}`);
    const kitDir = await prepareKit(kit, kitOut);
    for (let run = 1; run <= runs; run += 1) jobs.push({ kit, kitDir, run, project: join(kitOut, `run-${run}`) });
  }
  process.stdout.write(`Expected: ${expect}\nResults in ${outDir}\n\n`);
  const next = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const base = await createProject(job.project, { kitDir: job.kitDir, setup });
      const filled = prompt.replaceAll('{{PROJECT}}', job.project.replaceAll('\\', '/')).replaceAll('{{BASE}}', base);
      const output = await runClaude(job.project, { agent, prompt: filled });
      const { ok, text, cost, severities } = summarize(output);
      await writeFile(`${job.project}.jsonl`, output);
      await writeFile(`${job.project}.md`, text);
      if (!ok) process.exitCode = 1;
      const outcome = ok ? JSON.stringify(severities) : `FAILED: ${text.slice(0, 200)}`;
      process.stdout.write(`${job.kit} run ${job.run}: ${outcome} | ${text.split('\n')[0].slice(0, 80)} | $${cost.toFixed(2)}\n`);
    }
  };
  await Promise.all(Array.from({ length: parallel }, next));
}

const positive = (name, value) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`--${name} must be a positive integer`);
  return number;
};

async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      kit: { type: 'string', multiple: true, default: [WORKING_TREE] },
      setup: { type: 'string', default: DEFAULT_SETUP },
      runs: { type: 'string', default: '1' },
      parallel: { type: 'string', default: '4' },
    },
  });
  const [command, name] = positionals;
  if (command === 'list') {
    for (const [id, { expect }] of Object.entries(CASES)) process.stdout.write(`${id}: ${expect}\n`);
    return;
  }
  const isRun = command === 'run' && Object.hasOwn(CASES, name ?? '');
  const isCreate = command === 'create' && Object.hasOwn(SETUPS, values.setup);
  if (!isRun && !isCreate) throw new Error(USAGE);
  const runs = positive('runs', values.runs);
  const parallel = positive('parallel', values.parallel);
  // Outside this repository, because Claude Code would also load the CLAUDE.md of a parent folder.
  // The real path, because Claude Code refuses writes to short Windows paths such as C:\Users\NAME~1.
  const outDir = await realpath(await mkdtemp(join(tmpdir(), 'forgekit-sandbox-')));
  if (isRun) {
    await runCase(name, { kits: values.kit, runs, parallel, outDir });
    return;
  }
  const project = join(outDir, SETUPS[values.setup].project);
  await createProject(project, { kitDir: await prepareKit(values.kit[0], outDir), setup: values.setup });
  process.stdout.write(`${project}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
