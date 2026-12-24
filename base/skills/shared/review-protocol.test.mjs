import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const BASE = new URL('../../', import.meta.url);
const read = async (path) => (await readFile(new URL(path, BASE), 'utf8')).replaceAll('\r\n', '\n');

const AREA_BY_AGENT = Object.freeze({
  'clean-code-auditor': 'clean-code',
  'code-quality-reviewer': 'code',
  'db-query-analyzer': 'db-architecture',
  'db-query-reviewer': 'db-query',
  'db-schema-reviewer': 'db-schema',
  'documentation-accuracy-reviewer': 'docs',
  'eval-auditor': 'evals',
  'infra-cicd-reviewer': 'infra',
  'performance-reviewer': 'performance',
  'security-code-reviewer': 'security',
  'test-coverage-reviewer': 'tests',
});
const OLD_INPUTS =
  /\b(FILES|SECURITY_FILES|DELETED_FILES|POST_REVIEW_FILES|FILE_COUNT|ADDITIONS_COUNT|SOURCE|DIFF_CONTEXT|CLAUDE_MD_CONTEXT|PRIOR_REVIEW_FOUND|PRIOR_FINDINGS_(RAW|SUMMARY)|REVIEW_CALIBRATION_PATH)\b/;
const SKILLS = ['review-code', 'db-review', 'clean-code-audit'];
const FINDING = /^- \S+:\d+ — (CRITICAL|HIGH|MEDIUM|LOW) — .+ — .+$/;

const protocol = await read('skills/shared/review-protocol.md');
const exampleFindings = protocol.split('### Form: wrong and right')[1].match(/^- src\/upload.*$/gm);
const example = protocol.match(/```\n(VERDICT: [\s\S]*?)\n```/)[1].split('\n');

describe('review agents', () => {
  for (const [agent, area] of Object.entries(AREA_BY_AGENT)) {
    it(`${agent} follows the protocol and brings only its own area`, async () => {
      const text = await read(`agents/${agent}.md`);

      assert.match(text, /\.claude\/skills\/shared\/review-protocol\.md/);
      assert.ok(text.includes(`- **Area:** \`${area}\``));
      assert.match(text, /^\*\*Groups:\*\* \S/m);
      assert.doesNotMatch(text, OLD_INPUTS);
      assert.doesNotMatch(text, /Output Format|ASSESSMENT:|🔴|🟡|🟢/i);
    });
  }
});

describe('review protocol', () => {
  it('shows a report whose first line the factory accepts', async () => {
    const steps = await read('skills/factory/scripts/lib/steps.mjs');
    const verdicts = [...steps.matchAll(/VERDICT_\w+ = '(\w+)'/g)].map(([, verdict]) => `VERDICT: ${verdict}`);

    assert.deepStrictEqual(verdicts, ['VERDICT: PASS', 'VERDICT: CHANGES']);
    assert.ok(verdicts.includes(example[0]));
    assert.ok(verdicts.every((verdict) => protocol.includes(`\`${verdict}\``)));
  });

  it('shows counts that match its findings', () => {
    const findings = example.filter((line) => line.startsWith('- '));
    const countOf = (severity) => findings.filter((line) => line.includes(` — ${severity} — `)).length;
    const counts = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((severity) => `${severity} ${countOf(severity)}`);

    assert.ok(findings.length > 0);
    findings.forEach((line) => assert.match(line, FINDING));
    assert.equal(example[3], `COUNTS: ${counts.join(' | ')}`);
  });

  it('shows one wrong finding, then findings in the right form', () => {
    const [wrong, ...right] = exampleFindings;

    assert.doesNotMatch(wrong, FINDING);
    assert.ok(right.length > 1);
    right.forEach((line) => assert.match(line, FINDING));
  });
});

describe('base of a branch review', () => {
  for (const path of ['skills/review-code/SKILL.md', 'skills/db-review/SKILL.md', 'agents/lite-reviewer.md']) {
    it(`${path} does not compare a pushed branch with its own remote copy`, async () => {
      const text = await read(path);

      assert.match(text, /\[ "\$\{BASE_REF#\*\/\}" = "\$\(git branch --show-current\)" \]; then BASE_REF=origin\/HEAD/);
      assert.doesNotMatch(text, /BASE_REF\}?\.\.HEAD/);
    });
  }
});

describe('skills that start review agents', () => {
  it('every agent that a skill starts is in its manifest entry', async () => {
    const { components } = JSON.parse(await read('../manifest.json'));
    for (const skill of SKILLS) {
      const text = await read(`skills/${skill}/SKILL.md`);
      const agents = [...text.matchAll(/@agents\/([\w-]+)/g)].map(([, agent]) => `agent:${agent}`);

      assert.ok(agents.length > 0);
      agents.forEach((agent) => assert.ok(components[`skill:${skill}`].requires.includes(agent), `${skill}: ${agent}`));
    }
  });

  for (const skill of SKILLS) {
    it(`${skill} briefs its agents as in review-report.md`, async () => {
      const text = await read(`skills/${skill}/SKILL.md`);
      const withoutLite = text.replace(/## Lite mode[\s\S]*?(?=\n## )/, '');

      assert.match(text, /\.\.\/shared\/review-report\.md/);
      assert.doesNotMatch(withoutLite.replaceAll(/\bSOURCE\b|\bFILE_COUNT\b|\bADDITIONS_COUNT\b/g, ''), OLD_INPUTS);
    });
  }

  it('the factory starts a converted agent for every reviewer', async () => {
    const text = await read('skills/factory/SKILL.md');
    const { REVIEWER_NAMES } = await import('../factory/scripts/lib/scope.mjs');
    const reviewers = [...text.matchAll(/^\| `review` by `([\w-]+)`\s*\| `([\w-]+)`/gm)];

    assert.deepStrictEqual(reviewers.map(([, name]) => name).sort(), [...REVIEWER_NAMES].sort());
    reviewers.forEach(([, name, agent]) => assert.equal(AREA_BY_AGENT[agent], name));
    assert.match(text, /shared\/review-protocol\.md/);
    assert.doesNotMatch(text, OLD_INPUTS);
  });
});
