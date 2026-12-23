import { commitOf, tryGit } from './git.mjs';
import { withLock } from './lock.mjs';

const FETCH_LOCK = Object.freeze({ label: 'a fetch', timeoutMs: 180_000, pollMs: 100 });

/**
 * The branch that jobs start from and are compared with: the main branch on the remote, as last fetched.
 * Without one, the local main branch.
 * @returns {Promise<string>}
 */
export async function baseRefOf({ paths, project }) {
  const tracked = `${project.remote}/${project.main}`;
  return (await commitOf(paths.root, `refs/remotes/${tracked}`)) ? tracked : project.main;
}

/**
 * Updates the remote's main branch in this checkout. The local main branch is not changed.
 * @returns {Promise<string|null>} what went wrong, or null
 */
export async function fetchBase({ paths, project }) {
  const { remote, main } = project;
  if ((await tryGit(paths.root, ['remote', 'get-url', remote])).code !== 0) return `there is no remote "${remote}"`;
  const refs = `+refs/heads/${main}:refs/remotes/${remote}/${main}`;
  const fetch = () => tryGit(paths.root, ['fetch', '--no-tags', remote, refs]);
  const { code, stderr } = await withLock(paths.fetchLock, FETCH_LOCK, fetch);
  return code === 0 ? null : `could not fetch ${main} from ${remote}: ${stderr.trim()}`;
}
