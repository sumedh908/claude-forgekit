// Runs the scanners that are already installed. Installs nothing and runs no project code.
// Usage: node run-scanners.mjs [path] [--only name,name]
// Scanners that use the network are skipped here: network-scan.mjs runs them.
//
// Statuses: clean, findings, failed, not-installed, skipped, not-applicable.
// Only `clean` means a scanner ran and reported nothing.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findProgram, listFiles, repoRoot, runCli, scopedPath } from './lib.mjs';

const TIMEOUT_MS = 10 * 60 * 1000;
const PUBLIC_NPM = 'https://registry.npmjs.org/';

// Only rule, location and severity are kept: raw scanner output can quote code and secrets
const finding = (rule, file, line, severity) => ({ rule, file, line, severity });

/** One entry per advisory. `via` holds an advisory, or the name of the dependency that has one. */
export function parseNpmAudit(json) {
  if (json.error || !json.vulnerabilities) throw new Error(json.error?.summary ?? 'no audit result');
  return Object.values(json.vulnerabilities).flatMap((v) => {
    const advisories = v.via.filter((via) => typeof via === 'object');
    if (!advisories.length) {
      const rule = `${v.name} ${v.range} (through ${v.via.join(', ')})`;
      return [finding(rule, 'package-lock.json', undefined, v.severity)];
    }
    return advisories.map((a) => ({
      ...finding(`${v.name} ${a.range}`, 'package-lock.json', undefined, a.severity),
      title: a.title,
      url: a.url,
      cvss: a.cvss?.score || undefined,
    }));
  });
}

export const SCANNERS = [
  {
    name: 'gitleaks',
    versionArgs: ['version'],
    args: (target) => ['detect', '--source', target, '--redact', '--no-banner', '--exit-code', '0', '--report-format', 'json', '--report-path', '-'],
    parse: (json) => json.map((r) => finding(r.RuleID, r.File, r.StartLine)),
  },
  {
    name: 'semgrep',
    network: 'downloads rules from semgrep.dev',
    args: (target) => ['scan', '--config', 'p/default', '--json', '--quiet', '--metrics=off', target],
    parse: (json) => {
      if (json.errors?.some((e) => e.level === 'error')) throw new Error('semgrep reported errors');
      return json.results.map((r) => finding(r.check_id, r.path, r.start?.line, r.extra?.severity));
    },
  },
  {
    name: 'osv-scanner',
    network: 'sends package names and versions to osv.dev',
    okCodes: [0, 1],
    args: (target) => ['scan', 'source', '--recursive', '--format', 'json', target],
    parse: (json) =>
      json.results.flatMap((result) =>
        result.packages.flatMap((p) =>
          (p.vulnerabilities ?? []).map((v) =>
            finding(`${v.id} ${p.package.name}@${p.package.version}`, result.source.path),
          ),
        ),
      ),
  },
  {
    name: 'trivy',
    network: 'downloads its vulnerability and check databases',
    args: (target) => ['fs', '--scanners', 'vuln,misconfig', '--format', 'json', '--quiet', target],
    parse: (json) =>
      (json.Results ?? []).flatMap((result) => [
        ...(result.Vulnerabilities ?? []).map((v) =>
          finding(`${v.VulnerabilityID} ${v.PkgName}@${v.InstalledVersion}`, result.Target, undefined, v.Severity),
        ),
        ...(result.Misconfigurations ?? []).map((m) =>
          finding(m.ID, result.Target, m.CauseMetadata?.StartLine, m.Severity),
        ),
      ]),
  },
  {
    name: 'checkov',
    okCodes: [0, 1],
    applies: (files) => files.some((f) => /\.(tf|bicep)$|Dockerfile|\.github\/workflows\//.test(f)),
    // A repository config can point Checkov at Python checks of its own, which would run them
    refuses: (files) =>
      files.some((f) => /(^|\/)\.checkov\.ya?ml$/.test(f))
        ? 'the repository has a Checkov config, which can run repository code'
        : null,
    args: (target) => ['--directory', target, '--output', 'json', '--skip-download', '--quiet'],
    parse: (json) =>
      [json].flat().flatMap((report) =>
        (report.results?.failed_checks ?? []).map((c) =>
          finding(c.check_id, c.file_path, c.file_line_range?.[0], c.severity),
        ),
      ),
  },
  {
    name: 'npm-audit',
    program: 'npm',
    network: 'sends the dependency tree to the public npm registry',
    okCodes: [0, 1],
    applies: (files) => files.some((f) => f === 'package-lock.json'),
    args: () => ['audit', '--json', '--ignore-scripts', `--registry=${PUBLIC_NPM}`],
    parse: parseNpmAudit,
  },
  {
    name: 'pip-audit',
    network: 'sends package names and versions to pypi.org',
    okCodes: [0, 1],
    applies: (files) => files.includes('requirements.txt'),
    // Without these two flags pip-audit resolves the requirements, which can run setup scripts
    args: () => ['--requirement', 'requirements.txt', '--no-deps', '--disable-pip', '--format', 'json'],
    parse: (json) =>
      json.dependencies.flatMap((d) =>
        (d.vulns ?? []).map((v) => finding(`${v.id} ${d.name}@${d.version}`, 'requirements.txt')),
      ),
  },
];

/** The command to spawn. On Windows npm is a .cmd file, so its JavaScript is run with Node. */
function commandFor(scanner, root) {
  const program = findProgram(scanner.program ?? scanner.name, root);
  if (!program) return null;
  if (!/\.(cmd|bat)$/i.test(program)) return [program];
  const script = join(dirname(program), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (scanner.program === 'npm' && existsSync(script)) return [process.execPath, script];
  throw new Error(`cannot run a batch file safely: ${program}`);
}

export function runScanner(scanner, { root, files, target, allowNetwork }) {
  const result = (status, extra = {}) => ({ scanner: scanner.name, status, ...extra });
  if (scanner.applies && !scanner.applies(files)) return result('not-applicable');
  try {
    const command = commandFor(scanner, root);
    if (!command) return result('not-installed');
    const refusal = scanner.refuses?.(files);
    if (refusal) return result('skipped', { reason: refusal });
    if (scanner.network && !allowNetwork) {
      return result('skipped', { reason: `run network-scan.mjs after asking: ${scanner.network}` });
    }
    const [program, ...prefix] = command;
    const probe = spawnSync(program, [...prefix, ...(scanner.versionArgs ?? ['--version'])], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000,
    });
    const version = probe.status === 0 ? probe.stdout.trim().split('\n')[0].slice(0, 60) : 'unknown';
    const run = spawnSync(program, [...prefix, ...scanner.args(target)], {
      cwd: root,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      maxBuffer: 256 * 1024 * 1024,
    });
    if (run.error) throw run.error;
    if (!(scanner.okCodes ?? [0]).includes(run.status)) {
      throw new Error(`exit code ${run.status ?? run.signal}`);
    }
    const findings = scanner.parse(JSON.parse(run.stdout));
    return result(findings.length ? 'findings' : 'clean', { version, findings });
  } catch (error) {
    // The message can quote scanner output, so keep it short and on one line
    return result('failed', { reason: error.message.split('\n')[0].slice(0, 200) });
  }
}

export function runScanners(root, { path = '', allowNetwork = false, only = [] } = {}) {
  const unknown = only.filter((name) => !SCANNERS.some((s) => s.name === name));
  if (unknown.length) throw new Error(`Unknown scanner: ${unknown.join(', ')}`);
  const target = scopedPath(root, path) || '.';
  const { files } = listFiles(root);
  const results = SCANNERS.filter((s) => !only.length || only.includes(s.name)).map((scanner) =>
    runScanner(scanner, { root, files, target, allowNetwork }),
  );
  const has = (status) => results.some((r) => r.status === status);
  let status = 'incomplete';
  if (has('failed')) status = 'failed';
  else if (has('findings')) status = 'findings';
  else if (has('clean') && results.every((r) => ['clean', 'not-applicable'].includes(r.status))) {
    status = 'clean';
  }
  return {
    check: 'scanners',
    status,
    results,
    note: 'Scanner output is a lead to verify, not a finding. Anything not `clean` or `findings` is a coverage gap.',
  };
}

export function parseScanArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--only') options.only = (args[(i += 1)] ?? '').split(',').filter(Boolean);
    else if (args[i].startsWith('-')) throw new Error(`Unknown option: ${args[i]}`);
    else options.path = args[i];
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli((args) => runScanners(repoRoot(), parseScanArgs(args)));
}
