import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applyWrites } from './apply.mjs';
import { detectRules } from './detect.mjs';
import { readIfExists } from './fs-safe.mjs';
import { readLock } from './lock.mjs';
import { loadManifest, typeOf } from './manifest.mjs';
import { planInstall, planUninstall } from './plan.mjs';
import { missingRecommendations, parseSelection, resolveDependencies } from './resolve.mjs';
import { hookCommand, isRegistered, parseSettings, SETTINGS_PATH } from './settings.mjs';

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));

export const USAGE = `Usage: claude-forgekit [install | uninstall | list] [options]

  --all               install everything (recommended)
  --select <a,b>      install only these components and what they need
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

/** Installed components, less any registered hook that has since been removed from settings.json. */
async function installedIds(manifest, projectRoot) {
  const lock = await readLock(projectRoot);
  if (!lock) return [];
  const settings = parseSettings(await readIfExists(projectRoot, SETTINGS_PATH));
  return lock.components.filter((id) => {
    const component = manifest.components[id];
    if (!component?.register) return Boolean(component);
    return isRegistered(settings, component.register.event, hookCommand(component.path));
  });
}

/** `pruneHooks` is set only when the user picked hooks one by one, so unticked ones go. */
async function chooseIds({ flags, isInteractive, manifest, projectRoot }) {
  const everything = Object.keys(manifest.components);
  if (flags.all && flags.select) throw new Error('Use either --all or --select');
  if (flags.all) return { ids: everything };
  if (flags.select) {
    const names = flags.select.flatMap((value) => value.split(',')).map((name) => name.trim());
    return { ids: parseSelection(manifest, names.filter(Boolean)) };
  }
  if (!isInteractive) throw new Error('Without a terminal, pass --all or --select');
  const ui = await import('./ui.mjs');
  if ((await ui.askMode()) === 'all') return { ids: everything };
  const preselected = [...(await detectRules(projectRoot)), ...(await installedIds(manifest, projectRoot))];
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

function describeInstall({ manifest, projectRoot, log }, resolved, plan) {
  log(`\nTarget: ${join(projectRoot, '.claude')}`);
  for (const [id, requiredBy] of resolved) {
    if (requiredBy && !plan.skipped.has(id)) log(`  added ${id} (needed by ${requiredBy})`);
  }
  for (const write of plan.writes) log(`  ${write.content === null ? 'remove' : 'write '} ${write.path}`);
  for (const [id, requiredBy] of plan.keptHooks) log(`  keep   ${id} (needed by ${requiredBy})`);
  for (const path of plan.keptFiles) log(`  keep   ${path} (edited since install)`);
  for (const [id, reason] of plan.skipped) log(`  SKIP   ${id}: ${reason}`);
  describeHooks(manifest, plan.hooks, log);
  const optional = missingRecommendations(manifest, plan.installed);
  if (optional.length) log(`\nOptional, not included: ${optional.join(', ')}`);
}

async function isConfirmed({ flags, isInteractive }, message) {
  if (flags.yes) return true;
  if (!isInteractive) throw new Error('Without a terminal, pass --yes to confirm');
  const ui = await import('./ui.mjs');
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
  const { manifest, flags, projectRoot } = context;
  const { ids, pruneHooks } = await chooseIds(context);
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
  for (const path of plan.kept) log(`  keep   ${path} (edited since install)`);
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
 * @param {{isInteractive: boolean, log: (line: string) => void}} io
 * @returns {Promise<number>} exit code, 1 when some components were skipped
 * @throws {Error} on bad input or an unsafe or unreadable target
 */
export async function run(argv, { isInteractive, log }) {
  const { values: flags, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command = 'install', ...extra] = positionals;
  if (flags.help) {
    log(USAGE);
    return 0;
  }
  if (!Object.hasOwn(COMMANDS, command) || extra.length) throw new Error(USAGE);
  const manifest = await loadManifest(join(PACKAGE_ROOT, 'manifest.json'));
  const context = { flags, isInteractive, log, manifest };
  if (command !== 'list') context.projectRoot = await projectRootFrom(flags.dir ?? process.cwd(), log);
  return COMMANDS[command](context);
}
