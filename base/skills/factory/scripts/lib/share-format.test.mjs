import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatEntry,
  isSharedFile,
  parseEntry,
  renderOverview,
  suggestedSettings,
  toLocalText,
  toPortableText,
} from './share-format.mjs';

const ID = '001-export';
const ROOT = 'C:\\work\\my app';
const HERE = Object.freeze({ root: ROOT, checkout: 'c1' });
const PROJECT = Object.freeze({ parallel: { max: 3, ignore: [] } });
const JOB = Object.freeze({
  id: ID, title: 'Export', kind: 'feature', branch: `factory/${ID}`, stage: 'build', status: 'running', round: 1,
  reviews: { security: 'PASS' }, passedRound: {}, skipReasons: {}, team: {}, owner: 's1', ownerName: 'Ann',
  checkout: 'c1', updated: '', reason: '', next: 'build', after: [], touches: ['src/a.mjs'], completed: ['spec'],
  attempts: { steps: {}, rounds: 1, merges: 0, reworks: 0 }, base: 'a'.repeat(40), pr: null, evalPlan: null,
  fix: { kind: 'approval', detail: `${ROOT}\\docs\\factory\\jobs\\${ID}\\earlier\\decision-1.md` }, waitsFor: [],
});

describe('paths in shared text', () => {
  it('replaces the project folder, however it is written, and gives it back on another machine', () => {
    const text = `See ${ROOT}\\docs\\a.md and C:/work/my app/src/b.mjs, not ${ROOT}-old`;

    const portable = toPortableText(text, ROOT);

    assert.equal(portable, `See {{project}}/docs/a.md and {{project}}/src/b.mjs, not ${ROOT}-old`);
    assert.equal(toLocalText('{{project}}/docs/a.md', '/home/$&/app'), '/home/$&/app/docs/a.md');
  });
});

describe('isSharedFile', () => {
  const CASES = [
    ['spec.md', true], ['design.md', true], ['round-1/review-code.md', true], ['attempt-1/round-2/review-code.md', true],
    ['logs/baseline.log', true], ['logs/setup.log', false], ['../board.md', false], ['a/../b.md', false],
    ['.hidden.md', false], ['run.mjs', false], ['/etc/x.md', false], ['a\\b.md', false],
  ];
  for (const [path, expected] of CASES) {
    it(`${expected ? 'accepts' : 'refuses'} ${path}`, () => assert.equal(isSharedFile(path), expected));
  }
});

describe('parseEntry', () => {
  const read = (changes, id = ID) =>
    parseEntry(JSON.stringify({ format: 1, job: { ...JSON.parse(formatEntry(JOB, HERE)).job, ...changes } }), {
      id,
      root: '/home/ann/app',
    });

  it('reads what formatEntry wrote, with the paths of this machine', () => {
    const job = parseEntry(formatEntry(JOB, HERE), { id: ID, root: '/home/ann/app' });

    assert.equal(job.fix.detail, `/home/ann/app/docs/factory/jobs/${ID}/earlier/decision-1.md`);
    assert.equal(job.title, 'Export');
    assert.equal('waitsFor' in job, false);
  });

  const HARMFUL = [
    ['an id that leaves the folder', { id: '../../x' }, '../../x'],
    ['an id that is not the one of its file', { id: '002-other' }],
    ['a branch that is not of the job', { branch: 'main' }],
    ['a branch that is an option of git', { branch: '--upload-pack=x' }],
    ['a commit that is an option of git', { base: '--output=x' }],
    ['a reviewer that is a path', { reviews: { '../../x': 'PASS' } }],
    ['a file outside the job folders', { fix: { kind: 'spec', earlier: '/etc/passwd' } }],
    ['a plan that leaves the job folders', { evalPlan: `{{project}}/docs/factory/jobs/${ID}/../../../../x.md` }],
    ['a pull request without https', { pr: { number: 1, url: 'javascript:alert(1)' } }],
    ['an unknown stage', { stage: 'toString' }],
    ['a missing list', { completed: null }],
  ];
  for (const [name, changes, id] of HARMFUL) {
    it(`refuses ${name}`, () => assert.equal(read(changes, id), null));
  }

  it('refuses text that is not an entry', () => {
    for (const text of ['', 'null', '[]', '{"format":2}']) {
      assert.equal(parseEntry(text, { id: ID, root: '/x' }), null);
    }
  });
});

describe('suggestedSettings', () => {
  it('leaves out what each person decides', () => {
    const settings = suggestedSettings({
      main: 'main', test: 'npm test', setup: null, risk: { paths: ['a'] }, autoMerge: 'low-risk',
      pullRequests: { allowed: true }, share: { allowed: true }, isolation: 'none',
    });

    assert.deepStrictEqual(settings, { main: 'main', test: 'npm test', risk: { paths: ['a'] } });
  });
});

describe('renderOverview', () => {
  it('groups the jobs and does not let a title change the table', () => {
    const done = { ...JOB, id: '002-done', title: 'a | [x](y)', stage: 'merged', status: 'done' };

    const text = renderOverview({ jobs: [JOB, done] }, PROJECT);

    assert.match(text, /## Running \(1\)[\s\S]*\| Export \| Ann \| build step \|[\s\S]*## Done \(1\)/);
    assert.ok(text.includes('a \\| \\[x\\](y)'));
  });
});
