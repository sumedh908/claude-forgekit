import { execFile } from 'node:child_process';
import { FactoryError } from './errors.mjs';

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Runs git without a shell.
 * @param {string} cwd
 * @param {string[]} args
 * @param {{input?: string, env?: object, encoding?: string}} [options] text for stdin, more environment variables,
 *   and `buffer` as encoding for output that is not only text
 * @returns {Promise<{code: number, stdout: string, stderr: string}>} a non-zero code is not an error
 */
export function tryGit(cwd, args, { input, env: extra, encoding = 'utf8' } = {}) {
  return new Promise((resolve, reject) => {
    // Nobody can answer a question about credentials, so git fails instead of asking
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extra };
    const options = { cwd, env, encoding, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true };
    const child = execFile('git', args, options, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {
        reject(new Error(`Could not run git ${args[0]}: ${error.message}`, { cause: error }));
        return;
      }
      resolve({ code: error?.code ?? 0, stdout, stderr });
    });
    child.stdin.on('error', () => child.stdin.destroy());
    child.stdin.end(input ?? '');
  });
}

/**
 * @returns {Promise<string>} trimmed stdout
 * @throws {FactoryError} when git exits with an error
 */
export async function git(cwd, args, options) {
  const { code, stdout, stderr } = await tryGit(cwd, args, options);
  if (code !== 0) throw new FactoryError(`git ${args.join(' ')} failed: ${(stderr || stdout).trim()}`);
  return stdout.trimEnd();
}

/** @returns {Promise<string[]>} NUL-separated output, for commands run with `-z` */
export async function gitList(cwd, args, options) {
  const { code, stdout, stderr } = await tryGit(cwd, args, options);
  if (code !== 0) throw new FactoryError(`git ${args.join(' ')} failed: ${stderr.trim()}`);
  return stdout.split('\0').filter(Boolean);
}

/** @returns {Promise<string|null>} the commit a branch or revision points to */
export async function commitOf(cwd, revision) {
  const { code, stdout } = await tryGit(cwd, ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`]);
  return code === 0 ? stdout.trim() : null;
}

export async function isAncestor(cwd, ancestor, descendant) {
  return (await tryGit(cwd, ['merge-base', '--is-ancestor', ancestor, descendant])).code === 0;
}
