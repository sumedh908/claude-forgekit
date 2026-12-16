#!/usr/bin/env node
// ForgeKit — lint + format on save
// Event: PostToolUse(Write|Edit)
// Dispatches on file extension (monorepo-safe — no single-stack assumption),
// resolves the right tool config-aware, runs linter then formatter; exits 0 always.
// Perf: PATH scanned via fs (no `where`/`command -v` subprocess), node tools run
// through process.execPath (no shell), eslint/prettier run with --cache,
// dotnet format runs whitespace-only, everything respects a 13s deadline
// (settings.json gives the hook 15s).
// Zero external npm dependencies — Node.js built-ins only.
// Set FORGEKIT_LINT_HOOK=0 to disable.

import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'fs';
import { delimiter, dirname, extname, join, relative, sep } from 'path';

const DEADLINE = Date.now() + 13_000;

const JS_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mts',
  '.cts',
  '.mjs',
  '.cjs',
  '.vue',
  '.svelte',
  '.astro',
]);
// Formatter-only web assets — biome (json/css/graphql) or prettier handles these
const WEB_ASSET_EXTS = new Set([
  '.json',
  '.jsonc',
  '.md',
  '.mdx',
  '.yml',
  '.yaml',
  '.css',
  '.scss',
  '.less',
  '.html',
  '.graphql',
]);
const BIOME_UNSUPPORTED_EXTS = new Set([
  '.md',
  '.mdx',
  '.yml',
  '.yaml',
  '.html',
  '.scss',
  '.less',
]);
// clang-format is config-gated (LLVM default would restyle unconfigured projects)
const C_EXTS = new Set([
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cc',
  '.cxx',
  '.m',
  '.mm',
]);
const OTHER_EXTS = new Set([
  '.py',
  '.go',
  '.rs',
  '.cs',
  '.kt',
  '.kts',
  '.java',
  '.rb',
  '.php',
  '.sh',
  '.bash',
  '.tf',
  '.tfvars',
  '.dart',
  '.swift',
  '.ex',
  '.exs',
]);
const HANDLED_EXTS = new Set([
  ...JS_EXTS,
  ...WEB_ASSET_EXTS,
  ...C_EXTS,
  ...OTHER_EXTS,
]);

// Generated/vendored paths and artifacts that must never be linted
const SKIP_PATH_RE =
  /[\\/](node_modules|\.git|dist|build|out|coverage|vendor|target|__pycache__|\.venv|venv|\.next|\.nuxt|\.svelte-kit|\.turbo)[\\/]|\.min\.(js|css)$|\.d\.ts$|(^|[\\/])(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i;

// Success chatter that would otherwise reach Claude on every clean save
const NOISE_RE = [
  /^All checks passed!?$/i,
  /^Checked \d+ files? in \S+\s*No fixes (applied|needed)\.?$/i,
  /^\d+ files? left unchanged\.?$/i,
  /^Found 0 errors\.?$/i,
  /^Formatted \d+ files? \(0 changed\)/i,
];

const ROOT_MARKERS = [
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'setup.py',
  'Pipfile',
  'go.mod',
  'Cargo.toml',
  'Gemfile',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'mix.exs',
  'pubspec.yaml',
  'Package.swift',
  'CMakeLists.txt',
  '.git',
];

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

function findUp(startDir, predicate, maxLevels = 20) {
  let dir = startDir;
  for (let i = 0; i < maxLevels; i++) {
    const hit = predicate(dir);
    if (hit) return hit;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function findProjectRoot(startDir) {
  return (
    findUp(startDir, (dir) =>
      ROOT_MARKERS.some((m) => existsSync(join(dir, m))) || hasCsprojFile(dir)
        ? dir
        : null
    ) ?? startDir
  );
}

// PATH lookup via fs — avoids spawning `where`/`command -v` (~50-200ms each)
const pathCache = new Map();
function findOnPath(cmd) {
  if (pathCache.has(cmd)) return pathCache.get(cmd);
  const dirs = (process.env.PATH || '').split(delimiter);
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')
      : [''];
  let found = null;
  outer: for (const dir of dirs) {
    if (!dir) continue;
    for (const e of exts) {
      const candidate = join(dir, cmd + e);
      if (existsSync(candidate)) {
        found = candidate;
        break outer;
      }
    }
  }
  pathCache.set(cmd, found);
  return found;
}

// Resolve a node_modules tool to its JS entry so it runs via process.execPath
// (no shell, no .cmd shim); walks up for monorepo-hoisted installs
function resolveNodeBin(root, pkgName, binName = pkgName) {
  return findUp(root, (dir) => {
    const pkgDir = join(dir, 'node_modules', ...pkgName.split('/'));
    const pkgJsonPath = join(pkgDir, 'package.json');
    if (!existsSync(pkgJsonPath)) return null;
    try {
      const bin = JSON.parse(readFileSync(pkgJsonPath, 'utf8')).bin;
      const rel = typeof bin === 'string' ? bin : bin?.[binName];
      if (rel)
        return { script: join(pkgDir, rel), nmDir: join(dir, 'node_modules') };
    } catch {
      /* ignore */
    }
    return null;
  });
}

function pkgHasKey(dir, key) {
  const p = join(dir, 'package.json');
  if (!existsSync(p)) return false;
  try {
    return key in JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return false;
  }
}

function hasEslintConfig(root) {
  const files = [
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.cjs',
    'eslint.config.ts',
    '.eslintrc',
    '.eslintrc.js',
    '.eslintrc.cjs',
    '.eslintrc.json',
    '.eslintrc.yml',
    '.eslintrc.yaml',
  ];
  return !!findUp(root, (dir) =>
    files.some((f) => existsSync(join(dir, f))) ||
    pkgHasKey(dir, 'eslintConfig')
      ? dir
      : null
  );
}

function hasPrettierConfig(root) {
  const files = [
    '.prettierrc',
    '.prettierrc.json',
    '.prettierrc.yml',
    '.prettierrc.yaml',
    '.prettierrc.json5',
    '.prettierrc.js',
    '.prettierrc.cjs',
    '.prettierrc.mjs',
    '.prettierrc.toml',
    'prettier.config.js',
    'prettier.config.cjs',
    'prettier.config.mjs',
  ];
  return !!findUp(root, (dir) =>
    files.some((f) => existsSync(join(dir, f))) || pkgHasKey(dir, 'prettier')
      ? dir
      : null
  );
}

function findBiomeConfigDir(root) {
  return findUp(root, (dir) =>
    existsSync(join(dir, 'biome.json')) || existsSync(join(dir, 'biome.jsonc'))
      ? dir
      : null
  );
}

// Prefer project venv over global PATH for Python tools
function findPyTool(root, name) {
  const binDir = process.platform === 'win32' ? 'Scripts' : 'bin';
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  for (const venv of ['.venv', 'venv']) {
    const candidate = join(root, venv, binDir, exe);
    if (existsSync(candidate)) return candidate;
  }
  return findOnPath(name);
}

function truncate(output, maxLines = 10) {
  const lines = output
    .trim()
    .split('\n')
    .filter(Boolean)
    .filter((l) => !NOISE_RE.some((re) => re.test(l.trim())));
  const sliced = lines.slice(0, maxLines);
  if (lines.length > maxLines)
    sliced.push(`... (${lines.length - maxLines} more lines truncated)`);
  return sliced.join('\n');
}

const results = [];
function run(label, argv, cwd) {
  const remaining = DEADLINE - Date.now();
  if (remaining < 500) return;
  const cmd = argv[0];
  const args = argv.slice(1);
  // .cmd/.bat shims require a shell on Windows; quote args for cmd.exe
  const useShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
  try {
    const res = spawnSync(
      useShell ? `"${cmd}"` : cmd,
      useShell ? args.map((a) => `"${a}"`) : args,
      {
        cwd,
        timeout: Math.min(remaining, 12_000),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: useShell,
      }
    );
    const out = truncate((res.stdout || '') + (res.stderr || ''));
    if (out) results.push(`[lint:${label}]\n${out}`);
  } catch {
    /* never block on runner errors */
  }
}

function lintWeb(file, ext, root) {
  // biome check = lint + format + import sort in one native pass
  const biome = resolveNodeBin(root, '@biomejs/biome', 'biome');
  if (biome && findBiomeConfigDir(root) && !BIOME_UNSUPPORTED_EXTS.has(ext)) {
    run(
      'biome',
      [
        process.execPath,
        biome.script,
        'check',
        '--write',
        '--no-errors-on-unmatched',
        file,
      ],
      root
    );
    return;
  }
  if (JS_EXTS.has(ext)) {
    const eslint = resolveNodeBin(root, 'eslint');
    if (eslint && hasEslintConfig(root)) {
      const cacheDir = join(eslint.nmDir, '.cache');
      try {
        mkdirSync(cacheDir, { recursive: true });
      } catch {
        /* ignore */
      }
      run(
        'eslint',
        [
          process.execPath,
          eslint.script,
          '--fix',
          '--quiet',
          '--cache',
          '--cache-location',
          join(cacheDir, 'forgekit-eslint'),
          file,
        ],
        root
      );
    }
  }
  // prettier last so formatting wins over eslint's fixer; config-gated to
  // respect projects that don't use it
  const prettier = resolveNodeBin(root, 'prettier');
  if (prettier && hasPrettierConfig(root)) {
    run(
      'prettier',
      [
        process.execPath,
        prettier.script,
        '--write',
        '--cache',
        '--ignore-unknown',
        '--log-level',
        'warn',
        file,
      ],
      root
    );
  }
}

function lintPython(file, root) {
  const ruff = findPyTool(root, 'ruff');
  if (ruff) {
    run('ruff', [ruff, 'check', '--fix', file], root);
    run('ruff-format', [ruff, 'format', file], root);
    return;
  }
  const black = findPyTool(root, 'black');
  if (black) run('black', [black, '--quiet', file], root);
  const flake8 = findPyTool(root, 'flake8');
  if (flake8) {
    run('flake8', [flake8, file], root);
  } else if (!black) {
    const pylint = findPyTool(root, 'pylint');
    if (pylint) run('pylint', [pylint, '--score=no', file], root);
  }
}

function cargoEdition(root) {
  try {
    const m = readFileSync(join(root, 'Cargo.toml'), 'utf8').match(
      /^\s*edition\s*=\s*"(\d{4})"/m
    );
    if (m) return m[1];
  } catch {
    /* ignore */
  }
  return '2021';
}

async function main() {
  if (/^(0|false|off)$/i.test(process.env.FORGEKIT_LINT_HOOK ?? ''))
    process.exit(0);

  const raw = await readStdin();
  let filePath;
  try {
    filePath = JSON.parse(raw)?.tool_input?.file_path;
  } catch {
    process.exit(0);
  }
  if (!filePath || SKIP_PATH_RE.test(filePath) || !existsSync(filePath))
    process.exit(0);

  const ext = extname(filePath).toLowerCase();
  if (!HANDLED_EXTS.has(ext)) process.exit(0);

  const root = findProjectRoot(dirname(filePath));
  const relPosix = relative(root, filePath).split(sep).join('/');

  if (JS_EXTS.has(ext) || WEB_ASSET_EXTS.has(ext)) {
    lintWeb(filePath, ext, root);
  } else if (ext === '.py') {
    lintPython(filePath, root);
  } else if (ext === '.go') {
    // goimports = gofmt + import fixing
    const goimports = findOnPath('goimports');
    const gofmt = goimports ?? findOnPath('gofmt');
    if (gofmt) run(goimports ? 'goimports' : 'gofmt', [gofmt, '-w', filePath]);
  } else if (ext === '.rs') {
    const rustfmt = findOnPath('rustfmt');
    // bare rustfmt defaults to edition 2015 and can fail on modern syntax
    if (rustfmt)
      run('rustfmt', [rustfmt, '--edition', cargoEdition(root), filePath]);
  } else if (ext === '.cs') {
    // whitespace-only + --no-restore: full analyzer runs regularly blow the
    // hook timeout
    const dotnet = findOnPath('dotnet');
    if (dotnet && hasCsprojFile(root))
      run(
        'dotnet-format',
        [
          dotnet,
          'format',
          'whitespace',
          root,
          '--include',
          relPosix,
          '--no-restore',
        ],
        root
      );
  } else if (ext === '.kt' || ext === '.kts') {
    const ktlint = findOnPath('ktlint');
    if (ktlint) run('ktlint', [ktlint, '--format', relPosix], root);
  } else if (ext === '.java') {
    const gjf = findOnPath('google-java-format');
    if (gjf) run('google-java-format', [gjf, '--replace', filePath], root);
  } else if (ext === '.rb') {
    const rubocop = findOnPath('rubocop');
    if (rubocop)
      run(
        'rubocop',
        [
          rubocop,
          '--autocorrect',
          '--force-exclusion',
          '--format',
          'quiet',
          filePath,
        ],
        root
      );
  } else if (ext === '.php') {
    const php = findOnPath('php');
    if (php) {
      const pint = join(root, 'vendor', 'bin', 'pint');
      const csFixer = join(root, 'vendor', 'bin', 'php-cs-fixer');
      if (existsSync(pint)) run('pint', [php, pint, filePath], root);
      else if (existsSync(csFixer))
        run('php-cs-fixer', [php, csFixer, 'fix', '--quiet', filePath], root);
    }
  } else if (ext === '.sh' || ext === '.bash') {
    const shfmt = findOnPath('shfmt');
    if (shfmt) run('shfmt', [shfmt, '-w', filePath]);
    const shellcheck = findOnPath('shellcheck');
    if (shellcheck)
      run('shellcheck', [shellcheck, '--format', 'gcc', filePath]);
  } else if (ext === '.tf' || ext === '.tfvars') {
    const terraform = findOnPath('terraform') ?? findOnPath('tofu');
    if (terraform) run('terraform-fmt', [terraform, 'fmt', filePath], root);
  } else if (C_EXTS.has(ext)) {
    const clangFormat = findOnPath('clang-format');
    const hasClangConfig = !!findUp(root, (dir) =>
      existsSync(join(dir, '.clang-format')) ||
      existsSync(join(dir, '_clang-format'))
        ? dir
        : null
    );
    if (clangFormat && hasClangConfig)
      run('clang-format', [clangFormat, '-i', filePath], root);
  } else if (ext === '.dart') {
    const dart = findOnPath('dart');
    if (dart) run('dart-format', [dart, 'format', filePath], root);
  } else if (ext === '.swift') {
    const swiftformat = findOnPath('swiftformat');
    if (swiftformat)
      run('swiftformat', [swiftformat, '--quiet', filePath], root);
    else {
      const swiftFormat = findOnPath('swift-format');
      if (swiftFormat)
        run('swift-format', [swiftFormat, 'format', '-i', filePath], root);
    }
  } else if (ext === '.ex' || ext === '.exs') {
    const mix = findOnPath('mix');
    if (mix) run('mix-format', [mix, 'format', filePath], root);
  }

  // additionalContext must be nested under hookSpecificOutput to reach Claude —
  // top-level additionalContext is silently ignored
  if (results.length)
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: results.join('\n'),
        },
      })
    );

  process.exit(0); // never block
}

main().catch(() => process.exit(0));
