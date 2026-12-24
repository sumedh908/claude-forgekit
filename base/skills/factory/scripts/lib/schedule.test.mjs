import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { blockersOf, hasRoom, overlap, parsePaths, parseTouches } from './schedule.mjs';

const PROJECT = Object.freeze({ parallel: { max: 3, ignore: [] } });
const job = (id, changes = {}) => ({
  id, stage: 'build', status: 'running', completed: ['spec', 'gate'], after: [], touches: [], base: null, ...changes,
});

describe('parseTouches', () => {
  it('reads one or more paths per line and leaves out what follows them', () => {
    const spec = [
      '## Files likely to change', '', '- `src/a.ts`: calls `run()`', '- `src/b.ts`, `lib/`', '* docs/x.md: text',
      '- .\\src\\win.ts', '- `app/**`', '', '## Assumptions', '', '- `other.ts`',
    ].join('\n');

    assert.deepStrictEqual(
      parseTouches(spec),
      ['src/a.ts', 'src/b.ts', 'lib', 'docs/x.md', 'src/win.ts', 'app'],
    );
  });

  it('refuses a spec without a list', () => {
    assert.throws(() => parseTouches('# Spec\n\n## Files likely to change\n\nSome files.'), /one file or folder per line/);
  });
});

describe('parsePaths', () => {
  for (const path of ['../other/a.ts', '/etc/a', 'C:\\a.ts', 'src/*.ts']) {
    it(`refuses ${path}`, () => assert.throws(() => parsePaths(`\`${path}\``), /not a path inside|has a pattern/));
  }
});

describe('overlap', () => {
  const CASES = [
    ['the same file', ['src/a.ts'], ['src/a.ts'], ['src/a.ts']],
    ['a file in a folder', ['src'], ['src/a.ts'], ['src/a.ts']],
    ['a folder that holds the file', ['src/a.ts'], ['src'], ['src/a.ts']],
    ['another case', ['SRC/A.ts'], ['src/a.ts'], ['src/a.ts']],
    ['the whole project', ['.'], ['src/a.ts'], ['src/a.ts']],
    ['only a similar name', ['src/a'], ['src/ab.ts'], []],
  ];
  for (const [name, paths, others, expected] of CASES) {
    it(`compares ${name}`, () => assert.deepStrictEqual(overlap(paths, others), expected));
  }

  it('leaves out ignored files', () => {
    assert.deepStrictEqual(overlap(['CHANGELOG.md', 'a'], ['CHANGELOG.md', 'a'], ['CHANGELOG.md']), ['a']);
  });
});

describe('blockersOf', () => {
  const waiting = job('002', { stage: 'spec', completed: ['spec'], touches: ['src/a.ts'] });
  const blockersNextTo = (other) => blockersOf({ jobs: [other, waiting] }, waiting, PROJECT).map(({ id }) => id);

  const CASES = [
    ['a job that is being built', {}, ['001']],
    ['a job that waits for a person', { stage: 'needs-human' }, ['001']],
    ['a pull request that is not merged', { stage: 'pull-request' }, ['001']],
    ['a queued job that was built already', { stage: 'queued', base: 'abc' }, ['001']],
    ['a merged job', { stage: 'merged', base: 'abc' }, []],
    ['a job whose spec is not approved', { stage: 'spec', completed: ['spec'] }, []],
    ['a queued job that was not built', { stage: 'queued' }, []],
  ];
  for (const [name, changes, expected] of CASES) {
    it(`looks at ${name}`, () => {
      assert.deepStrictEqual(blockersNextTo(job('001', { touches: ['src/a.ts'], ...changes })), expected);
    });
  }

  it('never stops a job that is being built, so that two jobs cannot wait for each other', () => {
    const jobs = [job('001', { touches: ['a'], base: 'x' }), job('002', { touches: ['a'], base: 'y' })];

    assert.deepStrictEqual(jobs.flatMap((each) => blockersOf({ jobs }, each, PROJECT)), []);
  });
});

describe('hasRoom', () => {
  it('counts only running jobs, and not the job itself', () => {
    const jobs = [job('001'), job('002'), job('003'), job('004', { status: 'waiting' })];

    assert.equal(hasRoom({ jobs }, PROJECT), false);
    assert.equal(hasRoom({ jobs }, PROJECT, '003'), true);
  });
});
