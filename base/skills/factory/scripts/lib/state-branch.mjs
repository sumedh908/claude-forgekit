// Reads and writes the branch that holds the shared state, without a checkout: no file of the project changes.

import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FactoryError } from './errors.mjs';
import { commitOf, git, gitList, tryGit } from './git.mjs';

export const STATE_BRANCH = 'factory-state';
export const MARKER_FILE = 'factory.json';
const MARKER = `${JSON.stringify({ kind: 'forgekit-factory-state', format: 1 })}\n`;
/** Where this checkout keeps what it last fetched. It is not a branch, so it does not show up as one. */
const LOCAL_REF = `refs/forgekit/${STATE_BRANCH}`;
const NO_BRANCH = 2; // exit code of `git ls-remote --exit-code`
const REMOVED = `0 ${'0'.repeat(40)}`;

export const readTip = ({ paths }) => commitOf(paths.root, LOCAL_REF);

/** @returns {Promise<Map<string, string>>} the blob of each regular file. Links are left out. */
export async function listFiles({ paths }, tip) {
  if (!tip) return new Map();
  const entries = await gitList(paths.root, ['ls-tree', '-r', '-z', tip]);
  const files = entries.map((entry) => entry.match(/^100\d{3} blob ([0-9a-f]+)\t([\s\S]+)$/)).filter(Boolean);
  return new Map(files.map(([, blob, path]) => [path, blob]));
}

/** @returns {Promise<Map<string, string>>} the text of each blob */
export async function readBlobs({ paths }, blobs) {
  const wanted = [...new Set(blobs)];
  if (!wanted.length) return new Map();
  const options = { input: `${wanted.join('\n')}\n`, encoding: 'buffer' };
  const { code, stdout } = await tryGit(paths.root, ['cat-file', '--batch'], options);
  if (code !== 0) throw new FactoryError('The shared state could not be read from Git.');
  const texts = new Map();
  let position = 0;
  while (position < stdout.length) {
    const end = stdout.indexOf('\n', position);
    const [blob, , size] = stdout.toString('utf8', position, end).split(' ');
    texts.set(blob, stdout.toString('utf8', end + 1, end + 1 + Number(size)));
    position = end + 1 + Number(size) + 1;
  }
  return texts;
}

/**
 * Fetches the branch.
 * @returns {Promise<{tip: string|null, problem: string|null}>} `tip` is null when the branch does not exist yet
 */
export async function fetchTip(context) {
  const { paths, project } = context;
  const known = await readTip(context);
  const refs = `+refs/heads/${STATE_BRANCH}:${LOCAL_REF}`;
  const { code, stderr } = await tryGit(paths.root, ['fetch', '--no-tags', project.remote, refs]);
  if (code !== 0) {
    const args = ['ls-remote', '--exit-code', '--heads', project.remote, `refs/heads/${STATE_BRANCH}`];
    const listed = await tryGit(paths.root, args);
    if (listed.code !== NO_BRANCH) return { tip: null, problem: `could not fetch it: ${stderr.trim()}` };
    await tryGit(paths.root, ['update-ref', '-d', LOCAL_REF]);
    return { tip: null, problem: null };
  }
  const tip = await readTip(context);
  if (tip === known) return { tip, problem: null };
  const files = await listFiles(context, tip);
  const marker = (await readBlobs(context, [files.get(MARKER_FILE)].filter(Boolean))).get(files.get(MARKER_FILE));
  if (marker === MARKER) return { tip, problem: null };
  await tryGit(paths.root, ['update-ref', '-d', LOCAL_REF]); // so that it is refused the next time too
  return { tip: null, problem: `the branch ${STATE_BRANCH} was made by something else or by another version` };
}

/** Saves the texts as blobs and returns the lines that put them in the index. */
async function hashFiles(root, folder, changes) {
  const added = [...changes].filter(([, content]) => content !== null);
  const names = added.map((_, index) => join(folder, String(index)));
  await Promise.all(added.map(([, content], index) => writeFile(names[index], content)));
  const args = ['hash-object', '-w', '--no-filters', '--stdin-paths'];
  const blobs = added.length ? (await git(root, args, { input: `${names.join('\n')}\n` })).split('\n') : [];
  return new Map(added.map(([path], index) => [path, blobs[index]]));
}

/**
 * Makes a commit on top of `tip`.
 * @param {object} context
 * @param {string|null} tip
 * @param {{changes: Map<string, string|null>, message: string}} update the new text of files, or null to remove one
 * @returns {Promise<{commit: string, blobs: Map<string, string>}>} the new blob of each file
 */
export async function writeCommit({ paths }, tip, { changes, message }) {
  const folder = join(paths.state, `.outbox-${randomUUID()}`);
  await mkdir(folder);
  try {
    const env = { GIT_INDEX_FILE: join(folder, 'index') };
    const blobs = await hashFiles(paths.root, folder, new Map([[MARKER_FILE, MARKER], ...changes]));
    const lines = [...new Map([[MARKER_FILE, MARKER], ...changes]).keys()].map((path) =>
      blobs.has(path) ? `100644 ${blobs.get(path)}\t${path}` : `${REMOVED}\t${path}`,
    );
    if (tip) await git(paths.root, ['read-tree', tip], { env });
    await git(paths.root, ['update-index', '--index-info'], { env, input: `${lines.join('\n')}\n` });
    const tree = await git(paths.root, ['write-tree'], { env });
    const parent = tip ? ['-p', tip] : [];
    return { commit: await git(paths.root, ['commit-tree', tree, ...parent, '-m', message]), blobs };
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

/**
 * Pushes a commit, never by force: it is refused when somebody else was first.
 * @returns {Promise<string|null>} why it was refused, or null
 */
export async function pushTip({ paths, project }, commit) {
  // Hooks of the project are for its code. This branch has none.
  const args = ['push', '--no-verify', project.remote, `${commit}:refs/heads/${STATE_BRANCH}`];
  const { code, stdout, stderr } = await tryGit(paths.root, args);
  if (code !== 0) return (stderr || stdout).trim();
  await git(paths.root, ['update-ref', LOCAL_REF, commit]);
  return null;
}
