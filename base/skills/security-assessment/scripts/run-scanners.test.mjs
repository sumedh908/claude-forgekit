import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseNpmAudit, runScanner } from './run-scanners.mjs';

// Node stands in for a scanner, so no real tool is needed
const fake = (code, extra = {}) => ({
  name: 'node',
  args: () => ['-e', code],
  parse: (json) => json,
  ...extra,
});
const run = (scanner, options = {}) =>
  runScanner(scanner, { root: import.meta.dirname, files: [], target: '.', ...options });

describe('runScanner', () => {
  it('is clean only when the scanner ran and reported nothing', () => {
    assert.strictEqual(run(fake('console.log("[]")')).status, 'clean');
  });

  for (const [label, code] of [
    ['exits with an error', 'console.log("[]"); process.exit(3)'],
    ['prints something unreadable', 'console.log("oops")'],
    ['prints nothing', ''],
  ]) {
    it(`fails when the scanner ${label}`, () => {
      assert.strictEqual(run(fake(code)).status, 'failed');
    });
  }

  it('reports a missing tool as not installed', () => {
    assert.strictEqual(run(fake('', { name: 'no-such-scanner' })).status, 'not-installed');
  });

  it('skips a network scanner unless the network is allowed', () => {
    const scanner = fake('console.log("[]")', { network: 'sends names' });
    assert.strictEqual(run(scanner).status, 'skipped');
    assert.strictEqual(run(scanner, { allowNetwork: true }).status, 'clean');
  });
});

describe('parseNpmAudit', () => {
  it('keeps each advisory, and names the source of an indirect one', () => {
    const advisory = { range: '<2', severity: 'high', title: 'Bad', url: 'https://x.test/GHSA-1', cvss: { score: 7.5 } };
    const found = parseNpmAudit({
      vulnerabilities: {
        a: { name: 'a', range: '<2', severity: 'high', via: [advisory] },
        b: { name: 'b', range: '*', severity: 'high', via: ['a'] },
      },
    });
    assert.deepStrictEqual(found.map((f) => [f.rule, f.url]), [
      ['a <2', 'https://x.test/GHSA-1'],
      ['b * (through a)', undefined],
    ]);
  });

  it('throws when the audit did not run', () => {
    assert.throws(() => parseNpmAudit({ error: { summary: 'offline' } }), /offline/);
  });
});
