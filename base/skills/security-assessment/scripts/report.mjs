// Checks a drafted assessment, compares it with the previous run and writes the results.
// Usage: node report.mjs security-reports/YYYY-MM-DD
//        Reads findings.draft.json there; writes findings.json and risk-register.csv.
//        Returns reportPath, where the final report belongs.
//        node report.mjs security-reports/YYYY-MM-DD --check-secrets
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findSecrets, isInside, repoRoot, runCli } from './lib.mjs';
import { scanSecrets } from './secret-scan.mjs';

export const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Info'];
export const CONFIDENCES = ['Confirmed', 'Likely', 'Needs verification'];
export const CONTROL_STATUSES = ['Pass', 'Fail', 'Partial', 'Not Verified', 'Not Applicable'];
export const DOMAINS = [
  'application-code', 'secrets-crypto', 'dependencies', 'cicd-sdlc', 'infrastructure',
  'identity-access', 'data-privacy', 'logging-incident', 'ai-llm',
];
const RECOMMENDATIONS = ['go', 'go with conditions', 'no-go'];
const REVIEWS = 'docs/reviews';
const SLA_DAYS = { Critical: 7, High: 30, Medium: 90, Low: 180, Info: null };
const REQUIRED = [
  'anchor', 'title', 'severity', 'confidence', 'domain', 'location', 'evidence', 'attackScenario',
  'impact', 'likelihood', 'cwe', 'standards', 'fix', 'effort', 'owner', 'verification',
];
const COLUMNS = ['id', 'title', 'severity', 'confidence', 'status', 'domain', 'location', 'owner', 'effort', 'slaDays', 'approver', 'expires'];

const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';

export function validate(draft) {
  const errors = [];
  if (!RECOMMENDATIONS.includes(draft.recommendation)) {
    errors.push(`recommendation must be one of: ${RECOMMENDATIONS.join(', ')}`);
  }
  for (const field of ['findings', 'controls', 'domainsChecked']) {
    if (!Array.isArray(draft[field])) errors.push(`${field} must be a list`);
  }
  if (errors.length) return errors;
  for (const domain of draft.domainsChecked) {
    if (!DOMAINS.includes(domain)) errors.push(`unknown domain: ${domain}`);
  }
  draft.findings.forEach((finding, i) => {
    const at = `findings[${i}]`;
    for (const field of REQUIRED) if (isBlank(finding[field])) errors.push(`${at}.${field} is missing`);
    if (!SEVERITIES.includes(finding.severity)) errors.push(`${at}.severity is not valid`);
    if (!CONFIDENCES.includes(finding.confidence)) errors.push(`${at}.confidence is not valid`);
    if (!DOMAINS.includes(finding.domain)) errors.push(`${at}.domain is not valid`);
    const accepted = finding.accepted;
    if (accepted && (isBlank(accepted.approver) || !/^\d{4}-\d{2}-\d{2}$/.test(accepted.expires))) {
      errors.push(`${at}.accepted needs an approver and an expiry date (YYYY-MM-DD)`);
    }
  });
  draft.controls.forEach((control, i) => {
    const at = `controls[${i}]`;
    if (isBlank(control.control)) errors.push(`${at}.control is missing`);
    if (!CONTROL_STATUSES.includes(control.status)) errors.push(`${at}.status is not valid`);
    if (control.status === 'Pass' && isBlank(control.evidence)) errors.push(`${at}: Pass needs evidence`);
    if (control.status === 'Not Verified' && isBlank(control.question)) {
      errors.push(`${at}: Not Verified needs a question for the owner`);
    }
  });
  const fingerprints = draft.findings.map(fingerprint);
  if (new Set(fingerprints).size !== fingerprints.length) {
    errors.push('two findings share cwe, file and anchor: merge them or give them different anchors');
  }
  return errors;
}

/** Stable across runs: line numbers and wording change, so neither is part of it. */
export function fingerprint({ cwe, location, anchor }) {
  const file = String(location).replace(/:\d+(-\d+)?$/, '');
  const text = [cwe, file, anchor].map((part) => String(part).trim().toLowerCase()).join('|');
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

export function compare(draft, previous = [], date) {
  const before = new Map(previous.map((finding) => [finding.fingerprint, finding]));
  let lastId = Math.max(0, ...previous.map((f) => Number(f.id?.slice(3)) || 0));
  const nextId = () => `SA-${String((lastId += 1)).padStart(3, '0')}`;

  const current = draft.findings.map((finding) => {
    const key = fingerprint(finding);
    const old = before.get(key);
    before.delete(key);
    const accepted = finding.accepted ?? old?.accepted;
    let status = 'New';
    if (old) status = old.status === 'Fixed (verified)' ? 'Regressed' : 'Open';
    if (accepted && accepted.expires >= date) status = 'Accepted Risk';
    const note = accepted && accepted.expires < date ? `Risk acceptance expired on ${accepted.expires}` : undefined;
    return { ...finding, accepted, id: old?.id ?? nextId(), fingerprint: key, status, note };
  });

  // Findings that are gone. Absence alone does not prove a fix
  const verified = new Set(draft.verifiedFixed ?? []);
  const gone = [...before.values()].map((old) => {
    if (old.status === 'Fixed (verified)') return old;
    if (verified.has(old.id) && draft.domainsChecked.includes(old.domain)) {
      return { ...old, status: 'Fixed (verified)', note: undefined };
    }
    const status = old.status === 'Accepted Risk' && old.accepted?.expires >= date ? old.status : 'Open';
    return { ...old, status, note: 'Not re-verified in this run' };
  });

  return [...current, ...gone]
    .map((finding) => ({ ...finding, slaDays: SLA_DAYS[finding.severity] }))
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.id.localeCompare(b.id));
}

/** Quotes a CSV cell and stops a spreadsheet from running it as a formula. */
export function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export const toCsv = (findings) =>
  [COLUMNS, ...findings.map((f) => COLUMNS.map((c) => f[c] ?? f.accepted?.[c]))]
    .map((row) => row.map(csvCell).join(','))
    .join('\n') + '\n';

/** The newest findings.json of this run or an earlier one. */
function previousRun(runDir) {
  const reports = dirname(runDir);
  const earlier = readdirSync(reports)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name) && name <= basename(runDir))
    .sort()
    .reverse()
    .map((name) => join(reports, name, 'findings.json'))
    .find((file) => existsSync(file));
  return earlier ? { file: earlier, ...JSON.parse(readFileSync(earlier, 'utf8')) } : null;
}

/** `docs/reviews/security-assessment-YYYYMMDD-HHMMSS.md`, named like the kit's other review reports. */
export function reportPath(date, now = new Date()) {
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join('');
  return `${REVIEWS}/security-assessment-${date.replaceAll('-', '')}-${time}.md`;
}

/** The working files of a run and the reports written for its date. */
function outputFiles(root, runDir) {
  const prefix = `security-assessment-${basename(runDir).replaceAll('-', '')}-`;
  const reviews = join(root, REVIEWS);
  const reports = existsSync(reviews)
    ? readdirSync(reviews).filter((name) => name.startsWith(prefix))
    : [];
  return [
    ...readdirSync(runDir).map((name) => ({ name, path: join(runDir, name) })),
    ...reports.map((name) => ({ name: `${REVIEWS}/${name}`, path: join(reviews, name) })),
  ];
}

/** Report files that contain a secret, by pattern or because they repeat one from the repository. */
export async function leakedSecrets(root, runDir) {
  const values = [];
  const { findings } = await scanSecrets(root, { history: false });
  const sources = findings.map((f) => f.file).filter((file) => !file.startsWith(`${REVIEWS}/security-assessment-`));
  for (const file of new Set(sources)) {
    values.push(...findSecrets(readFileSync(join(root, file), 'utf8'), file).map((s) => s.value));
  }
  const leaks = [];
  for (const { name, path } of outputFiles(root, runDir)) {
    const text = readFileSync(path, 'utf8');
    const lines = new Set(findSecrets(text, name).map((s) => s.line));
    text.split('\n').forEach((line, i) => {
      if (values.some((value) => line.includes(value))) lines.add(i + 1);
    });
    for (const line of lines) leaks.push(`${name}:${line}`);
  }
  return leaks;
}

export function reportDir(root, path) {
  const runDir = resolve(root, path ?? '');
  if (!isInside(join(root, 'security-reports'), runDir) || !/^\d{4}-\d{2}-\d{2}$/.test(basename(runDir))) {
    throw new Error('Expected a folder such as security-reports/2026-01-31');
  }
  return runDir;
}

export async function finalize(root, path) {
  const runDir = reportDir(root, path);
  const draft = JSON.parse(readFileSync(join(runDir, 'findings.draft.json'), 'utf8'));
  const errors = validate(draft);
  if (errors.length) return { check: 'report', status: 'failed', errors };
  const leaks = await leakedSecrets(root, runDir);
  if (leaks.length) {
    return { check: 'report', status: 'failed', errors: leaks.map((at) => `unmasked secret in ${at}`) };
  }
  const previous = previousRun(runDir);
  const findings = compare(draft, previous?.findings, basename(runDir));
  const { verifiedFixed, ...rest } = draft;
  writeFileSync(join(runDir, 'findings.json'), `${JSON.stringify({ ...rest, findings }, null, 2)}\n`);
  writeFileSync(join(runDir, 'risk-register.csv'), toCsv(findings));
  mkdirSync(join(root, REVIEWS), { recursive: true });
  const count = (key) => findings.reduce((all, f) => ({ ...all, [f[key]]: (all[f[key]] ?? 0) + 1 }), {});
  return {
    check: 'report',
    status: 'clean',
    comparedWith: previous?.file ?? null,
    reportPath: reportPath(basename(runDir)),
    bySeverity: count('severity'),
    byStatus: count('status'),
    findings: findings.map(({ id, status, severity, title }) => ({ id, status, severity, title })),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli(async ([path, flag]) => {
    const root = repoRoot();
    if (flag !== '--check-secrets') return finalize(root, path);
    const leaks = await leakedSecrets(root, reportDir(root, path));
    return { check: 'report-secrets', status: leaks.length ? 'failed' : 'clean', leaks };
  });
}
