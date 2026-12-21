import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hashOf, readIfExists } from './fs-safe.mjs';
import { IGNORE_PATH, isGeneratedIgnore, LOCAL_PATHS, withIgnoreEntries } from './gitignore.mjs';
import { LOCK_PATH, readLock, toJson } from './lock.mjs';
import { typeOf } from './manifest.mjs';
import { resolveDependencies } from './resolve.mjs';
import {
  addHooks,
  hookCommand,
  isCommandUsed,
  isRegistered,
  LOCAL_SETTINGS_PATH,
  parseSettings,
  removeHooks,
  SETTINGS_PATH,
  updateHooks,
} from './settings.mjs';

const BACKUP_DIR = '.claude/forgekit-backup';

/** Where a `base/` path lands below `.claude/`. Rules drop their `claude/` folder. */
export const installPath = (sourcePath) => sourcePath.replace(/^rules\/claude\//, 'rules/');

async function sourceFiles(baseDir, path) {
  const stats = await lstat(join(baseDir, path));
  if (stats.isFile()) return path.endsWith('.test.mjs') ? [] : [path];
  if (!stats.isDirectory()) return [];
  const names = (await readdir(join(baseDir, path))).sort();
  const nested = await Promise.all(names.map((name) => sourceFiles(baseDir, `${path}/${name}`)));
  return nested.flat();
}

/** Decides what to do with one file without touching it. */
async function fileAction({ baseDir, projectRoot, owned, force }, sourcePath) {
  const key = installPath(sourcePath);
  const content = await readFile(join(baseDir, sourcePath));
  const current = await readIfExists(projectRoot, `.claude/${key}`);
  const file = { key, path: `.claude/${key}`, content, current, hash: hashOf(content) };
  if (current === null) return { ...file, action: 'create' };
  const currentHash = hashOf(current);
  if (currentHash === file.hash) return { ...file, action: 'keep' };
  if (owned[key] === currentHash) return { ...file, action: 'update' };
  return { ...file, action: force ? 'overwrite' : 'conflict' };
}

/** Components with a conflicting file, then everything that requires them. */
function findSkipped(manifest, components) {
  const skipped = new Map();
  for (const { id, files } of components) {
    const conflict = files.find((file) => file.action === 'conflict');
    if (conflict) skipped.set(id, `${conflict.path} exists and differs`);
  }
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    for (const { id } of components) {
      const blocker = (manifest.components[id].requires ?? []).find((other) => skipped.has(other));
      if (skipped.has(id) || !blocker) continue;
      skipped.set(id, `needs ${blocker}, which was skipped`);
      hasChanged = true;
    }
  }
  return skipped;
}

function wantedHooks(manifest, ids) {
  return ids
    .map((id) => manifest.components[id])
    .filter((component) => component.register)
    .map(({ path, register }) => ({ ...register, command: hookCommand(path) }));
}

/** A settings.json we created and have emptied is deleted rather than left as `{}`. */
function settingsContent(settings, lock) {
  const isEmptyAndOurs = lock?.createdSettings && !Object.keys(settings).length;
  return isEmptyAndOurs ? null : toJson(settings);
}

/** What stands for the settings files when nothing needs them, so a broken one blocks nothing. */
const NO_SETTINGS = Object.freeze({ current: null, shared: {}, local: {} });

async function readSettings(projectRoot) {
  const current = await readIfExists(projectRoot, SETTINGS_PATH);
  const local = await readIfExists(projectRoot, LOCAL_SETTINGS_PATH);
  return { current, shared: parseSettings(current), local: parseSettings(local, LOCAL_SETTINGS_PATH) };
}

/**
 * Appends the wanted hooks, updates the ones it wrote earlier and takes out the removed ones,
 * leaving all other settings alone.
 */
function settingsChange({ current, shared, local }, { wanted, removed, lock, stamp }) {
  const staying = (lock?.hooks ?? []).filter((hook) => !removed.includes(hook));
  const refreshed = updateHooks(removeHooks(shared, removed), staying, wanted);
  const missing = wanted.filter(({ event, command }) => !isRegistered(local, event, command));
  const { settings, added } = addHooks(refreshed.settings, missing);
  const result = { settings, added, updated: refreshed.updated, recorded: refreshed.recorded };
  if (toJson(settings) === toJson(shared)) return { ...result, writes: [], isCreated: false, isDeleted: false };
  const content = settingsContent(settings, lock);
  const writes = [{ path: SETTINGS_PATH, content }];
  if (current !== null) writes.push({ path: `${BACKUP_DIR}/${stamp}/settings.json`, content: current });
  return { ...result, writes, isCreated: current === null, isDeleted: content === null };
}

/** @returns {string|undefined} the settings file that still runs this installed file */
function userOf(key, { settings, local }) {
  if (!key.startsWith('hooks/')) return undefined;
  const command = hookCommand(key);
  if (isCommandUsed(settings, command)) return SETTINGS_PATH;
  return isCommandUsed(local, command) ? LOCAL_SETTINGS_PATH : undefined;
}

/**
 * Deletes the installed files that are unchanged and that no settings file runs. Reports the
 * edited ones in `kept` and the ones still run in `used`.
 */
async function removals(projectRoot, entries, settingsAfter) {
  const writes = [];
  const kept = [];
  const used = new Map();
  for (const [key, hash] of entries) {
    const path = `.claude/${key}`;
    const current = await readIfExists(projectRoot, path);
    if (current === null) continue;
    const user = userOf(key, settingsAfter);
    if (user) used.set(path, user);
    else if (hashOf(current) === hash) writes.push({ path, content: null });
    else kept.push(path);
  }
  return { writes, kept, used };
}

/**
 * Splits the installed hooks that were not picked into those to remove and those
 * another component still needs.
 */
function unpickedHooks(manifest, lock, ids) {
  const installed = (lock?.components ?? []).filter((id) => Object.hasOwn(manifest.components, id));
  const staying = installed.filter((id) => typeOf(id) !== 'hook');
  const required = resolveDependencies(manifest, [...ids, ...staying]);
  const unpicked = installed.filter((id) => typeOf(id) === 'hook' && !ids.includes(id));
  return {
    removed: unpicked.filter((id) => !required.has(id)),
    kept: new Map(unpicked.filter((id) => required.has(id)).map((id) => [id, required.get(id)])),
  };
}

/** What removing these hooks means for files, settings entries and the lock. */
function hookRemoval(manifest, lock, ids) {
  const components = ids.map((id) => manifest.components[id]);
  const commands = new Set(components.map(({ path }) => hookCommand(path)));
  return {
    ids: new Set(ids),
    keys: new Set(components.map(({ path }) => installPath(path))),
    hooks: (lock?.hooks ?? []).filter((hook) => commands.has(hook.command)),
  };
}

function nextLock({ lock, version }, { installed, files, settings, removal, deleted }) {
  const tracked = files.filter((file) => file.action !== 'keep' || lock?.files[file.key]);
  const hashes = { ...lock?.files, ...Object.fromEntries(tracked.map((file) => [file.key, file.hash])) };
  const hooks = [...settings.recorded, ...settings.added];
  // A file left on disk stays tracked, so a later install or uninstall still knows it
  const onDisk = new Set([...deleted.kept, ...deleted.used.keys()]);
  const isForgotten = (key) => removal.keys.has(key) && !onDisk.has(`.claude/${key}`);
  const components = new Set([...(lock?.components ?? []), ...installed]);
  return {
    schemaVersion: 1,
    version,
    components: [...components].filter((id) => !removal.ids.has(id)).sort(),
    files: Object.fromEntries(Object.entries(hashes).filter(([key]) => !isForgotten(key))),
    hooks: [...new Map(hooks.map((hook) => [`${hook.event} ${hook.command}`, hook])).values()],
    createdSettings: !settings.isDeleted && (settings.isCreated || (lock?.createdSettings ?? false)),
  };
}

function fileWrites(files, stamp) {
  return files
    .filter((file) => file.action !== 'keep')
    .flatMap((file) => {
      const write = { path: file.path, content: file.content };
      if (file.action !== 'overwrite') return [write];
      return [{ path: `${BACKUP_DIR}/${stamp}/${file.key}`, content: file.current }, write];
    });
}

async function readComponents(context, manifest, ids) {
  return Promise.all(
    ids.map(async (id) => {
      const paths = await sourceFiles(context.baseDir, manifest.components[id].path);
      return { id, files: await Promise.all(paths.map((path) => fileAction(context, path))) };
    }),
  );
}

/** Keeps backups, logs and personal settings out of Git, backing up a file it adds to. */
async function ignoreWrites(projectRoot, stamp) {
  const current = await readIfExists(projectRoot, IGNORE_PATH);
  const content = withIgnoreEntries(current);
  if (content === null) return [];
  const write = { path: IGNORE_PATH, content };
  return current === null ? [write] : [{ path: `${BACKUP_DIR}/${stamp}/.gitignore`, content: current }, write];
}

async function isPresent(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Removes the `.gitignore` the installer created, once nothing it hides is left. */
async function ignoreRemovals(projectRoot) {
  const current = await readIfExists(projectRoot, IGNORE_PATH);
  if (current === null || !isGeneratedIgnore(current)) return [];
  const left = await Promise.all(LOCAL_PATHS.map((path) => isPresent(join(projectRoot, '.claude', path))));
  return left.includes(true) ? [] : [{ path: IGNORE_PATH, content: null }];
}

async function lockWrites(projectRoot, lock) {
  const content = toJson(lock);
  const current = await readIfExists(projectRoot, LOCK_PATH);
  return current?.toString('utf8') === content ? [] : [{ path: LOCK_PATH, content }];
}

/**
 * Works out every change an install would make. Nothing is written.
 * @param {object} options
 * @param {string} options.baseDir the package's `base/` folder
 * @param {string} options.projectRoot resolved target project folder
 * @param {object} options.manifest validated manifest
 * @param {string[]} options.ids components to install, dependencies included
 * @param {string} options.version package version
 * @param {string} options.stamp folder name for backups
 * @param {boolean} [options.force] overwrite differing files after backing them up
 * @param {boolean} [options.pruneHooks] remove installed hooks that are not in `ids`
 * @returns {Promise<{writes: object[], installed: string[], skipped: Map<string, string>,
 *   hooks: object[], updatedHooks: object[], keptHooks: Map<string, string>, keptFiles: string[],
 *   usedFiles: Map<string, string>}>}
 * @throws {Error} when the target has a link in the way, or unreadable settings or lock file
 */
export async function planInstall(options) {
  const { baseDir, projectRoot, manifest, ids, stamp, version, force = false, pruneHooks = false } = options;
  const lock = await readLock(projectRoot);
  const context = { baseDir, projectRoot, owned: lock?.files ?? {}, force };
  const components = await readComponents(context, manifest, ids);
  const skipped = findSkipped(manifest, components);
  const accepted = components.filter(({ id }) => !skipped.has(id));
  const installed = accepted.map(({ id }) => id);
  const files = accepted.flatMap((component) => component.files);
  const unpicked = pruneHooks ? unpickedHooks(manifest, lock, ids) : { removed: [], kept: new Map() };
  const removal = hookRemoval(manifest, lock, unpicked.removed);
  const wanted = wantedHooks(manifest, installed);
  const read = wanted.length || removal.ids.size ? await readSettings(projectRoot) : NO_SETTINGS;
  const settings = settingsChange(read, { wanted, removed: removal.hooks, lock, stamp });
  const owned = Object.entries(lock?.files ?? {}).filter(([key]) => removal.keys.has(key));
  const deleted = await removals(projectRoot, owned, { settings: settings.settings, local: read.local });
  const writes = [...fileWrites(files, stamp), ...deleted.writes, ...settings.writes];
  if (installed.length) writes.push(...(await ignoreWrites(projectRoot, stamp)));
  if (installed.length || removal.ids.size) {
    const next = nextLock({ lock, version }, { installed, files, settings, removal, deleted });
    writes.push(...(await lockWrites(projectRoot, next)));
  }
  return {
    writes,
    installed,
    skipped,
    hooks: settings.added,
    updatedHooks: settings.updated,
    keptHooks: unpicked.kept,
    keptFiles: deleted.kept,
    usedFiles: deleted.used,
  };
}

/**
 * Works out how to remove an install. Files edited since, and hook scripts that an entry you
 * added still runs, are kept.
 * @param {{projectRoot: string}} options
 * @returns {Promise<{writes: object[], kept: string[], used: Map<string, string>}|null>} null when
 *   nothing is installed
 */
export async function planUninstall({ projectRoot }) {
  const lock = await readLock(projectRoot);
  if (!lock) return null;
  const entries = Object.entries(lock.files);
  const hasHooks = lock.hooks.length || entries.some(([key]) => key.startsWith('hooks/'));
  const { current, shared, local } = hasHooks ? await readSettings(projectRoot) : NO_SETTINGS;
  const settings = removeHooks(shared, lock.hooks);
  const { writes, kept, used } = await removals(projectRoot, entries, { settings, local });
  if (current !== null && toJson(settings) !== toJson(shared)) {
    writes.push({ path: SETTINGS_PATH, content: settingsContent(settings, lock) });
  }
  writes.push(...(await ignoreRemovals(projectRoot)), { path: LOCK_PATH, content: null });
  return { writes, kept, used };
}
