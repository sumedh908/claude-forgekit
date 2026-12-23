#!/usr/bin/env node
// ForgeKit — static security pattern scanner
// Event: PreToolUse(Write|Edit)
// Pure regex scan — zero external tools, zero external dependencies.
// Denies a write that adds a hardcoded secret; every other finding is a warning.
// The decision goes through permissionDecision, so the exit code is always 0.

import { readFileSync } from 'fs';
import { extname, relative } from 'path';

const SCANNABLE_EXTS = new Set([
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
  '.py',
  '.rb',
  '.php',
  '.go',
  '.java',
  '.rs',
  '.cs',
  '.swift',
  '.sql',
]);

// Bound worst-case scan duration on huge generated/data files — regular
// source files never approach this size
const MAX_SCAN_BYTES = 500_000;
const MAX_LISTED_FINDINGS = 10;

const SECRET_LABEL = 'HARDCODED_SECRET';
// Fixtures often hold fake credentials, so findings there only warn
const TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__|mocks?|__mocks__|fixtures)\/|[._](?:test|spec|mock)\.[^/]+$|(?:^|\/)test_[^/]+\.py$/i;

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

// Patterns: [label, regex, languages it applies to (null = all)]
const PATTERNS = [
  // Hardcoded secrets — group 1 is the value
  [
    SECRET_LABEL,
    /(?:api_key|apikey|api_secret|auth_token|access_token|secret_key|private_key|password|passwd|pwd)\s*[:=]\s*['"`]([A-Za-z0-9+/=_\-]{8,})['"`]/i,
    null,
  ],
  [
    SECRET_LABEL,
    /(?:AWS_SECRET|GITHUB_TOKEN|STRIPE_SECRET|TWILIO_AUTH|SENDGRID_API_KEY)\s*=\s*['"`]([A-Za-z0-9+/=_\-]{16,})['"`]/i,
    null,
  ],

  // Dangerous eval
  [
    'DANGEROUS_EVAL',
    /\beval\s*\(/,
    new Set([
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mts',
      '.mjs',
      '.cjs',
      '.cts',
      '.py',
      '.rb',
    ]),
  ],
  [
    'DANGEROUS_EVAL',
    /exec\s*\(\s*(?:request|req|params|body|query|user_input|data)/,
    new Set(['.py', '.rb', '.php']),
  ],

  // SQL injection risk — string concatenation into SQL
  [
    'SQL_INJECTION_RISK',
    /(?:query|execute|raw|sql)\s*\(\s*[`'"].*?\$\{|(?:query|execute|raw|sql)\s*\(\s*[`'"]\s*SELECT.*?\+\s*(?:req|request|params|body|user|input)/i,
    new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs']),
  ],
  [
    'SQL_INJECTION_RISK',
    /(?:cursor\.execute|session\.execute|db\.execute|connection\.execute)\s*\(\s*(?:f['"]|['"].*?%\s*\()/,
    new Set(['.py']),
  ],
  [
    'SQL_INJECTION_RISK',
    /(?:query|execute)\s*\(\s*"[^"]*"\s*\+\s*(?!\s*")\w/,
    new Set(['.java', '.go']),
  ],

  // Unsafe deserialization
  ['UNSAFE_DESERIALIZATION', /pickle\.loads?\s*\(/, new Set(['.py'])],
  [
    'UNSAFE_DESERIALIZATION',
    /yaml\.load\s*\([^,)]+\)(?!\s*,\s*Loader\s*=\s*yaml\.(?:safe_load|SafeLoader|FullLoader))/,
    new Set(['.py']),
  ],
  ['UNSAFE_DESERIALIZATION', /Marshal\.load\s*\(/, new Set(['.rb'])],
  [
    'UNSAFE_DESERIALIZATION',
    /unserialize\s*\(\s*\$(?:_(?:GET|POST|REQUEST|COOKIE)|user|input|data)/,
    new Set(['.php']),
  ],
  [
    'UNSAFE_DESERIALIZATION',
    /ObjectInputStream|readObject\s*\(\)/,
    new Set(['.java']),
  ],

  // XSS / unsafe HTML injection
  [
    'XSS_RISK',
    /dangerouslySetInnerHTML\s*=\s*\{\{?\s*__html\s*:\s*(?!['"`]\s*['"`])/,
    new Set(['.tsx', '.jsx', '.ts', '.js']),
  ],
  ['XSS_RISK', /v-html\s*=\s*["']/, new Set(['.vue'])],
  ['XSS_RISK', /\{@html\s+(?!['"`][^'"`]*['"`])/, new Set(['.svelte'])],
  [
    'XSS_RISK',
    /\.innerHTML\s*=\s*(?!['"`][^${]*['"`])/,
    new Set(['.ts', '.tsx', '.js', '.jsx', '.vue', '.svelte']),
  ],

  // C# raw SQL / EF Core string interpolation risk
  [
    'SQL_INJECTION_RISK',
    /(?:FromSqlRaw|ExecuteSqlRaw|FromSqlInterpolated|ExecuteSqlInterpolated)\s*\(\s*\$"[^"]*\{(?!nameof)/,
    new Set(['.cs']),
  ],
  [
    'SQL_INJECTION_RISK',
    /new\s+SqlCommand\s*\(\s*(?:string\.Format|[^"]*\+\s*(?:request|req|param|input|user|dto))/,
    new Set(['.cs']),
  ],

  // Command injection
  [
    'COMMAND_INJECTION',
    /(?:child_process\.exec|shell_exec|system|passthru|popen)\s*\(\s*(?:req|request|params|body|user_input|\$_(?:GET|POST|REQUEST))/,
    null,
  ],
  [
    'COMMAND_INJECTION',
    /subprocess\.(?:call|run|Popen)\s*\(.*shell\s*=\s*True.*(?:req|request|input|user|data)/,
    new Set(['.py']),
  ],
];

function isComment(line) {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('/*')
  );
}

/**
 * Whether the line adds a secret that the file does not hold yet. Values without a digit are
 * mostly labels and placeholders ("Password", "your-api-key"), so they do not count.
 */
function addsSecret(line, pattern, previousText) {
  const matches = [...line.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))];
  return matches.some(([text, value]) => /\d/.test(value) && !previousText.includes(text));
}

/** Returns one { label, line, text, isNewSecret } per pattern and matching line. */
function scanText(content, ext, previousText) {
  const lines = content.split('\n');
  return PATTERNS.filter(([, , exts]) => !exts || exts.has(ext)).flatMap(([label, pattern]) =>
    lines.flatMap((line, idx) => {
      if (isComment(line) || !pattern.test(line)) return [];
      const isNewSecret = label === SECRET_LABEL && addsSecret(line, pattern, previousText);
      return [{ label, line: idx + 1, text: line.trim().slice(0, 120), isNewSecret }];
    })
  );
}

function isTestFile(filePath, projectDir) {
  // Relative, so that a project inside a folder named "test" is still protected
  return TEST_FILE.test(relative(projectDir, filePath).replace(/\\/g, '/'));
}

/** The file as it is before this write, or '' when it cannot be read (usually a new file). */
function readPrevious(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function denial(filePath, secrets) {
  // Leaves the matched text out, so that the secret is not repeated in the transcript
  const lines = [...new Set(secrets.map(({ line }) => line))].join(', ');
  return {
    permissionDecision: 'deny',
    permissionDecisionReason:
      `[security-scan] BLOCKED: hardcoded secret in ${filePath}, line ${lines} of the new text. ` +
      'Read it from an environment variable or a secrets manager instead. ' +
      'If it is not a real secret, ask the user how to proceed.',
  };
}

function warning(filePath, findings) {
  const lines = findings
    .slice(0, MAX_LISTED_FINDINGS)
    .map(({ label, line, text }) => `WARN [${label}] ${filePath}:${line} — ${text}`);
  const hidden = findings.length - lines.length;
  if (hidden > 0) lines.push(`... (${hidden} more warnings — review carefully)`);
  return { additionalContext: lines.join('\n') };
}

async function main() {
  const { tool_name: toolName, tool_input: input, cwd } = JSON.parse(await readStdin());
  const filePath = input?.file_path;
  if (!filePath) return;

  const ext = extname(filePath).toLowerCase();
  if (!SCANNABLE_EXTS.has(ext)) return;

  const previousText = readPrevious(filePath);
  // An edit that only deletes has no new text: warn about what the file already holds
  const content = (toolName === 'Write' ? input.content : input.new_string) || previousText;
  if (content.length > MAX_SCAN_BYTES) return;

  const findings = scanText(content, ext, previousText);
  if (findings.length === 0) return;

  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? cwd ?? process.cwd();
  const secrets = isTestFile(filePath, projectDir) ? [] : findings.filter(({ isNewSecret }) => isNewSecret);
  const output = secrets.length > 0 ? denial(filePath, secrets) : warning(filePath, findings);
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...output } }));
}

// Unreadable input must not stop the user's work
main().catch(() => process.exit(0));
