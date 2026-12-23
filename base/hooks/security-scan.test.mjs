import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('./security-scan.mjs', import.meta.url));
const FAKE_VALUE = 'abc12345fake';
const SECRET = `const api_key = '${FAKE_VALUE}';`;

describe('security-scan', () => {
  let project;

  before(async () => {
    // "test" in a parent folder must not turn the project into test files
    project = await mkdtemp(join(tmpdir(), 'forgekit-scan-test-'));
    await writeFile(join(project, 'existing.js'), `${SECRET}\nlet a = 1;\n`);
  });

  after(() => rm(project, { recursive: true, force: true }));

  function runRaw(input, projectDir = project) {
    const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir };
    return spawnSync(process.execPath, [HOOK], { input, env, encoding: 'utf8' });
  }

  function scan(toolName, file, toolInput, projectDir) {
    const payload = { tool_name: toolName, tool_input: { file_path: join(projectDir ?? project, file), ...toolInput } };
    const { status, stdout } = runRaw(JSON.stringify(payload), projectDir);
    assert.equal(status, 0);
    return stdout ? JSON.parse(stdout).hookSpecificOutput : null;
  }

  const write = (file, content) => scan('Write', file, { content });
  const edit = (file, newString) => scan('Edit', file, { old_string: 'let a = 1;', new_string: newString });

  it('denies a new file with a secret, without repeating the secret', () => {
    const output = write('new.js', `let a;\n${SECRET}`);

    assert.equal(output.hookEventName, 'PreToolUse');
    assert.equal(output.permissionDecision, 'deny');
    assert.match(output.permissionDecisionReason, /line 2 /);
    assert.ok(!output.permissionDecisionReason.includes(FAKE_VALUE));
  });

  it('denies an edit that adds a secret', () => {
    assert.equal(edit('existing.js', `const password = 'other12345';`).permissionDecision, 'deny');
  });

  it('denies a rewrite that adds a secret next to an existing one', () => {
    const output = write('existing.js', `${SECRET}\nconst password = 'other12345';`);

    assert.match(output.permissionDecisionReason, /line 2 /);
  });

  it('denies a secret after a label on the same line', () => {
    assert.equal(write('new.js', `f({ password: 'Password' }, { api_key: '${FAKE_VALUE}' })`).permissionDecision, 'deny');
  });

  it('denies a secret when the project is inside a folder named test', () => {
    const nested = join(project, 'test', 'app');

    assert.equal(scan('Write', 'new.js', { content: SECRET }, nested).permissionDecision, 'deny');
  });

  const warnings = [
    ['a secret already in the rewritten file', () => write('existing.js', SECRET)],
    ['a secret already in the edited file', () => edit('existing.js', `${SECRET}\nlet b;`)],
    ['a deletion in a file that holds a secret', () => edit('existing.js', '')],
    ['a secret in a test file', () => write('src/login.test.js', SECRET)],
    ['a secret in a test folder', () => write('tests/login.js', SECRET)],
    ['a label', () => write('new.js', `const labels = { password: 'Password' };`)],
    ['a placeholder', () => write('new.js', `const api_key = 'your-api-key';`)],
    ['another unsafe pattern', () => write('new.js', 'eval(input);')],
  ];

  for (const [name, run] of warnings) {
    it(`only warns about ${name}`, () => {
      const output = run();

      assert.equal(output.permissionDecision, undefined);
      assert.match(output.additionalContext, /^WARN \[/);
    });
  }

  const silent = [
    ['clean code', () => write('new.js', 'const api_key = process.env.API_KEY;')],
    ['a file that is not source code', () => write('notes.md', SECRET)],
    ['a comment', () => write('new.js', `// ${SECRET}`)],
  ];

  for (const [name, run] of silent) {
    it(`stays silent for ${name}`, () => assert.equal(run(), null));
  }

  it('passes when the input is not JSON', () => {
    const { status, stdout } = runRaw('not json');

    assert.equal(status, 0);
    assert.equal(stdout, '');
  });
});
