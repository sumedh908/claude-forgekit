import { FactoryError } from './errors.mjs';
import { commitOf, git, isAncestor, tryGit } from './git.mjs';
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

/** Moves the local job branch forward, also when its worktree has it checked out. */
async function fastForward({ paths }, { id, branch }, ref) {
  const listed = await git(paths.root, ['worktree', 'list', '--porcelain']);
  if (!listed.split('\n').includes(`branch refs/heads/${branch}`)) await git(paths.root, ['branch', '-f', branch, ref]);
  else await git(paths.worktree(id), ['merge', '--ff-only', ref]);
}

/**
 * Brings the commits of a job that a teammate worked on to this machine.
 * @throws {FactoryError} when they cannot be fetched, or the branch has other commits here
 */
export async function fetchJobBranch({ paths, project }, job) {
  if (!project.share?.allowed || !job.sharedHead) return;
  const { id, branch, sharedHead } = job;
  const local = await commitOf(paths.root, `refs/heads/${branch}`);
  if (local && (await isAncestor(paths.root, sharedHead, local))) return;
  const ref = `refs/forgekit/jobs/${id}`;
  const args = ['fetch', '--no-tags', project.remote, `+refs/heads/${branch}:${ref}`];
  const { code, stderr } = await withLock(paths.fetchLock, FETCH_LOCK, () => tryGit(paths.root, args));
  if (code !== 0) throw new FactoryError(`The branch ${branch} could not be fetched: ${stderr.trim()}`);
  if (!local) await git(paths.root, ['branch', '--no-track', branch, ref]);
  else if (await isAncestor(paths.root, local, ref)) await fastForward({ paths }, job, ref);
  else {
    throw new FactoryError(
      `The branch ${branch} has other commits here than on "${project.remote}", where a teammate continued it. ` +
        `Keep yours under another name with "git branch -m ${branch} <name>", then try again.`,
    );
  }
}
