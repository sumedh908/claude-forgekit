import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_DEPTH = 8;
const MAX_FOLDERS = 5000;

const GENERAL = Object.freeze(['clean-code', 'documentation', 'performance', 'security', 'testing']);

/** Dependencies, build output and caches. Folders that start with a dot are skipped as well. */
const SKIPPED_FOLDERS = Object.freeze([
  'node_modules',
  'vendor',
  'dist',
  'build',
  'out',
  'target',
  'obj',
  'coverage',
  'venv',
  '__pycache__',
]);

const FILE_PATTERNS = Object.freeze([
  [/\.tsx?$|^tsconfig\.json$/, 'typescript'],
  [/\.[mc]?js$/, 'javascript'],
  [/\.py$|^(requirements\.txt|pyproject\.toml|setup\.py|Pipfile)$/, 'python'],
  [/\.go$|^go\.mod$/, 'go'],
  [/\.rs$|^Cargo\.toml$/, 'rust'],
  [/\.java$|^(pom\.xml|build\.gradle|build\.gradle\.kts)$/, 'java'],
  [/\.php$|^composer\.json$/, 'php'],
  [/\.(cs|csproj|sln|slnx)$/, 'csharp'],
  [/\.(tf|tfvars)$/, 'terraform'],
  [/\.vue$/, 'vue'],
  [/\.svelte$/, 'svelte'],
  [/^schema\.prisma$/, 'prisma'],
  [/^angular\.json$/, 'angular'],
]);

const DEPENDENCIES = Object.freeze({
  '@angular/core': ['angular'],
  '@nestjs/core': ['node'],
  '@prisma/client': ['prisma'],
  express: ['express', 'node'],
  fastify: ['node'],
  hono: ['node'],
  koa: ['node'],
  next: ['nextjs', 'react'], // nextjs.md builds on react.md
  prisma: ['prisma'],
  react: ['react'],
  svelte: ['svelte'],
  vue: ['vue'],
});

const FRONTEND = Object.freeze(['angular', 'nextjs', 'react', 'svelte', 'vue']);

/** Rules about a kind of code rather than a stack. They follow the `paths:` of each rule. */
const CONTEXT_FILES = Object.freeze([
  [/\.(controller|router)\.[jt]s$|\.handler\.ts$/, 'api-conventions'],
  [/service.*\.(py|ts|js)$|Service.*\.(java|cs)$|_service\.go$/, 'data-integrity'],
  [/^Jenkinsfile$|\.(tf|tfvars)$/, 'infra-cicd'],
]);
const CONTEXT_FOLDERS = Object.freeze([
  [/^(api|routes|controllers|handlers|endpoints)$/, 'api-conventions'],
  [/^(services|jobs|tasks|workers)$/, 'data-integrity'],
  [/^(terraform|jenkins)$/, 'infra-cicd'],
]);
const ROOT_INFRA = Object.freeze(['.gitlab-ci.yml', 'k8s', 'helm']);

const rulesOf = (table) => table.map(([, rule]) => rule);
const STACK_RULES = Object.freeze([
  ...new Set([...rulesOf(FILE_PATTERNS), ...Object.values(DEPENDENCIES).flat()]),
]);

/** Every rule that detection can return, so that a test can compare it with the manifest. */
export const DETECTABLE_RULES = Object.freeze(
  [...new Set([...GENERAL, ...STACK_RULES, ...rulesOf(CONTEXT_FILES), ...rulesOf(CONTEXT_FOLDERS)])].map(
    (rule) => `rule:${rule}`,
  ),
);

/** Lists a folder in name order. One that may not be read, or that has just gone, counts as empty. */
async function listFolder(root, folder) {
  try {
    const entries = await readdir(join(root, folder), { withFileTypes: true });
    return entries
      .map((entry) => ({ entry, name: entry.name, path: folder ? `${folder}/${entry.name}` : entry.name }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch (error) {
    if (folder && ['EACCES', 'EPERM', 'ENOENT'].includes(error.code)) return [];
    throw error;
  }
}

const isScanned = (name) => !name.startsWith('.') && !SKIPPED_FOLDERS.includes(name);

/** Walks level by level, so the limits cut off the deepest folders first. Links are not followed. */
async function scan(root, maxFolders) {
  const files = [];
  const folders = [];
  let level = [''];
  let budget = maxFolders;
  let isPartial = false;
  for (let depth = 0; level.length && depth <= MAX_DEPTH; depth += 1) {
    if (level.length > budget) isPartial = true;
    const visited = level.slice(0, budget);
    budget -= visited.length;
    const found = (await Promise.all(visited.map((folder) => listFolder(root, folder)))).flat();
    files.push(...found.filter(({ entry }) => entry.isFile()));
    const next = found.filter(({ entry, name }) => entry.isDirectory() && isScanned(name));
    folders.push(...next);
    level = next.map(({ path }) => path);
  }
  return { files, folders, isPartial };
}

function matches(items, table) {
  return items.flatMap(({ name, path }) =>
    table.filter(([pattern]) => pattern.test(name)).map(([, rule]) => [rule, path]),
  );
}

async function packageRules(root, path) {
  let names;
  try {
    const content = JSON.parse(await readFile(join(root, path), 'utf8'));
    names = Object.keys({ ...content.dependencies, ...content.devDependencies, ...content.peerDependencies });
  } catch {
    // Detection only suggests rules, so an unreadable package.json must not stop the install
    return [];
  }
  const found = names
    .filter((name) => Object.hasOwn(DEPENDENCIES, name))
    .flatMap((name) => DEPENDENCIES[name].map((rule) => [rule, `${path} (${name})`]));
  const isFrontend = found.some(([rule]) => FRONTEND.includes(rule));
  return isFrontend ? found : [...found, ['node', path]];
}

async function infraRules(root) {
  const names = (await listFolder(root, '')).map(({ name }) => name);
  const found = ROOT_INFRA.filter((name) => names.includes(name));
  const workflows = names.includes('.github') ? await listFolder(root, '.github') : [];
  if (workflows.some(({ name, entry }) => name === 'workflows' && entry.isDirectory())) {
    found.push('.github/workflows');
  }
  return found.map((path) => ['infra-cicd', path]);
}

/**
 * Finds the rules that suit a project from its files, folders and `package.json` dependencies.
 * @param {string} projectRoot
 * @param {{maxFolders?: number}} [limits]
 * @returns {Promise<{rules: Map<string, string|null>, hasStack: boolean, isPartial: boolean}>}
 *   rule ids with the path that led to each (null for general rules), whether a language or
 *   framework was found, and whether the project had too many folders to scan them all
 * @throws {Error} when the project folder itself cannot be read
 */
export async function detectStack(projectRoot, { maxFolders = MAX_FOLDERS } = {}) {
  const { files, folders, isPartial } = await scan(projectRoot, maxFolders);
  const packages = files.filter(({ name }) => name === 'package.json');
  const fromPackages = await Promise.all(packages.map(({ path }) => packageRules(projectRoot, path)));
  const found = [...fromPackages.flat(), ...matches(files, FILE_PATTERNS)];
  if (packages.length && !found.some(([rule]) => rule === 'typescript')) {
    found.push(['javascript', packages[0].path]);
  }
  const hasStack = found.length > 0;
  found.push(...matches(files, CONTEXT_FILES), ...matches(folders, CONTEXT_FOLDERS));
  found.push(...(await infraRules(projectRoot)));

  const rules = new Map(GENERAL.map((rule) => [`rule:${rule}`, null]));
  for (const [rule, reason] of found) {
    if (!rules.has(`rule:${rule}`)) rules.set(`rule:${rule}`, reason);
  }
  return { rules, hasStack, isPartial };
}
