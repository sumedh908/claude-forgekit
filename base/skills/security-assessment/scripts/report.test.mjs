import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compare, finalize, fingerprint, leakedSecrets, toCsv, validate } from './report.mjs';

const finding = (over = {}) => ({
  anchor: 'GET /a', title: 'T', severity: 'High', confidence: 'Confirmed', domain: 'application-code',
  location: 'src/a.js:3', evidence: 'e', attackScenario: 's', impact: 'i', likelihood: 'l',
  cwe: 'CWE-639', standards: 'A01', fix: 'f', effort: 'Small', owner: 'o', verification: 'v', ...over,
});
const draft = (over = {}) => ({
  recommendation: 'no-go', findings: [finding()], controls: [],
  domainsChecked: ['application-code'], ...over,
});
const first = () => compare(draft(), [], '2026-01-01');

describe('validate', () => {
  it('accepts a complete draft', () => {
    assert.deepStrictEqual(validate(draft()), []);
  });

  it('requires evidence for Pass and a question for Not Verified', () => {
    const controls = [{ control: 'a', status: 'Pass' }, { control: 'b', status: 'Not Verified' }];
    assert.strictEqual(validate(draft({ controls })).length, 2);
  });

  it('requires an approver and expiry for an accepted risk', () => {
    const findings = [finding({ accepted: { approver: 'x' } })];
    assert.match(validate(draft({ findings }))[0], /approver and an expiry/);
  });
});

describe('compare', () => {
  it('keeps the id and marks a finding that moved lines as Open', () => {
    const [next] = compare(draft({ findings: [finding({ location: 'src/a.js:40' })] }), first(), '2026-02-01');
    assert.deepStrictEqual([next.id, next.status], ['SA-001', 'Open']);
  });

  it('does not call a missing finding fixed unless it was verified', () => {
    const [next] = compare(draft({ findings: [] }), first(), '2026-02-01');
    assert.strictEqual(next.status, 'Open');
  });

  it('marks a verified fix, and Regressed when it returns', () => {
    const fixed = compare(draft({ findings: [], verifiedFixed: ['SA-001'] }), first(), '2026-02-01');
    assert.strictEqual(fixed[0].status, 'Fixed (verified)');
    assert.strictEqual(compare(draft(), fixed, '2026-03-01')[0].status, 'Regressed');
  });

  it('reopens an accepted risk after it expires', () => {
    const findings = [finding({ accepted: { approver: 'x', expires: '2026-01-31' } })];
    const accepted = compare(draft({ findings }), [], '2026-01-01');
    assert.strictEqual(accepted[0].status, 'Accepted Risk');
    assert.strictEqual(compare(draft(), accepted, '2026-02-01')[0].status, 'Open');
  });

  it('gives different anchors different fingerprints', () => {
    assert.notStrictEqual(fingerprint(finding()), fingerprint(finding({ anchor: 'GET /b' })));
  });
});

describe('toCsv', () => {
  it('stops a spreadsheet formula', () => {
    assert.match(toCsv([{ title: '=HYPERLINK("x")' }]), /"'=HYPERLINK\(""x""\)"/);
  });
});

describe('report files', () => {
  it('puts the report in docs/reviews and checks it for secrets', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'report-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: root });
    const runDir = join(root, 'security-reports', '2026-01-02');
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, 'findings.draft.json'), JSON.stringify(draft()));

    const result = await finalize(root, 'security-reports/2026-01-02');
    assert.match(result.reportPath, /^docs\/reviews\/security-assessment-20260102-\d{6}\.md$/);
    assert.strictEqual(JSON.parse(readFileSync(join(runDir, 'findings.json'))).findings.length, 1);

    // Assembled at runtime so that no secret-shaped text is committed
    writeFileSync(join(root, result.reportPath), `key ${['AKIA', 'QZ7RN4WTLB2XK9PD'].join('')}\n`);
    assert.deepStrictEqual(await leakedSecrets(root, runDir), [`${result.reportPath}:1`]);
  });
});
