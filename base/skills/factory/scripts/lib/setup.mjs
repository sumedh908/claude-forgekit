import { mkdir, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  AUTO_MERGE,
  DEFAULT_LIMITS,
  DEFAULT_PARALLEL,
  DEFAULT_REMOTE,
  ISOLATION,
  MAX_PARALLEL,
  findRoot,
  isParallelMax,
  pathsOf,
  withDefaults,
} from './context.mjs';
import { FactoryError } from './errors.mjs';
import { readText, writeAtomic, writeIfMissing } from './files.mjs';
import { tryGit } from './git.mjs';
import { checkRepository } from './github.mjs';
import { addContainer } from './isolation.mjs';
import { assertCanShare, describeSharing } from './share.mjs';

const IGNORE_ALL = '# Local state of the software factory. This file also ignores itself.\n*\n';
const BACKLOG = `# Factory backlog

\`/forgekit:factory next\` takes the first open item that no job has taken. One line per item:

\`- [ ] <feature>\`
`;
const NPM_PLACEHOLDER_TEST = 'no test specified';

const NODE_SETUP = Object.freeze([
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
  ['yarn.lock', 'yarn install --immutable'],
  ['bun.lock', 'bun install --frozen-lockfile'],
  ['package-lock.json', 'npm ci'],
]);

const OTHER_STACKS = Object.freeze([
  ['go.mod', { test: 'go test ./...' }],
  ['Cargo.toml', { test: 'cargo test' }],
  ['pom.xml', { test: 'mvn -q test' }],
  ['build.gradle', { test: 'gradle test' }],
  ['build.gradle.kts', { test: 'gradle test' }],
  ['pyproject.toml', { test: 'pytest' }],
  ['requirements.txt', { test: 'pytest' }],
  ['Gemfile', { setup: 'bundle install', test: 'bundle exec rake test' }],
]);

const exists = async (root, name) => (await readText(join(root, name))) !== null;

async function detectNode(root) {
  const text = await readText(join(root, 'package.json'));
  if (text === null) return null;
  const { scripts = {} } = JSON.parse(text);
  const hasTests = scripts.test && !scripts.test.includes(NPM_PLACEHOLDER_TEST);
  let setup = null;
  for (const [lockFile, command] of NODE_SETUP) {
    if (!setup && (await exists(root, lockFile))) setup = command;
  }
  const start = ['dev', 'start'].find((name) => scripts[name]);
  return { setup, test: hasTests ? 'npm test' : null, start: start ? `npm run ${start}` : null };
}

/** A first guess at the project's commands. The person confirms or corrects it. */
export async function detectProject(root) {
  const { stdout } = await tryGit(root, ['symbolic-ref', '--short', 'HEAD']);
  const found = { main: stdout.trim() || null, setup: null, test: null };
  const node = await detectNode(root).catch(() => null);
  if (node) return { ...found, ...node };
  for (const [file, commands] of OTHER_STACKS) {
    if (await exists(root, file)) return { ...found, ...commands };
  }
  return found;
}

async function createState(paths) {
  const files = [
    [join(paths.state, '.gitignore'), IGNORE_ALL],
    [join(paths.worktrees, '.gitignore'), IGNORE_ALL],
    [paths.board, `${JSON.stringify({ jobs: [] }, null, 2)}\n`],
    [paths.backlog, BACKLOG],
  ];
  const created = [];
  for (const [path, content] of files) {
    if (await writeIfMissing(path, content)) created.push(path);
  }
  await mkdir(paths.jobs, { recursive: true });
  return created.map((path) => relative(paths.root, path).replaceAll('\\', '/'));
}

/**
 * Creates what is missing and never changes what exists.
 * @param {string} cwd
 * @param {{projectDir?: string}} options where Claude Code was started
 */
export async function initialize(cwd, { projectDir }) {
  const paths = pathsOf(await findRoot(cwd));
  if (projectDir && relative(await realpath(paths.root), await realpath(projectDir)) !== '') {
    throw new FactoryError(`Start Claude Code in the main checkout, ${paths.root}. It was started in ${projectDir}.`);
  }
  const created = await createState(paths);
  const text = await readText(paths.project);
  const project = text && JSON.parse(text);
  const detected = project ? undefined : await detectProject(paths.root);
  const { main } = project ?? detected;
  const { repository, problem, isPublic = null } = main
    ? await checkRepository(paths.root, { remote: project?.remote ?? DEFAULT_REMOTE, main })
    : { repository: null, problem: 'The main branch is not known yet.' };
  const agreed = project?.pullRequests;
  const isAllowed = Boolean(agreed?.allowed && agreed.repository === repository);
  const share = await describeSharing({ paths, project: withDefaults(project ?? {}) });
  const pullRequests = { repository, problem, isAllowed, isPublic };
  return { root: paths.root, created, project, detected, pullRequests, share };
}

function oneOf(option, answer, allowed) {
  if (!allowed.includes(answer)) throw new FactoryError(`Use --${option} ${allowed.join('|')}`);
  return answer;
}

function readParallel(current, answer) {
  const max = Number(answer);
  if (!isParallelMax(max)) throw new FactoryError(`Use --parallel with a number from 1 to ${MAX_PARALLEL}`);
  return { ...DEFAULT_PARALLEL, ...current, max };
}

/** The person's answer about pull requests. It holds only for the repository that they were shown. */
async function readConsent(paths, project, answer) {
  if (answer === 'no') return { allowed: false };
  if (answer !== 'yes') throw new FactoryError('Say yes or no: --pull-requests yes|no');
  const { repository, problem } = await checkRepository(paths.root, project);
  if (problem) throw new FactoryError(`No pull request is possible: ${problem}`);
  return { allowed: true, repository };
}

/** The person's answer about sharing the state. It holds only for the remote that they were shown. */
async function readShare(paths, project, answer) {
  if (oneOf('share', answer, ['yes', 'no']) === 'no') return { allowed: false };
  return { allowed: true, address: await assertCanShare({ paths, project: withDefaults(project) }) };
}

/**
 * Saves what the person confirmed. An option that is not given keeps its value; '' clears a command.
 * @param {string} cwd
 * @param {{main?: string, setup?: string, test?: string, start?: string, remote?: string, 'pull-requests'?: 'yes'|'no',
 *   'auto-merge'?: 'low-risk'|'never', isolation?: 'none'|'container', parallel?: string,
 *   share?: 'yes'|'no'}} options
 * @throws {FactoryError} when pull requests are allowed but not possible, or an answer is not one of these
 */
export async function configure(cwd, { main, setup, test, start, remote, ...answers }) {
  const { 'pull-requests': pullRequests, 'auto-merge': autoMerge, isolation, parallel, share } = answers;
  const paths = pathsOf(await findRoot(cwd));
  if ((await readText(paths.board)) === null) throw new FactoryError('Run "/forgekit:factory init" first.');
  const text = await readText(paths.project);
  const current = text
    ? JSON.parse(text)
    : { main: null, setup: null, test: null, remote: DEFAULT_REMOTE, limits: DEFAULT_LIMITS };
  const given = Object.entries({ main, setup, test, start }).filter(([, value]) => value !== undefined);
  const project = { ...current, ...Object.fromEntries(given.map(([key, value]) => [key, value || null])) };
  if (!project.main) throw new FactoryError('Say which branch is the main one: --main <branch>');
  project.remote = remote || project.remote || DEFAULT_REMOTE;
  if (autoMerge !== undefined) project.autoMerge = oneOf('auto-merge', autoMerge, AUTO_MERGE);
  if (isolation !== undefined) project.isolation = oneOf('isolation', isolation, ISOLATION);
  if (parallel !== undefined) project.parallel = readParallel(project.parallel, parallel);
  if (pullRequests !== undefined) project.pullRequests = await readConsent(paths, project, pullRequests);
  if (share !== undefined) project.share = await readShare(paths, project, share);
  await writeAtomic(paths.project, `${JSON.stringify(project, null, 2)}\n`);
  return isolation === 'container' ? { project, devcontainer: await addContainer(paths.root) } : { project };
}
