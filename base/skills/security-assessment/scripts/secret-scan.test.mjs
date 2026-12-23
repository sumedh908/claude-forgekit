import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkRange, findSecrets, scopedPath } from './lib.mjs';
import { scanSecrets } from './secret-scan.mjs';
import { detectStack } from './detect-stack.mjs';

// Assembled at runtime so that no secret-shaped text is committed
const KEY = ['AKIA', 'QZ7RN4WTLB2XK9PD'].join('');
const PASSWORD = ['hunter2', 'Zx91kqPm'].join('-');

const root = mkdtempSync(join(tmpdir(), 'secret-scan-'));
after(() => rmSync(root, { recursive: true, force: true }));
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
const save = (file, text) => writeFileSync(join(root, file), text);
const commit = () => {
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c');
};

git('init', '-q');
save('.gitignore', '.env\n');
save('old.js', `const password = "${PASSWORD}";\n`);
commit();
rmSync(join(root, 'old.js'));
save('app.js', `// one\nconst id = "${KEY}";\n`);
save('package.json', '{"dependencies":{"express":"4.0.0","openai":"1.0.0"}}\n');
commit();
save('.env', `DB_PASSWORD=${PASSWORD}x\n`);

describe('findSecrets', () => {
  it('shows only a fixed public prefix of the value', () => {
    const [found] = findSecrets(`key = ${KEY}`);
    assert.strictEqual(found.fingerprint, 'AKIA****(20 chars)');
  });

  it('ignores placeholders and environment lookups', () => {
    const text = 'password = "changeme123"\ntoken: "${API_TOKEN}"\nsecret = process.env.SECRET';
    assert.deepStrictEqual(findSecrets(text), []);
  });
});

describe('scanSecrets', () => {
  it('finds secrets in the tree, in history and in ignored env files without printing them', async () => {
    const result = await scanSecrets(root);
    assert.strictEqual(result.status, 'findings');
    const seen = result.findings.map((f) => `${f.source} ${f.file}:${f.line}`).sort();
    assert.deepStrictEqual(seen, ['history old.js:1', 'working-tree .env:1', 'working-tree app.js:2']);
    const printed = JSON.stringify(result);
    assert.ok(!printed.includes(KEY) && !printed.includes(PASSWORD));
  });

  it('is clean for a path with nothing in it', async () => {
    const result = await scanSecrets(root, { path: 'package.json' });
    assert.strictEqual(result.status, 'clean');
  });

  it('rejects a range that git would read as an option', () => {
    assert.throws(() => checkRange('--output=x..y'), /Not a diff range/);
  });

  it('refuses a path outside the repository', () => {
    assert.throws(() => scopedPath(root, '..'), /outside the repository/);
  });
});

describe('detectStack', () => {
  it('reports capabilities and that reports are not ignored', () => {
    const stack = detectStack(root);
    assert.deepStrictEqual(stack.capabilities, ['ai', 'web']);
    assert.strictEqual(stack.reportsIgnored, false);
  });
});
