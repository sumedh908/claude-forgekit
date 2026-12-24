import { execFile } from 'node:child_process';
import { FactoryError } from './errors.mjs';
import { tryGit } from './git.mjs';

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
const CAN_PUSH = Object.freeze(['WRITE', 'MAINTAIN', 'ADMIN']);
const NO_BRANCH = 2; // exit code of `git ls-remote --exit-code`
const VIEW_FIELDS = 'number,url,state,headRefOid,mergeStateStatus,statusCheckRollup,mergeCommit';
const ACTIONS_RUN = /\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/;

/** Tests replace `gh` with a Node script through FORGEKIT_GH. */
const commandLine = (args) =>
  process.env.FORGEKIT_GH ? [process.execPath, [process.env.FORGEKIT_GH, ...args]] : ['gh', args];

/** Runs the GitHub CLI without a shell. A non-zero code is not an error. */
function tryGh(cwd, args) {
  const [file, fullArgs] = commandLine(args);
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' };
  const options = { cwd, env, maxBuffer: MAX_OUTPUT_BYTES, timeout: TIMEOUT_MS, windowsHide: true };
  return new Promise((resolve, reject) => {
    const child = execFile(file, fullArgs, options, (error, stdout, stderr) => {
      if (error?.code === 'ENOENT') {
        reject(new FactoryError('The GitHub CLI (gh) is not installed. Install it and run "gh auth login".'));
      } else if (error && typeof error.code !== 'number') {
        reject(new FactoryError(`gh ${args[0]} ${args[1]} did not finish: ${error.message}`));
      } else resolve({ code: error?.code ?? 0, stdout, stderr });
    });
    child.stdin.end();
  });
}

async function gh(cwd, args) {
  const { code, stdout, stderr } = await tryGh(cwd, args);
  if (code !== 0) throw new FactoryError(`gh ${args[0]} ${args[1]} failed: ${(stderr || stdout).trim()}`);
  return stdout.trim();
}

const ghJson = async (cwd, args) => JSON.parse(await gh(cwd, args));

function mergeMethodOf({ mergeCommitAllowed, squashMergeAllowed }) {
  if (mergeCommitAllowed) return 'merge';
  return squashMergeAllowed ? 'squash' : 'rebase';
}

const viewRepository = (root, address) =>
  ghJson(root, [
    'repo', 'view', address, '--json', 'url,visibility,viewerPermission,mergeCommitAllowed,squashMergeAllowed',
  ]);

async function findRepository(root, { remote, main }) {
  const fetched = await tryGit(root, ['remote', 'get-url', remote]);
  if (fetched.code !== 0) throw new FactoryError(`This repository has no remote named "${remote}".`);
  const address = fetched.stdout.trim();
  const found = await viewRepository(root, address);
  const pushed = (await tryGit(root, ['remote', 'get-url', '--push', '--all', remote])).stdout.trim();
  if (pushed !== address && (pushed.includes('\n') || (await viewRepository(root, pushed)).url !== found.url)) {
    throw new FactoryError(`The remote "${remote}" pushes to a different repository than it fetches from.`);
  }
  if (!CAN_PUSH.includes(found.viewerPermission)) {
    throw new FactoryError(`The account that gh uses cannot push to ${found.url}. Check "gh auth status".`);
  }
  const { code, stderr } = await tryGit(root, ['ls-remote', '--exit-code', '--heads', remote, `refs/heads/${main}`]);
  if (code === NO_BRANCH) throw new FactoryError(`${found.url} has no branch ${main} yet. Push it first.`);
  if (code !== 0) throw new FactoryError(`Could not read from the remote "${remote}": ${stderr.trim()}`);
  return { repository: found.url, method: mergeMethodOf(found), isPublic: found.visibility === 'PUBLIC' };
}

/**
 * Checks whether pull requests can be opened and merged for this checkout.
 * @param {string} root
 * @param {{remote: string, main: string}} project
 * @returns {Promise<{repository: string|null, method?: string, isPublic?: boolean, problem: string|null}>} `problem` is for the person
 */
export async function checkRepository(root, project) {
  try {
    return { ...(await findRepository(root, project)), problem: null };
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    return { repository: null, problem: error.message };
  }
}

/**
 * The newest pull request of a job branch: an open one if there is one.
 * @throws {FactoryError} when GitHub cannot be asked
 */
export async function findPullRequest(root, repository, branch) {
  const fields = 'number,url,state,headRefOid,isCrossRepository';
  const listed = await ghJson(root, [
    'pr', 'list', '--repo', repository, '--head', branch, '--state', 'all', '--json', fields,
  ]);
  const own = listed.filter(({ isCrossRepository }) => !isCrossRepository);
  return own.find(({ state }) => state === 'OPEN') ?? own[0] ?? null;
}

/** @returns {Promise<{number: number, url: string}>} */
export async function createPullRequest(root, repository, { base, branch, title, bodyFile }) {
  const output = await gh(root, [
    'pr', 'create', '--repo', repository, '--base', base, '--head', branch, `--title=${title}`, '--body-file', bodyFile,
  ]);
  const url = output.split(/\s+/).findLast((word) => /\/pull\/\d+$/.test(word));
  if (!url) throw new FactoryError(`gh pr create did not return a pull request: ${output}`);
  return { number: Number(url.split('/').at(-1)), url };
}

export const editPullRequest = (root, repository, number, { title, bodyFile }) =>
  gh(root, ['pr', 'edit', String(number), '--repo', repository, `--title=${title}`, '--body-file', bodyFile]);

export const viewPullRequest = (root, repository, number) =>
  ghJson(root, ['pr', 'view', String(number), '--repo', repository, '--json', VIEW_FIELDS]);

/** Merges only this exact commit, and never past the rules of the repository. */
export const mergePullRequest = (root, repository, number, { method, sha }) =>
  gh(root, ['pr', 'merge', String(number), '--repo', repository, `--${method}`, '--match-head-commit', sha]);

/** @returns {Promise<string|null>} the log of a failed GitHub Actions check, or null when there is none to read */
export async function readFailedLog(root, repository, checkUrl) {
  const [, run, job] = checkUrl?.match(ACTIONS_RUN) ?? [];
  if (!run) return null;
  const args = ['run', 'view', run, '--repo', repository, '--log-failed', ...(job ? ['--job', job] : [])];
  const { code, stdout } = await tryGh(root, args);
  return code === 0 && stdout.trim() ? stdout : null;
}
