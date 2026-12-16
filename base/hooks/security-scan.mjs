#!/usr/bin/env node
// ForgeKit — static security pattern scanner
// Event: PreToolUse(Write|Edit)
// Pure regex scan — zero external tools, zero external dependencies.
// Outputs WARN lines only. NEVER blocks (always exits 0).

import { readFileSync } from 'fs';
import { extname } from 'path';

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
  // Hardcoded secrets — not in comments, not in test/mock files
  [
    'HARDCODED_SECRET',
    /(?:api_key|apikey|api_secret|auth_token|access_token|secret_key|private_key|password|passwd|pwd)\s*[:=]\s*['"`][A-Za-z0-9+/=_\-]{8,}['"`]/i,
    null,
  ],
  [
    'HARDCODED_SECRET',
    /(?:AWS_SECRET|GITHUB_TOKEN|STRIPE_SECRET|TWILIO_AUTH|SENDGRID_API_KEY)\s*=\s*['"`][A-Za-z0-9+/=_\-]{16,}['"`]/i,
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

function scanFile(filePath, content, ext) {
  const warnings = [];
  const lines = content.split('\n');

  for (const [label, pattern, applicableExts] of PATTERNS) {
    if (applicableExts && !applicableExts.has(ext)) continue;

    lines.forEach((line, idx) => {
      if (isComment(line)) return;
      if (pattern.test(line)) {
        warnings.push(
          `WARN [${label}] ${filePath}:${idx + 1} — ${line.trim().slice(0, 120)}`
        );
      }
    });
  }

  return warnings;
}

async function main() {
  const raw = await readStdin();
  let filePath, content;
  try {
    const data = JSON.parse(raw);
    const toolName = data?.tool_name;
    filePath = data?.tool_input?.file_path;
    // Write tool exposes the new file as file_text; Edit tool exposes the replacement as new_string
    content =
      toolName === 'Write'
        ? data?.tool_input?.file_text
        : data?.tool_input?.new_string;
  } catch {
    process.exit(0);
  }
  if (!filePath) process.exit(0);

  const ext = extname(filePath).toLowerCase();
  if (!SCANNABLE_EXTS.has(ext)) process.exit(0);

  // Fallback: read existing file (e.g. empty new_string deletion edits)
  if (!content) {
    try {
      content = readFileSync(filePath, 'utf8');
    } catch {
      process.exit(0);
    }
  }

  if (!content || content.length > MAX_SCAN_BYTES) process.exit(0);

  const warnings = scanFile(filePath, content, ext);
  if (warnings.length > 0) {
    const lines = warnings.slice(0, 10);
    if (warnings.length > 10)
      lines.push(
        `... (${warnings.length - 10} more warnings — review carefully)`
      );
    // additionalContext must be nested under hookSpecificOutput — top-level additionalContext is silently ignored
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          additionalContext: lines.join('\n'),
        },
      })
    );
  }

  process.exit(0); // security scan NEVER blocks writes
}

main().catch(() => process.exit(0));
