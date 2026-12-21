import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyWrites } from './apply.mjs';
import { run } from './cli.mjs';
import { hashOf } from './fs-safe.mjs';
import { loadManifest } from './manifest.mjs';
import { planInstall } from './plan.mjs';
import { resolveDependencies } from './resolve.mjs';

let project;
let output;

const forgekit = (...args) =>
  run([...args, '--dir', project], { isInteractive: false, log: (line) => output.push(line) });
const read = (path) => readFile(join(project, path), 'utf8');
const readJson = async (path) => JSON.parse(await read(path));
const put = async (path, content) => {
  await mkdir(dirname(join(project, path)), { recursive: true });
  await writeFile(join(project, path), content);
};
const listAll = async () =>
  (await readdir(project, { recursive: true })).map((path) => path.replaceAll('\\', '/')).sort();

beforeEach(async () => {
  project = await realpath(await mkdtemp(join(tmpdir(), 'forgekit-')));
  output = [];
});
afterEach(() => rm(project, { recursive: true, force: true }));

describe('install', () => {
  it('copies a selected skill with only what it requires', async () => {
    await forgekit('--select', 'scaffold-feature', '--yes');

    const lock = await readJson('.claude/forgekit-lock.json');
    assert.deepStrictEqual(lock.components, [
      'agent:scaffolder-agent',
      'shared:stack-detection',
      'skill:scaffold-feature',
    ]);
  });

  it('puts rules directly under .claude/rules', async () => {
    await forgekit('--select', 'rule:go', '--yes');

    assert.match(await read('.claude/rules/go.md'), /Go/);
  });

  it('registers every hook except the agent-level guard', async () => {
    await forgekit('--all', '--yes');

    const { hooks } = await readJson('.claude/settings.json');
    const commands = Object.values(hooks)
      .flat()
      .flatMap((group) => group.hooks.map((hook) => hook.command));
    assert.equal(commands.length, 5);
    assert.ok(!commands.some((command) => command.includes('validate-memory-write')));
  });

  it('leaves test files out', async () => {
    await forgekit('--all', '--yes');

    assert.deepStrictEqual((await listAll()).filter((path) => path.endsWith('.test.mjs')), []);
  });

  it('changes nothing when run a second time', async () => {
    await forgekit('--all', '--yes');
    output = [];

    await forgekit('--all', '--yes');

    assert.ok(output.includes('\nNothing to change.'));
  });

  it('updates a file it installed that has not been edited since', async () => {
    await forgekit('--select', 'rule:go', '--yes');
    const lock = await readJson('.claude/forgekit-lock.json');
    // Stands for an earlier version of the kit: the file and its recorded hash agree
    lock.files['rules/go.md'] = hashOf(Buffer.from('older version'));
    await put('.claude/forgekit-lock.json', JSON.stringify(lock));
    await put('.claude/rules/go.md', 'older version');

    await forgekit('--select', 'rule:go', '--yes');

    assert.match(await read('.claude/rules/go.md'), /Go/);
  });

  it('writes nothing on a dry run', async () => {
    await forgekit('--all', '--dry-run');

    assert.deepStrictEqual(await listAll(), []);
  });

  it('keeps the existing settings and hooks', async () => {
    const own = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
    await put('.claude/settings.json', JSON.stringify({ model: 'x', hooks: { PreToolUse: [own] } }));

    await forgekit('--select', 'hook:security-scan', '--yes');

    const settings = await readJson('.claude/settings.json');
    assert.equal(settings.model, 'x');
    assert.deepStrictEqual(settings.hooks.PreToolUse[0], own);
    assert.equal(settings.hooks.PreToolUse.length, 2);
  });

  it('writes nothing when settings.json is invalid', async () => {
    await put('.claude/settings.json', '{ broken');

    await assert.rejects(forgekit('--all', '--yes'), /not valid JSON/);
    assert.deepStrictEqual(await listAll(), ['.claude', '.claude/settings.json']);
  });

  it('does not overwrite a different file, and skips what needs it', async () => {
    await put('.claude/agents/architect.md', 'mine');

    const code = await forgekit('--select', 'task-planner', '--yes');

    assert.equal(code, 1);
    assert.equal(await read('.claude/agents/architect.md'), 'mine');
    await assert.rejects(read('.claude/skills/task-planner/SKILL.md'), { code: 'ENOENT' });
  });

  it('backs up a different file before overwriting it with --force', async () => {
    await put('.claude/agents/architect.md', 'mine');

    await forgekit('--select', 'agent:architect', '--yes', '--force');

    const [stamp] = await readdir(join(project, '.claude/forgekit-backup'));
    assert.equal(await read(`.claude/forgekit-backup/${stamp}/agents/architect.md`), 'mine');
    assert.notEqual(await read('.claude/agents/architect.md'), 'mine');
  });

  it('refuses to write through a linked folder', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'forgekit-outside-'));
    await symlink(outside, join(project, '.claude'), 'junction');

    await assert.rejects(forgekit('--all', '--yes'), /through a link/);
    assert.deepStrictEqual(await readdir(outside), []);
    await rm(outside, { recursive: true, force: true });
  });

  it('needs --yes without a terminal', async () => {
    await assert.rejects(forgekit('--all'), /--yes/);
  });
});

describe('uninstall', () => {
  it('leaves an empty project empty again', async () => {
    await forgekit('--all', '--yes');

    await forgekit('uninstall', '--yes');

    assert.deepStrictEqual(await listAll(), []);
  });

  it('keeps edited files and settings it did not add', async () => {
    await put('.claude/settings.json', JSON.stringify({ model: 'x' }));
    await forgekit('--all', '--yes');
    await put('.claude/rules/go.md', 'edited');

    await forgekit('uninstall', '--yes');

    assert.equal(await read('.claude/rules/go.md'), 'edited');
    assert.deepStrictEqual(await readJson('.claude/settings.json'), { model: 'x' });
  });

  it('treats a CRLF checkout as unchanged', async () => {
    await forgekit('--select', 'rule:go', '--yes');
    const content = await read('.claude/rules/go.md');
    await put('.claude/rules/go.md', content.replaceAll(/\r?\n/g, '\r\n'));

    await forgekit('uninstall', '--yes');

    assert.deepStrictEqual(await listAll(), []);
  });

  it('rejects a lock file that points outside .claude', async () => {
    await put('outside.txt', 'keep');
    const files = { 'rules/../../outside.txt': 'a'.repeat(64) };
    const lock = { schemaVersion: 1, components: [], files, hooks: [] };
    await put('.claude/forgekit-lock.json', JSON.stringify(lock));

    await assert.rejects(forgekit('uninstall', '--yes'), /unexpected content/);
    assert.equal(await read('outside.txt'), 'keep');
  });
});

describe('install with pruneHooks', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const own = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  const settingsText = () => read('.claude/settings.json');

  /** What a Custom install does once the user has made their picks. */
  async function pick(...ids) {
    const manifest = await loadManifest(join(root, 'manifest.json'));
    const plan = await planInstall({
      baseDir: join(root, 'base'),
      projectRoot: project,
      manifest,
      ids: [...resolveDependencies(manifest, ids).keys()],
      version: '1.0.0',
      stamp: 'stamp',
      pruneHooks: true,
    });
    await applyWrites(project, plan.writes);
    return plan;
  }

  it('removes the entry and script of an unticked hook, keeping your own settings', async () => {
    await put('.claude/settings.json', JSON.stringify({ model: 'x', hooks: { PreToolUse: [own] } }));
    await pick('hook:security-scan', 'hook:typecheck');

    await pick('hook:typecheck');

    const settings = await readJson('.claude/settings.json');
    assert.equal(settings.model, 'x');
    assert.deepStrictEqual(settings.hooks.PreToolUse, [own]);
    assert.equal(settings.hooks.PostToolUse.length, 1);
    await assert.rejects(read('.claude/hooks/security-scan.mjs'), { code: 'ENOENT' });
    const lock = await readJson('.claude/forgekit-lock.json');
    assert.deepStrictEqual(lock.components, ['hook:typecheck']);
    assert.deepStrictEqual(Object.keys(lock.files), ['hooks/typecheck.mjs']);
    assert.equal(lock.hooks.length, 1);
  });

  it('deletes a settings.json it created once no hook is left', async () => {
    await pick('hook:security-scan');

    await pick();

    await assert.rejects(settingsText(), { code: 'ENOENT' });
  });

  it('keeps a hook that an installed component needs', async () => {
    await pick('command:token-usage');

    const plan = await pick();

    assert.deepStrictEqual([...plan.keptHooks], [['hook:token-usage-tracker', 'command:token-usage']]);
    assert.match(await settingsText(), /token-usage-tracker/);
  });

  it('keeps an edited hook script but takes out its entry', async () => {
    await pick('hook:security-scan');
    await put('.claude/hooks/security-scan.mjs', 'edited');

    const plan = await pick();

    assert.deepStrictEqual(plan.keptFiles, ['.claude/hooks/security-scan.mjs']);
    assert.equal(await read('.claude/hooks/security-scan.mjs'), 'edited');
    await assert.rejects(settingsText(), { code: 'ENOENT' });
  });

  it('leaves unticked components other than hooks in place', async () => {
    await pick('rule:go');

    await pick();

    assert.match(await read('.claude/rules/go.md'), /Go/);
  });

  it('writes nothing when the picks are unchanged', async () => {
    await pick('skill:tdd', 'hook:security-scan');

    const plan = await pick('skill:tdd', 'hook:security-scan');

    assert.deepStrictEqual(plan.writes, []);
  });
});

describe('add-only installs', () => {
  it('does not remove a hook left out of --select', async () => {
    await forgekit('--select', 'hook:security-scan', '--yes');

    await forgekit('--select', 'hook:typecheck', '--yes');

    assert.match(await read('.claude/settings.json'), /security-scan/);
  });
});

describe('applyWrites', () => {
  it('restores earlier changes when a later write fails', async () => {
    await put('a.txt', 'before');
    await put('blocker', 'a file where a folder is needed');
    const writes = [
      { path: 'a.txt', content: 'after' },
      { path: 'new/b.txt', content: 'b' },
      { path: 'blocker/c.txt', content: 'c' },
    ];

    await assert.rejects(applyWrites(project, writes), Error);
    assert.equal(await read('a.txt'), 'before');
    assert.deepStrictEqual(await listAll(), ['a.txt', 'blocker']);
  });
});
