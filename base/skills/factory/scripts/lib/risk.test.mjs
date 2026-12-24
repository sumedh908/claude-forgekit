import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assessRisk } from './risk.mjs';

const SETTINGS = Object.freeze({ paths: [], maxLines: 500 });
const change = (files, changes = {}) => ({ files, deleted: [], counts: {}, packages: [], ...changes });
const levelOf = (...args) => assessRisk(change(...args), SETTINGS).level;

describe('assessRisk', () => {
  const high = [
    ['a migration', 'db/migrations/001_users.sql'],
    ['a Prisma schema', 'prisma/schema.prisma'],
    ['authentication', 'src/auth/token.ts'],
    ['a camelCase name about access', 'src/userPermissions.ts'],
    ['a numbered protocol', 'src/oauth2.py'],
    ['an environment file', '.env.production'],
    ['a credentials module', 'src/credentials.go'],
    ['billing', 'app/billing/invoice.rb'],
    ['a pipeline', '.github/workflows/ci.yml'],
    ['Terraform', 'infra/main.tf'],
    ['a deployment file', 'vercel.json'],
    ['a skill', '.claude/skills/a/SKILL.md'],
    ['project instructions', 'CLAUDE.md'],
    ['a lock file', 'package-lock.json'],
    ['Python requirements', 'requirements-dev.txt'],
  ];
  for (const [name, file] of high) {
    it(`gives ${name} to the person`, () => assert.equal(levelOf([file]), 'high'));
  }

  const low = [
    ['plain source', 'src/price.ts'],
    ['a name that only starts like auth', 'src/author.ts'],
    ['a test about sign-in', 'src/login.test.ts'],
    ['a document about payments', 'docs/payments.md'],
    ['an example environment file', '.env.example'],
    ['a package.json whose dependencies did not change', 'package.json'],
    ['a model class', 'src/models/order.ts'],
  ];
  for (const [name, file] of low) {
    it(`lets ${name} merge automatically`, () => assert.equal(levelOf([file]), 'low'));
  }

  it('names the files, and how many more there are', () => {
    const files = ['a', 'b', 'c', 'd'].map((name) => `migrations/${name}.sql`);

    const { reasons } = assessRisk(change(files), SETTINGS);

    assert.deepStrictEqual(reasons, [
      'changes database migrations (migrations/a.sql, migrations/b.sql, migrations/c.sql and 1 more)',
    ]);
  });

  it('gives changed dependencies of a package.json to the person', () => {
    assert.equal(levelOf(['package.json'], { packages: ['package.json'] }), 'high');
  });

  it('gives deleted tests to the person, but not moved ones', () => {
    const moved = ['src/a.test.ts', 'tests/a.test.ts'];

    assert.equal(levelOf(['src/a.test.ts'], { deleted: ['src/a.test.ts'] }), 'high');
    assert.equal(levelOf(moved, { deleted: ['src/a.test.ts'] }), 'low');
  });

  it('counts source lines only, up to the limit', () => {
    const files = ['src/a.ts', 'src/a.test.ts', 'README.md'];
    const counts = { 'src/a.ts': 500, 'src/a.test.ts': 900, 'README.md': 900 };

    assert.equal(levelOf(files, { counts }), 'low');
    assert.equal(levelOf(files, { counts: { ...counts, 'src/a.ts': 501 } }), 'high');
  });

  it('protects the files and folders that the project names', () => {
    const settings = { ...SETTINGS, paths: ['src/core/'] };

    assert.equal(assessRisk(change(['src/core/a.ts']), settings).level, 'high');
    assert.equal(assessRisk(change(['src/core-ui/a.ts']), settings).level, 'low');
  });
});
