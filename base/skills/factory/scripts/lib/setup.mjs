import { constants } from 'node:fs';
import { copyFile, mkdir, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { DEFAULT_LIMITS, findRoot, pathsOf } from './context.mjs';
import { FactoryError } from './errors.mjs';
import { readText, writeAtomic, writeIfMissing } from './files.mjs';
import { tryGit } from './git.mjs';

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
  return { setup, test: hasTests ? 'npm test' : null };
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

async function createState(paths, template) {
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
  try {
    await copyFile(template, paths.dashboard, constants.COPYFILE_EXCL);
    created.push(paths.dashboard);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  await mkdir(paths.jobs, { recursive: true });
  return created.map((path) => relative(paths.root, path).replaceAll('\\', '/'));
}

/**
 * Creates what is missing and never changes what exists.
 * @param {string} cwd
 * @param {{template: string, projectDir?: string}} options the dashboard file, and where Claude Code was started
 */
export async function initialize(cwd, { template, projectDir }) {
  const paths = pathsOf(await findRoot(cwd));
  if (projectDir && relative(await realpath(paths.root), await realpath(projectDir)) !== '') {
    throw new FactoryError(`Start Claude Code in the main checkout, ${paths.root}. It was started in ${projectDir}.`);
  }
  const created = await createState(paths, template);
  const project = await readText(paths.project);
  return {
    root: paths.root,
    created,
    project: project && JSON.parse(project),
    detected: project ? undefined : await detectProject(paths.root),
  };
}

/** Saves what the person confirmed. An option that is not given keeps its value; '' clears a command. */
export async function configure(cwd, { main, setup, test }) {
  const paths = pathsOf(await findRoot(cwd));
  if ((await readText(paths.board)) === null) throw new FactoryError('Run "/forgekit:factory init" first.');
  const text = await readText(paths.project);
  const current = text
    ? JSON.parse(text)
    : { main: null, setup: null, test: null, limits: DEFAULT_LIMITS };
  const given = Object.entries({ main, setup, test }).filter(([, value]) => value !== undefined);
  const project = { ...current, ...Object.fromEntries(given.map(([key, value]) => [key, value || null])) };
  if (!project.main) throw new FactoryError('Say which branch is the main one: --main <branch>');
  await writeAtomic(paths.project, `${JSON.stringify(project, null, 2)}\n`);
  return { project };
}
