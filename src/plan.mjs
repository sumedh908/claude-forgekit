import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hashOf, readIfExists } from './fs-safe.mjs';
import { LOCK_PATH, readLock, toJson } from './lock.mjs';
import { typeOf } from './manifest.mjs';
import { resolveDependencies } from './resolve.mjs';
import { addHooks, hookCommand, parseSettings, removeHooks, SETTINGS_PATH } from './settings.mjs';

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

/** Appends the wanted hooks and takes out the removed ones, leaving all other settings alone. */
async function settingsChange(projectRoot, { wanted, removed, lock, stamp }) {
  const unchanged = { writes: [], added: [], isCreated: false };
  if (!wanted.length && !removed.length) return unchanged;
  const current = await readIfExists(projectRoot, SETTINGS_PATH);
  const before = parseSettings(current);
  const { settings, added } = addHooks(removeHooks(before, removed), wanted);
  if (toJson(settings) === toJson(before)) return unchanged;
  const writes = [{ path: SETTINGS_PATH, content: settingsContent(settings, lock) }];
  if (current !== null) writes.push({ path: `${BACKUP_DIR}/${stamp}/settings.json`, content: current });
  return { writes, added, isCreated: current === null };
}

/** Deletes the installed files that are unchanged and reports the edited ones. */
async function removals(projectRoot, entries) {
  const writes = [];
  const kept = [];
  for (const [key, hash] of entries) {
    const path = `.claude/${key}`;
    const current = await readIfExists(projectRoot, path);
    if (current === null) continue;
    if (hashOf(current) === hash) writes.push({ path, content: null });
    else kept.push(path);
  }
  return { writes, kept };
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

function nextLock({ lock, version }, { installed, files, settings, removal }) {
  const tracked = files.filter((file) => file.action !== 'keep' || lock?.files[file.key]);
  const hashes = { ...lock?.files, ...Object.fromEntries(tracked.map((file) => [file.key, file.hash])) };
  const hooks = [...(lock?.hooks ?? []).filter((hook) => !removal.hooks.includes(hook)), ...settings.added];
  const components = new Set([...(lock?.components ?? []), ...installed]);
  return {
    schemaVersion: 1,
    version,
    components: [...components].filter((id) => !removal.ids.has(id)).sort(),
    files: Object.fromEntries(Object.entries(hashes).filter(([key]) => !removal.keys.has(key))),
    hooks: [...new Map(hooks.map((hook) => [`${hook.event} ${hook.command}`, hook])).values()],
    createdSettings: settings.isCreated || (lock?.createdSettings ?? false),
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
 *   hooks: object[], keptHooks: Map<string, string>, keptFiles: string[]}>}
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
  const settings = await settingsChange(projectRoot, { wanted, removed: removal.hooks, lock, stamp });
  const owned = Object.entries(lock?.files ?? {}).filter(([key]) => removal.keys.has(key));
  const deleted = await removals(projectRoot, owned);
  const writes = [...fileWrites(files, stamp), ...deleted.writes, ...settings.writes];
  if (installed.length || removal.ids.size) {
    const next = nextLock({ lock, version }, { installed, files, settings, removal });
    writes.push(...(await lockWrites(projectRoot, next)));
  }
  return { writes, installed, skipped, hooks: settings.added, keptHooks: unpicked.kept, keptFiles: deleted.kept };
}

async function settingsRemoval(projectRoot, lock) {
  const current = await readIfExists(projectRoot, SETTINGS_PATH);
  if (current === null || !lock.hooks.length) return [];
  const settings = parseSettings(current);
  const next = removeHooks(settings, lock.hooks);
  if (toJson(next) === toJson(settings)) return [];
  return [{ path: SETTINGS_PATH, content: settingsContent(next, lock) }];
}

/**
 * Works out how to remove an install. Files edited since are kept.
 * @param {{projectRoot: string}} options
 * @returns {Promise<{writes: object[], kept: string[]}|null>} null when nothing is installed
 */
export async function planUninstall({ projectRoot }) {
  const lock = await readLock(projectRoot);
  if (!lock) return null;
  const { writes, kept } = await removals(projectRoot, Object.entries(lock.files));
  writes.push(...(await settingsRemoval(projectRoot, lock)), { path: LOCK_PATH, content: null });
  return { writes, kept };
}
