#!/usr/bin/env node
// ForgeKit — type checker on save
// Event: PostToolUse(Write|Edit)
// Detects stack; runs correct type checker; exits 0 always.
// Zero external npm dependencies — Node.js built-ins only.

import { execSync } from 'child_process';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { delimiter, dirname, extname, join } from 'path';

const TS_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts']);
const VUE_EXTS = new Set(['.vue']);
const SVELTE_EXTS = new Set(['.svelte']);
const PY_EXTS = new Set(['.py']);
const GO_EXTS = new Set(['.go']);
const RUST_EXTS = new Set(['.rs']);
const CS_EXTS = new Set(['.cs']);

const ALL_EXTS = new Set([
  ...TS_EXTS,
  ...VUE_EXTS,
  ...SVELTE_EXTS,
  ...PY_EXTS,
  ...GO_EXTS,
  ...RUST_EXTS,
  ...CS_EXTS,
]);

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      data += c;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

function hasCsprojFile(dir) {
  try {
    return readdirSync(dir).some(
      (f) => f.endsWith('.csproj') || f.endsWith('.sln')
    );
  } catch {
    return false;
  }
}

function findProjectRoot(startDir) {
  const markers = [
    'package.json',
    'pyproject.toml',
    'requirements.txt',
    'go.mod',
    'Cargo.toml',
    'pom.xml',
    'build.gradle',
    'build.gradle.kts',
  ];
  let dir = startDir;
  for (let i = 0; i < 20; i++) {
    if (markers.some((m) => existsSync(join(dir, m))) || hasCsprojFile(dir))
      return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return startDir;
}

function detectStack(root) {
  if (existsSync(join(root, 'package.json'))) {
    try {
      const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if ('typescript' in deps || existsSync(join(root, 'tsconfig.json')))
        return 'typescript';
    } catch {
      /* ignore */
    }
    return 'javascript';
  }
  if (
    existsSync(join(root, 'pyproject.toml')) ||
    existsSync(join(root, 'requirements.txt'))
  )
    return 'python';
  if (existsSync(join(root, 'go.mod'))) return 'go';
  if (existsSync(join(root, 'Cargo.toml'))) return 'rust';
  if (hasCsprojFile(root)) return 'dotnet';
  return 'unknown';
}

// PATH lookup via fs — avoids spawning `where`/`command -v` (~50-200ms each),
// matching hooks/lint-on-save.mjs's findOnPath
const pathCache = new Map();
function cmdExists(cmd) {
  if (pathCache.has(cmd)) return pathCache.get(cmd);
  const dirs = (process.env.PATH || '').split(delimiter);
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')
      : [''];
  let found = false;
  outer: for (const dir of dirs) {
    if (!dir) continue;
    for (const e of exts) {
      if (existsSync(join(dir, cmd + e))) {
        found = true;
        break outer;
      }
    }
  }
  pathCache.set(cmd, found);
  return found;
}

function hasMypyConfig(root) {
  if (existsSync(join(root, 'mypy.ini'))) return true;
  if (existsSync(join(root, '.mypy.ini'))) return true;
  try {
    const toml = readFileSync(join(root, 'pyproject.toml'), 'utf8');
    return toml.includes('[tool.mypy]');
  } catch {
    return false;
  }
}

function truncate(output, maxLines = 10) {
  const lines = output.trim().split('\n').filter(Boolean);
  const sliced = lines.slice(0, maxLines);
  if (lines.length > maxLines)
    sliced.push(`... (${lines.length - maxLines} more lines truncated)`);
  return sliced.join('\n');
}

// additionalContext must be nested under hookSpecificOutput to reach Claude —
// top-level additionalContext is silently ignored
function emit(text) {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: `[typecheck]\n${text}`,
      },
    })
  );
}

async function main() {
  const raw = await readStdin();
  let filePath;
  try {
    const data = JSON.parse(raw);
    filePath = data?.tool_input?.file_path;
  } catch {
    process.exit(0);
  }
  if (!filePath) process.exit(0);

  const ext = extname(filePath).toLowerCase();
  if (!ALL_EXTS.has(ext)) process.exit(0);

  const root = findProjectRoot(dirname(filePath));
  const stack = detectStack(root);
  let cmd = null;

  if (stack === 'typescript' && TS_EXTS.has(ext)) {
    const tscBin = join(root, 'node_modules', '.bin', 'tsc');
    const tsconfigPath = join(root, 'tsconfig.json');
    if (existsSync(tscBin) && existsSync(tsconfigPath)) {
      cmd = `"${tscBin}" --noEmit --skipLibCheck --project "${tsconfigPath}" 2>&1`;
    }
  } else if (stack === 'typescript' && VUE_EXTS.has(ext)) {
    // vue-tsc performs template + script type checking for .vue files
    const vueTscBin = join(root, 'node_modules', '.bin', 'vue-tsc');
    const tsconfigPath = join(root, 'tsconfig.json');
    if (existsSync(vueTscBin) && existsSync(tsconfigPath)) {
      cmd = `"${vueTscBin}" --noEmit --skipLibCheck --project "${tsconfigPath}" 2>&1`;
    }
  } else if (stack === 'typescript' && SVELTE_EXTS.has(ext)) {
    // svelte-check type-checks .svelte files and their TypeScript
    const sveltecheckBin = join(root, 'node_modules', '.bin', 'svelte-check');
    if (existsSync(sveltecheckBin)) {
      cmd = `"${sveltecheckBin}" --tsconfig "${join(root, 'tsconfig.json')}" --threshold warning 2>&1`;
    }
  } else if (stack === 'python' && PY_EXTS.has(ext)) {
    // Prefer the project's virtualenv (uv/venv): mypy is rarely on PATH there
    const venvMypy = join(
      root,
      '.venv',
      process.platform === 'win32' ? 'Scripts' : 'bin',
      process.platform === 'win32' ? 'mypy.exe' : 'mypy'
    );
    if (hasMypyConfig(root) && existsSync(venvMypy)) {
      cmd = `cd "${root}" && "${venvMypy}" "${filePath}" --no-error-summary 2>&1`;
    } else if (hasMypyConfig(root) && cmdExists('mypy')) {
      cmd = `mypy "${filePath}" --no-error-summary 2>&1`;
    }
  } else if (stack === 'go' && GO_EXTS.has(ext)) {
    if (cmdExists('go')) {
      cmd = `cd "${root}" && go vet ./... 2>&1`;
    }
  } else if (stack === 'rust' && RUST_EXTS.has(ext)) {
    if (cmdExists('cargo')) {
      cmd = `cd "${root}" && cargo check --message-format=short 2>&1`;
    }
  } else if (stack === 'dotnet' && CS_EXTS.has(ext)) {
    // dotnet build --no-restore type-checks without restoring packages (fast)
    if (cmdExists('dotnet')) {
      cmd = `dotnet build "${root}" --no-restore --nologo -warnaserror 2>&1`;
    }
  }

  if (!cmd) process.exit(0);

  try {
    const out = execSync(cmd, { timeout: 30000, stdio: 'pipe' }).toString();
    const trimmed = truncate(out);
    if (trimmed) emit(trimmed);
  } catch (err) {
    const out = (err.stdout?.toString() || '') + (err.stderr?.toString() || '');
    const trimmed = truncate(out);
    if (trimmed) emit(trimmed);
  }

  process.exit(0); // never block
}

main().catch(() => process.exit(0));
