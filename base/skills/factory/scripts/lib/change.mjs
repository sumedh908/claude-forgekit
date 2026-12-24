import { git, gitList, tryGit } from './git.mjs';
import { baseRefOf } from './remote.mjs';
import { changedSourceLines } from './scope.mjs';

const PACKAGE_FILE = /(^|\/)package\.json$/;
const DEPENDENCY_FIELDS = Object.freeze([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
  'overrides',
  'resolutions',
]);

/** The dependency fields of a package.json in a commit, as text to compare. */
async function dependenciesIn(root, commit, file) {
  const { code, stdout } = await tryGit(root, ['show', `${commit}:${file}`]);
  if (code !== 0) return '{}';
  try {
    const content = JSON.parse(stdout.replace(/^\uFEFF/, ''));
    return JSON.stringify(Object.fromEntries(DEPENDENCY_FIELDS.map((field) => [field, content[field]])));
  } catch {
    return stdout; // not valid JSON, so any difference counts
  }
}

async function changedPackages(root, { base, head, files }) {
  const packages = files.filter((file) => PACKAGE_FILE.test(file));
  const isChanged = await Promise.all(
    packages.map(async (file) => (await dependenciesIn(root, base, file)) !== (await dependenciesIn(root, head, file))),
  );
  return packages.filter((_, index) => isChanged[index]);
}

/** `added<TAB>removed<TAB>path` entries as changed lines by path. Binary files count as 0. */
function parseCounts(entries) {
  return Object.fromEntries(
    entries.map((entry) => {
      const [added, removed, ...path] = entry.split('\t');
      return [path.join('\t'), (Number(added) || 0) + (Number(removed) || 0)];
    }),
  );
}

/**
 * What a job changes compared with the main branch.
 * @returns {Promise<{base: string, files: string[], deleted: string[], lines: string[],
 *   counts: Record<string, number>, packages: string[]}>} `lines` are of source files, `counts` are changed lines by
 *   file, and `packages` are the package.json files whose dependencies changed
 */
export async function readChange(context, job) {
  const { root } = context.paths;
  const base = await git(root, ['merge-base', await baseRefOf(context), job.branch]);
  const range = `${base}..${job.branch}`;
  const list = (...options) => gitList(root, ['diff', '--no-renames', '-z', ...options, range]);
  const files = await list('--name-only');
  const deleted = await list('--name-only', '--diff-filter=D');
  const counts = parseCounts(await list('--numstat'));
  const diff = await git(root, ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '-U0', range]);
  const packages = await changedPackages(root, { base, head: job.branch, files });
  return { base, files, deleted, lines: changedSourceLines(diff), counts, packages };
}
