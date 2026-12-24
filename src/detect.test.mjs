import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DETECTABLE_RULES, detectStack } from './detect.mjs';
import { loadManifest, typeOf } from './manifest.mjs';

let project;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'forgekit-detect-'));
});
afterEach(() => rm(project, { recursive: true, force: true }));

const put = async (path, content = '') => {
  await mkdir(dirname(join(project, path)), { recursive: true });
  await writeFile(join(project, path), content);
};
const putPackage = (path, dependencies = {}) => put(path, JSON.stringify({ dependencies }));

/** Detected rules without the general ones, which have no reason. */
async function specificRules() {
  const { rules } = await detectStack(project);
  return [...rules].filter(([, reason]) => reason).map(([id]) => id.replace('rule:', '')).sort();
}

describe('detectStack', () => {
  it('returns the general rules and no stack for an empty project', async () => {
    const { rules, hasStack, isPartial } = await detectStack(project);

    assert.deepStrictEqual([...rules.keys()], [
      'rule:clean-code',
      'rule:documentation',
      'rule:performance',
      'rule:security',
      'rule:testing',
    ]);
    assert.equal(hasStack, false);
    assert.equal(isPartial, false);
  });

  for (const [file, expected] of [
    ['a.ts', ['typescript']],
    ['a.tsx', ['typescript']],
    ['tsconfig.json', ['typescript']],
    ['a.mjs', ['javascript']],
    ['a.py', ['python']],
    ['pyproject.toml', ['python']],
    ['Pipfile', ['python']],
    ['a.go', ['go']],
    ['go.mod', ['go']],
    ['Cargo.toml', ['rust']],
    ['A.java', ['java']],
    ['build.gradle.kts', ['java']],
    ['composer.json', ['php']],
    ['A.cs', ['csharp']],
    ['app.slnx', ['csharp']],
    ['main.tf', ['infra-cicd', 'terraform']],
    ['App.vue', ['vue']],
    ['App.svelte', ['svelte']],
    ['prisma/schema.prisma', ['prisma']],
    ['angular.json', ['angular']],
  ]) {
    it(`detects ${expected.join(' and ')} from ${file}`, async () => {
      await put(file);

      assert.deepStrictEqual(await specificRules(), expected);
      assert.equal((await detectStack(project)).hasStack, true);
    });
  }

  it('finds the stack of each folder in a monorepo and says where', async () => {
    await putPackage('apps/web/package.json', { react: '19' });
    await put('apps/web/src/main.tsx');
    await put('apps/server/go.mod');

    const { rules } = await detectStack(project);

    assert.equal(rules.get('rule:react'), 'apps/web/package.json (react)');
    assert.equal(rules.get('rule:go'), 'apps/server/go.mod');
    assert.deepStrictEqual(await specificRules(), ['go', 'react', 'typescript']);
  });

  for (const [label, dependencies, expected] of [
    ['a plain package', {}, ['javascript', 'node']],
    ['a React app, without node', { react: '19' }, ['javascript', 'react']],
    ['a React app with its own server', { react: '19', express: '5' }, ['express', 'javascript', 'node', 'react']],
    ['Next.js, which builds on react', { next: '16' }, ['javascript', 'nextjs', 'react']],
  ]) {
    it(`detects ${label}`, async () => {
      await putPackage('package.json', dependencies);

      assert.deepStrictEqual(await specificRules(), expected);
    });
  }

  it('leaves javascript out of a TypeScript package without JavaScript files', async () => {
    await putPackage('package.json');
    await put('src/index.ts');

    assert.deepStrictEqual(await specificRules(), ['node', 'typescript']);
  });

  for (const content of ['{ broken', 'null', '[]', '{"dependencies":"react"}']) {
    it(`does not fail on a package.json that holds ${content}`, async () => {
      await put('package.json', content);

      assert.ok((await specificRules()).includes('javascript'));
    });
  }

  it('ignores dependencies, build output and dot folders', async () => {
    await put('node_modules/x/index.js');
    await put('vendor/x/a.php');
    await put('apps/web/dist/a.js');
    await put('.claude/hooks/a.mjs');

    assert.deepStrictEqual(await specificRules(), []);
  });

  it('does not follow links', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'forgekit-outside-'));
    try {
      await writeFile(join(outside, 'a.py'), '');
      await symlink(outside, join(project, 'linked'), 'junction');

      assert.deepStrictEqual(await specificRules(), []);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  for (const [file, expected] of [
    ['.github/workflows/ci.yml', 'infra-cicd'],
    ['.gitlab-ci.yml', 'infra-cicd'],
    ['k8s/app.yaml', 'infra-cicd'],
    ['app/controllers/users.rb', 'api-conventions'],
    ['app/jobs/mail.rb', 'data-integrity'],
  ]) {
    it(`suggests ${expected} for ${file}, but sees no stack in it`, async () => {
      await put(file);

      assert.deepStrictEqual(await specificRules(), [expected]);
      assert.equal((await detectStack(project)).hasStack, false);
    });
  }

  it('says when it could not scan every folder', async () => {
    await put('a/x.py');
    await put('b/x.go');

    const { rules, isPartial } = await detectStack(project, { maxFolders: 2 });

    assert.equal(isPartial, true);
    assert.ok(rules.has('rule:python'));
    assert.ok(!rules.has('rule:go'));
  });

  it('can return every rule in the manifest and no other', async () => {
    const manifest = await loadManifest(fileURLToPath(new URL('../manifest.json', import.meta.url)));
    const rules = Object.keys(manifest.components).filter((id) => typeOf(id) === 'rule');

    assert.deepStrictEqual([...DETECTABLE_RULES].sort(), rules.sort());
  });
});
