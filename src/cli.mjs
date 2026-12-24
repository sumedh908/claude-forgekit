import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applyWrites } from './apply.mjs';
import { detectStack } from './detect.mjs';
import { readIfExists } from './fs-safe.mjs';
import { readLock } from './lock.mjs';
import { loadManifest, typeOf } from './manifest.mjs';
import { planInstall, planUninstall } from './plan.mjs';
import { missingRecommendations, parseSelection, resolveDependencies } from './resolve.mjs';
import { chooseRules, describeRules } from './rule-choice.mjs';
import { hookCommand, isRegistered, LOCAL_SETTINGS_PATH, parseSettings, SETTINGS_PATH } from './settings.mjs';

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));

export const USAGE = `Usage: claude-forgekit [install | uninstall | list] [options]

  --all               install everything, with the rules that fit the project
                      (recommended)
  --select <a,b>      install only these components and what they need
                      (--all, --select and --force apply to install only)
  --dir <path>        target project (default: current folder)
  --dry-run           show what would change
  --yes               do not ask for confirmation
  --force             overwrite differing files, after backing them up
  --help              show this text`;

const OPTIONS = {
  all: { type: 'boolean' },
  select: { type: 'string', multiple: true },
  dir: { type: 'string' },
  'dry-run': { type: 'boolean' },
  yes: { type: 'boolean' },
  force: { type: 'boolean' },
  help: { type: 'boolean' },
};

const INSTALL_ONLY_FLAGS = ['all', 'select', 'force'];

async function projectRootFrom(directory, log) {
  const root = await realpath(resolve(directory));
  if (root === (await realpath(homedir()))) {
    throw new Error('Run this inside a project, not in your home folder');
  }
  try {
    await stat(join(root, '.git'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    log(`Note: ${root} is not the top of a Git repository`);
  }
  return root;
}

/** Installed components, less any registered hook that no settings file runs any more. */
async function installedIds(manifest, projectRoot) {
  const lock = await readLock(projectRoot);
  if (!lock) return [];
  const files = await Promise.all(
    [SETTINGS_PATH, LOCAL_SETTINGS_PATH].map(async (path) =>
      parseSettings(await readIfExists(projectRoot, path), path),
    ),
  );
  return lock.components.filter((id) => {
    const component = manifest.components[id];
    if (!component?.register) return Boolean(component);
    const command = hookCommand(component.path);
    return files.some((settings) => isRegistered(settings, component.register.event, command));
  });
}

/** Every component, with only the rules that fit the project. */
async function chooseEverything(context) {
  const rules = await chooseRules(context);
  const ids = Object.keys(context.manifest.components);
  return { ids: ids.filter((id) => typeOf(id) !== 'rule' || rules.ids.includes(id)), rules };
}

/**
 * `pruneHooks` is set only when the user picked hooks one by one, so unticked ones go.
 * `rules` is set only when the rules were chosen for the user, so the choice is explained.
 */
async function chooseIds(context) {
  const { flags, isInteractive, loadUi, manifest, projectRoot } = context;
  if (flags.all && flags.select) throw new Error('Use either --all or --select');
  if (flags.all) return chooseEverything(context);
  if (flags.select) {
    const names = flags.select.flatMap((value) => value.split(',')).map((name) => name.trim());
    return { ids: parseSelection(manifest, names.filter(Boolean)) };
  }
  if (!isInteractive) throw new Error('Without a terminal, pass --all or --select');
  const ui = await loadUi();
  if ((await ui.askMode()) === 'all') return chooseEverything(context);
  const { rules } = await detectStack(projectRoot);
  const preselected = [...rules.keys(), ...(await installedIds(manifest, projectRoot))];
  return { ids: await ui.askComponents(manifest, preselected), pruneHooks: true };
}

function describeHooks(manifest, hooks, log) {
  if (!hooks.length) return;
  log('\nHooks to be registered. Claude Code runs these commands on your machine:');
  for (const { event, command } of hooks) {
    const [, name] = command.match(/([a-z0-9-]+)\.(?:mjs|sh)"$/);
    log(`  ${event}: ${command}\n    ${manifest.components[`hook:${name}`].description}`);
  }
}

function describeKeptFiles(edited, used, log) {
  for (const path of edited) log(`  keep   ${path} (edited since install)`);
  for (const [path, settingsPath] of used) log(`  keep   ${path} (still run by ${settingsPath})`);
}

function describeInstall({ manifest, projectRoot, log }, resolved, plan) {
  log(`\nTarget: ${join(projectRoot, '.claude')}`);
  for (const [id, requiredBy] of resolved) {
    if (requiredBy && !plan.skipped.has(id)) log(`  added ${id} (needed by ${requiredBy})`);
  }
  for (const write of plan.writes) log(`  ${write.content === null ? 'remove' : 'write '} ${write.path}`);
  for (const [id, requiredBy] of plan.keptHooks) log(`  keep   ${id} (needed by ${requiredBy})`);
  describeKeptFiles(plan.keptFiles, plan.usedFiles, log);
  for (const { event, command, matcher, timeout } of plan.updatedHooks) {
    log(`  update ${event}: ${command} (matcher ${matcher}, timeout ${timeout}s)`);
  }
  for (const [id, reason] of plan.skipped) log(`  SKIP   ${id}: ${reason}`);
  describeHooks(manifest, plan.hooks, log);
  const optional = missingRecommendations(manifest, plan.installed);
  if (optional.length) log(`\nOptional, not included: ${optional.join(', ')}`);
}

async function isConfirmed({ flags, isInteractive, loadUi }, message) {
  if (flags.yes) return true;
  if (!isInteractive) throw new Error('Without a terminal, pass --yes to confirm');
  const ui = await loadUi();
  return ui.askConfirm(message);
}

async function confirmAndApply(context, writes, message) {
  const { flags, log, projectRoot } = context;
  if (!writes.length) return log('\nNothing to change.');
  if (flags['dry-run']) return log('\nDry run, nothing was changed.');
  if (!(await isConfirmed(context, message))) return log('\nNothing was changed.');
  await applyWrites(projectRoot, writes);
  return log('\nDone.');
}

async function install(context) {
  const { manifest, flags, projectRoot, log } = context;
  const { ids, pruneHooks, rules } = await chooseIds(context);
  const resolved = resolveDependencies(manifest, ids);
  const { version } = JSON.parse(await readFile(join(PACKAGE_ROOT, 'package.json'), 'utf8'));
  const plan = await planInstall({
    baseDir: join(PACKAGE_ROOT, 'base'),
    projectRoot,
    manifest,
    ids: [...resolved.keys()],
    version,
    stamp: new Date().toISOString().replaceAll(':', '-'),
    force: flags.force,
    pruneHooks,
  });
  if (rules) describeRules(rules, log);
  describeInstall(context, resolved, plan);
  await confirmAndApply(context, plan.writes, 'Apply these changes?');
  return plan.skipped.size ? 1 : 0;
}

async function uninstall(context) {
  const { projectRoot, log } = context;
  const plan = await planUninstall({ projectRoot });
  if (!plan) {
    log('Nothing is installed here.');
    return 0;
  }
  for (const write of plan.writes) log(`  ${write.content === null ? 'remove' : 'update'} ${write.path}`);
  describeKeptFiles(plan.kept, plan.used, log);
  await confirmAndApply(context, plan.writes, 'Remove these files?');
  return 0;
}

function list({ manifest, log }) {
  for (const id of Object.keys(manifest.components)) {
    if (typeOf(id) !== 'shared') log(id);
  }
  return 0;
}

const COMMANDS = { install, uninstall, list };

/**
 * @param {string[]} argv arguments after the script name
 * @param {{isInteractive: boolean, log: (line: string) => void, loadUi?: () => Promise<object>}} io
 *   `loadUi` returns the prompts, and tests replace it
 * @returns {Promise<number>} exit code, 1 when some components were skipped
 * @throws {Error} on bad input or an unsafe or unreadable target
 */
export async function run(argv, { isInteractive, log, loadUi = () => import('./ui.mjs') }) {
  const { values: flags, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command = 'install', ...extra] = positionals;
  if (flags.help) {
    log(USAGE);
    return 0;
  }
  if (!Object.hasOwn(COMMANDS, command) || extra.length) throw new Error(USAGE);
  const misused = command !== 'install' && INSTALL_ONLY_FLAGS.find((name) => flags[name] !== undefined);
  if (misused) throw new Error(`--${misused} applies only to install`);
  const manifest = await loadManifest(join(PACKAGE_ROOT, 'manifest.json'));
  const context = { flags, isInteractive, loadUi, log, manifest };
  if (command !== 'list') context.projectRoot = await projectRootFrom(flags.dir ?? process.cwd(), log);
  return COMMANDS[command](context);
}
