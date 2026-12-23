// Looks for secrets in the working tree and git history. Output is always masked.
// Usage: node secret-scan.mjs [path] [--range base..head] [--no-history]
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import {
  checkRange,
  findProgram,
  findSecrets,
  listFiles,
  readText,
  repoRoot,
  runCli,
  scopedPath,
} from './lib.mjs';

function scanTree(root, scope, seen) {
  const { files, ignored } = listFiles(root, scope);
  const findings = [];
  const skipped = [];
  for (const file of files) {
    const { text, skipped: reason } = readText(root, file);
    if (reason) {
      skipped.push({ file, reason });
      continue;
    }
    for (const { value, ...secret } of findSecrets(text, file)) {
      seen.add(`${file}\0${value}`);
      findings.push({ file, ...secret, source: 'working-tree', gitIgnored: ignored.has(file) });
    }
  }
  return { findings, skipped, scanned: files.length - skipped.length };
}

/** Added lines of every commit, streamed so a long history does not have to fit in memory. */
async function scanHistory(root, { path, range }, seen) {
  const args = ['-c', 'core.quotepath=off', 'log', range || '--all', '--no-color', '--no-ext-diff'];
  args.push('--no-textconv', '-p', '--unified=0', '--format=commit %H', '--', ...(path ? [path] : []));
  const child = spawn(findProgram('git', root), args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', (chunk) => (errors += chunk));
  const closed = new Promise((done, reject) => {
    child.on('error', reject);
    child.on('close', done);
  });

  const findings = [];
  let commit = '';
  let file = '';
  let lineNumber = 0;
  let inHunk = false;
  for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
    if (line.startsWith('commit ')) commit = line.slice(7, 19);
    else if (line.startsWith('diff --git ')) inHunk = false;
    else if (!inHunk && line.startsWith('+++ ')) file = line.slice(6);
    else if (line.startsWith('@@')) {
      inHunk = true;
      lineNumber = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    } else if (inHunk && line.startsWith('+')) {
      for (const { value, ...secret } of findSecrets(line.slice(1), file)) {
        const key = `${file}\0${value}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ file, ...secret, line: lineNumber, commit, source: 'history' });
      }
      lineNumber += 1;
    }
  }
  const code = await closed;
  if (code !== 0) throw new Error(`git log failed (${code}): ${errors.trim()}`);
  return findings;
}

export async function scanSecrets(root, { path = '', range = '', history = true } = {}) {
  const scope = { path: scopedPath(root, path), range: checkRange(range) };
  const seen = new Set();
  const tree = scanTree(root, scope, seen);
  const past = history ? await scanHistory(root, scope, seen) : [];
  const findings = [...tree.findings, ...past];
  return {
    check: 'secrets',
    status: findings.length ? 'findings' : 'clean',
    filesScanned: tree.scanned,
    historyScanned: history,
    skipped: tree.skipped,
    findings,
    note: 'Pattern-based: clean means no pattern matched, not that no secret exists.',
  };
}

function parse(args) {
  const options = { history: true };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--range') options.range = args[(i += 1)];
    else if (args[i] === '--no-history') options.history = false;
    else if (args[i].startsWith('-')) throw new Error(`Unknown option: ${args[i]}`);
    else options.path = args[i];
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli((args) => scanSecrets(repoRoot(), parse(args)));
}
