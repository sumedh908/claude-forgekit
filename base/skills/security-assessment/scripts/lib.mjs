// Shared helpers for the security assessment scripts. Node built-ins only.
import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_BUFFER = 256 * 1024 * 1024;
const SKIPPED_DIRS =
  /(^|\/)(node_modules|vendor|\.git|\.worktrees|security-reports|\.venv|__pycache__)\//;
const OWN_FILES = /(^|\/)\.claude\/skills\/security-assessment\//;

export function isInside(root, path) {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

/**
 * Finds a program on PATH and returns its absolute path, or null. Entries inside the assessed
 * repository are ignored, so a repository cannot supply its own `git` or `gitleaks`.
 */
export function findProgram(name, root = process.cwd(), env = process.env) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter((dir) => isAbsolute(dir));
  for (const dir of dirs) {
    if (isInside(resolve(root), resolve(dir))) continue;
    for (const extension of extensions) {
      const candidate = join(dir, `${name}${extension}`);
      try {
        accessSync(candidate, constants.X_OK);
        if (lstatSync(candidate).isDirectory()) continue;
        return candidate;
      } catch {
        // Not here: keep looking
      }
    }
  }
  return null;
}

export function git(root, args) {
  const program = findProgram('git', root);
  if (!program) throw new Error('git was not found on PATH');
  return execFileSync(program, ['-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function repoRoot(cwd = process.cwd()) {
  return resolve(git(cwd, ['rev-parse', '--show-toplevel']).trim());
}

/** Turns a user-supplied path into a repository-relative one, refusing paths that leave the repository. */
export function scopedPath(root, path) {
  if (!path) return '';
  const full = resolve(root, path);
  const real = realpathSync(full);
  if (!isInside(realpathSync(root), real)) throw new Error(`Path is outside the repository: ${path}`);
  return relative(realpathSync(root), real).replaceAll('\\', '/');
}

export function checkRange(range) {
  if (!range) return '';
  if (range.startsWith('-') || !range.includes('..')) {
    throw new Error(`Not a diff range (expected base..head): ${range}`);
  }
  return range;
}

const lines = (output) => output.split('\0').filter(Boolean);

/** Files to look at: tracked and untracked, plus single ignored files such as `.env`. */
export function listFiles(root, { path = '', range = '' } = {}) {
  const spec = path ? [path] : [];
  const files = range
    ? lines(git(root, ['diff', '--name-only', '--diff-filter=d', '-z', range, '--', ...spec]))
    : lines(git(root, ['ls-files', '-z', '-co', '--exclude-standard', '--', ...spec]));
  const ignored = range
    ? []
    : lines(
        git(root, ['ls-files', '-z', '-oi', '--exclude-standard', '--directory', '--', ...spec]),
      ).filter((file) => !file.endsWith('/'));
  const keep = (file) => !SKIPPED_DIRS.test(file) && !OWN_FILES.test(file);
  return {
    files: [...new Set([...files, ...ignored])].filter(keep),
    ignored: new Set(ignored),
  };
}

/** Returns the text of a repository file, or the reason it was not read. */
export function readText(root, file) {
  const full = join(root, file);
  try {
    const stats = lstatSync(full);
    if (!stats.isFile()) return { skipped: 'not a regular file' };
    if (stats.size > MAX_FILE_BYTES) return { skipped: 'larger than 2 MB' };
    const buffer = readFileSync(full);
    if (buffer.includes(0)) return { skipped: 'binary' };
    return { text: buffer.toString('utf8') };
  } catch (error) {
    return { skipped: `unreadable: ${error.code ?? error.message}` };
  }
}

// `prefix` is how many leading characters are safe to show: only fixed, public prefixes
const SECRET_PATTERNS = [
  { type: 'AWS access key ID', prefix: 4, regex: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g },
  { type: 'GitHub token', prefix: 4, regex: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/g },
  { type: 'Slack token', prefix: 5, regex: /\b(xox[abprs]-[A-Za-z0-9-]{10,})/g },
  { type: 'Stripe live key', prefix: 8, regex: /\b((?:sk|rk)_live_[A-Za-z0-9]{16,})/g },
  { type: 'Google API key', prefix: 4, regex: /\b(AIza[0-9A-Za-z_-]{35})/g },
  { type: 'API key (sk- prefix)', prefix: 3, regex: /\b(sk-[A-Za-z0-9_-]{32,})/g },
  { type: 'Private key', prefix: 0, regex: /(-----BEGIN [A-Z ]*PRIVATE KEY-----)/g },
  { type: 'JSON Web Token', prefix: 3, regex: /\b(eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,})/g },
  { type: 'Password in URL', prefix: 0, regex: /[a-z][a-z0-9+.-]*:\/\/[^/\s:@'"]+:([^@\s'"/]{3,})@/gi },
  {
    type: 'Hardcoded credential',
    prefix: 0,
    regex:
      /(?:api[_-]?key|secret|token|passwd|password|pwd|private[_-]?key)["']?\s*[:=]\s*["'`]([^"'`\s]{8,})["'`]/gi,
  },
  {
    type: 'Credential in env file',
    prefix: 0,
    files: /(^|\/)\.env[^/]*$|\.(env|properties|ini)$/,
    regex: /^[A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PWD)[A-Z0-9_]*=([^\s"'#]{8,})/gim,
  },
];

const PLACEHOLDER = /^(\$\{|\$\(|<|%|\{\{|process\.env|os\.environ)|^(x+|\*+|\.+|…+)$|example|changeme|placeholder|your[_-]/i;

export function mask(value, prefix) {
  return `${value.slice(0, prefix)}****(${value.length} chars)`;
}

/** Secrets in a text. `value` is for matching in memory only: never print it or write it out. */
export function findSecrets(text, file = '') {
  const found = [];
  const seen = new Set();
  text.split('\n').forEach((line, index) => {
    for (const { type, prefix, regex, files } of SECRET_PATTERNS) {
      if (files && !files.test(file)) continue;
      for (const match of line.matchAll(regex)) {
        const value = match[1];
        const key = `${index}:${value}`;
        if (seen.has(key) || PLACEHOLDER.test(value)) continue;
        seen.add(key);
        found.push({ line: index + 1, type, fingerprint: mask(value, prefix), value });
      }
    }
  });
  return found;
}

/** Runs a script's main function and prints its result as JSON. A failure is never reported as clean. */
export async function runCli(main) {
  try {
    const result = await main(process.argv.slice(2));
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'failed') process.exitCode = 2;
  } catch (error) {
    console.log(JSON.stringify({ status: 'failed', error: error.message }, null, 2));
    console.error(`FAILED: ${error.message}`);
    process.exitCode = 2;
  }
}
