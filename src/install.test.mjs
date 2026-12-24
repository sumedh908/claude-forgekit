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

const SCAN_COMMAND = 'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/security-scan.mjs"';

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
    assert.equal(commands.length, 6);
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

  it('git-ignores the local files in a .gitignore under .claude', async () => {
    await forgekit('--select', 'rule:go', '--yes');

    assert.match(await read('.claude/.gitignore'), /^\/forgekit-backup\/\n\/logs\/\n\/settings\.local\.json$/m);
  });

  it('adds to your .gitignore after backing it up, even with --force', async () => {
    await put('.claude/.gitignore', 'mine\n');

    await forgekit('--select', 'rule:go', '--yes', '--force');

    const [stamp] = await readdir(join(project, '.claude/forgekit-backup'));
    assert.equal(await read(`.claude/forgekit-backup/${stamp}/.gitignore`), 'mine\n');
    assert.match(await read('.claude/.gitignore'), /^mine\n\/forgekit-backup\/\n/);
  });

  it('needs --yes without a terminal', async () => {
    await assert.rejects(forgekit('--all'), /--yes/);
  });
});

describe('rules of an install of everything', () => {
  const GENERAL = ['clean-code', 'documentation', 'performance', 'security', 'testing'];
  const withUi = (ui, ...args) =>
    run([...args, '--dir', project], {
      isInteractive: true,
      log: (line) => output.push(line),
      loadUi: async () => ({ askConfirm: async () => true, ...ui }),
    });
  const installedRules = async () =>
    (await readdir(join(project, '.claude/rules'))).map((name) => name.replace('.md', '')).sort();
  const unexpected = () => assert.fail('should not ask');
  const hasLine = (text) => output.some((line) => line.includes(text));

  it('are the general ones and those of the detected stack, with the reason', async () => {
    await put('services/billing/go.mod', 'module x');

    await forgekit('--all', '--yes');

    assert.deepStrictEqual(await installedRules(), [...GENERAL, 'data-integrity', 'go'].sort());
    assert.ok(hasLine('rule:go (found services/billing/go.mod)'));
  });

  it('are not asked about when a stack is detected', async () => {
    await put('go.mod', 'module x');

    await withUi({ askMode: async () => 'all', askRules: unexpected });

    assert.deepStrictEqual(await installedRules(), [...GENERAL, 'go'].sort());
  });

  for (const [label, args] of [
    ['the Everything option', []],
    ['--all', ['--all']],
  ]) {
    it(`are asked about in a new repo with ${label}`, async () => {
      let ticked;
      const askRules = async (_, preselected) => {
        ticked = preselected;
        return ['rule:security', 'rule:python'];
      };

      await withUi({ askMode: async () => 'all', askRules }, ...args);

      assert.deepStrictEqual(ticked, GENERAL.map((name) => `rule:${name}`));
      assert.deepStrictEqual(await installedRules(), ['python', 'security']);
      assert.match(await read('.claude/skills/tdd/SKILL.md'), /./);
    });
  }

  it('are the general ones in a new repo without a terminal', async () => {
    await forgekit('--all', '--yes');

    assert.deepStrictEqual(await installedRules(), GENERAL);
    assert.ok(hasLine('No tech stack was found'));
  });

  it('are not asked about with --yes', async () => {
    await withUi({ askRules: unexpected }, '--all', '--yes');

    assert.deepStrictEqual(await installedRules(), GENERAL);
  });

  it('include an installed rule that does not match, and say so', async () => {
    await put('main.py', '');
    await forgekit('--select', 'rule:rust', '--yes');

    await forgekit('--all', '--yes');

    assert.deepStrictEqual(await installedRules(), [...GENERAL, 'python', 'rust'].sort());
    assert.ok(hasLine('keep   rule:rust (installed earlier'));
  });

  it('leave out an unmatched rule that the user deleted', async () => {
    await put('main.py', '');
    await forgekit('--select', 'rule:rust', '--yes');
    await rm(join(project, '.claude/rules/rust.md'));

    await forgekit('--all', '--yes');

    assert.deepStrictEqual(await installedRules(), [...GENERAL, 'python'].sort());
  });

  it('are ticked at the start of a custom install', async () => {
    await put('main.py', '');
    let ticked;
    const askComponents = async (_, preselected) => {
      ticked = preselected;
      return ['rule:python'];
    };

    await withUi({ askMode: async () => 'custom', askComponents });

    assert.ok(ticked.includes('rule:python'));
    assert.deepStrictEqual(await installedRules(), ['python']);
  });
});

describe('uninstall', () => {
  it('leaves an empty project empty again', async () => {
    await forgekit('--all', '--yes');

    await forgekit('uninstall', '--yes');

    assert.deepStrictEqual(await listAll(), []);
  });

  it('keeps edited files and settings it did not add', async () => {
    await put('go.mod', 'module x');
    await put('.claude/settings.json', JSON.stringify({ model: 'x' }));
    await forgekit('--all', '--yes');
    await put('.claude/rules/go.md', 'edited');

    await forgekit('uninstall', '--yes');

    assert.equal(await read('.claude/rules/go.md'), 'edited');
    assert.deepStrictEqual(await readJson('.claude/settings.json'), { model: 'x' });
  });

  it('keeps the .gitignore while a backup it hides is left', async () => {
    await put('.claude/agents/architect.md', 'mine');
    await forgekit('--select', 'agent:architect', '--yes', '--force');

    await forgekit('uninstall', '--yes');

    assert.match(await read('.claude/.gitignore'), /forgekit-backup/);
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

  for (const flags of [['--select', 'rule:go'], ['--all'], ['--force']]) {
    it(`refuses ${flags[0]} instead of removing everything`, async () => {
      await put('go.mod', 'module x');
      await forgekit('--all', '--yes');

      await assert.rejects(forgekit('uninstall', ...flags, '--yes'), /only to install/);
      assert.match(await read('.claude/rules/go.md'), /Go/);
    });
  }

  it('rejects a lock file without a files object', async () => {
    await put('.claude/forgekit-lock.json', JSON.stringify({ schemaVersion: 1, components: [], hooks: [] }));

    await assert.rejects(forgekit('uninstall', '--yes'), /unexpected content/);
  });

  for (const settingsFile of ['settings.json', 'settings.local.json']) {
    it(`keeps a hook script that your own entry in ${settingsFile} runs`, async () => {
      const entry = { matcher: 'Write', hooks: [{ type: 'command', command: SCAN_COMMAND }] };
      await put(`.claude/${settingsFile}`, JSON.stringify({ hooks: { PreToolUse: [entry] } }));
      await forgekit('--select', 'hook:security-scan', '--yes');
      // Without a lock entry for it, the installer must treat the registration as yours
      const lock = await readJson('.claude/forgekit-lock.json');
      await put('.claude/forgekit-lock.json', JSON.stringify({ ...lock, hooks: [] }));
      output = [];

      await forgekit('uninstall', '--yes');

      assert.match(await read('.claude/hooks/security-scan.mjs'), /./);
      assert.ok(output.some((line) => line.includes(`still run by .claude/${settingsFile}`)));
    });
  }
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

  it('keeps an unticked hook script that settings.local.json runs', async () => {
    const entry = { matcher: 'Write', hooks: [{ type: 'command', command: SCAN_COMMAND }] };
    await pick('hook:security-scan');
    await put('.claude/settings.local.json', JSON.stringify({ hooks: { PreToolUse: [entry] } }));

    const plan = await pick();

    assert.deepStrictEqual([...plan.usedFiles], [['.claude/hooks/security-scan.mjs', '.claude/settings.local.json']]);
    assert.match(await read('.claude/hooks/security-scan.mjs'), /./);
  });

  it('does not register a hook again that settings.local.json already runs', async () => {
    const entry = { matcher: 'Write', hooks: [{ type: 'command', command: SCAN_COMMAND }] };
    await put('.claude/settings.local.json', JSON.stringify({ hooks: { PreToolUse: [entry] } }));

    await pick('hook:security-scan');

    await assert.rejects(settingsText(), { code: 'ENOENT' });
  });

  it('still tracks an edited hook script that it kept', async () => {
    await pick('hook:security-scan');
    await put('.claude/hooks/security-scan.mjs', 'edited');

    await pick();

    const lock = await readJson('.claude/forgekit-lock.json');
    assert.deepStrictEqual(Object.keys(lock.files), ['hooks/security-scan.mjs']);
  });

  it('leaves alone a settings.json you made after it deleted its own', async () => {
    await pick('hook:security-scan');
    await pick();
    await put('.claude/settings.json', '{}');
    await pick('hook:security-scan');

    await forgekit('uninstall', '--yes');

    assert.deepStrictEqual(await readJson('.claude/settings.json'), {});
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

describe('upgrading a registered hook', () => {
  /** Stands for an install made by a kit whose security-scan had another matcher and timeout. */
  async function installOlder({ isRecorded = true } = {}) {
    await forgekit('--select', 'hook:security-scan', '--yes');
    const settings = await readJson('.claude/settings.json');
    const lock = await readJson('.claude/forgekit-lock.json');
    const [group] = settings.hooks.PreToolUse;
    group.matcher = 'Write';
    group.hooks[0].timeout = 5;
    const { event, command } = lock.hooks[0];
    lock.hooks = [isRecorded ? { event, command, matcher: 'Write', timeout: 5 } : { event, command }];
    await put('.claude/settings.json', JSON.stringify(settings));
    await put('.claude/forgekit-lock.json', JSON.stringify(lock));
    output = [];
    return settings;
  }
  const reinstall = () => forgekit('--select', 'hook:security-scan', '--yes');
  const firstGroup = async () => (await readJson('.claude/settings.json')).hooks.PreToolUse[0];

  it('updates the matcher and timeout it wrote', async () => {
    await installOlder();

    await reinstall();

    const group = await firstGroup();
    assert.equal(group.matcher, 'Write|Edit');
    assert.equal(group.hooks[0].timeout, 10);
    assert.ok(output.some((line) => line.includes('update PreToolUse')));
  });

  it('leaves a matcher and timeout you edited', async () => {
    const settings = await installOlder();
    settings.hooks.PreToolUse[0].matcher = 'Edit';
    settings.hooks.PreToolUse[0].hooks[0].timeout = 99;
    await put('.claude/settings.json', JSON.stringify(settings));

    await reinstall();

    const group = await firstGroup();
    assert.equal(group.matcher, 'Edit');
    assert.equal(group.hooks[0].timeout, 99);
  });

  it('keeps the matcher of a group you added a hook to', async () => {
    const settings = await installOlder();
    settings.hooks.PreToolUse[0].hooks.push({ type: 'command', command: 'echo mine' });
    await put('.claude/settings.json', JSON.stringify(settings));

    await reinstall();

    const group = await firstGroup();
    assert.equal(group.matcher, 'Write');
    assert.equal(group.hooks[0].timeout, 10);
  });

  it('leaves an entry alone when the lock does not say what it wrote', async () => {
    await installOlder({ isRecorded: false });

    await reinstall();

    assert.equal((await firstGroup()).matcher, 'Write');
  });

  it('records the matcher and timeout an older lock is missing', async () => {
    await forgekit('--select', 'hook:security-scan', '--yes');
    const lock = await readJson('.claude/forgekit-lock.json');
    const { event, command } = lock.hooks[0];
    await put('.claude/forgekit-lock.json', JSON.stringify({ ...lock, hooks: [{ event, command }] }));

    await reinstall();

    const [entry] = (await readJson('.claude/forgekit-lock.json')).hooks;
    assert.deepStrictEqual(entry, { event, command, matcher: 'Write|Edit', timeout: 10 });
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

  it('restores a removed file when the folder also holds a file it created', async () => {
    await put('blocker', 'a file where a folder is needed');
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await put('dir/old.txt', 'before');
      const writes = [
        { path: 'dir/old.txt', content: null },
        { path: 'dir/new.txt', content: 'n' },
        { path: 'blocker/c.txt', content: 'c' },
      ];

      await assert.rejects(applyWrites(project, writes), Error);
      assert.equal(await read('dir/old.txt'), 'before');
      await rm(join(project, 'dir'), { recursive: true });
    }
  });
});
