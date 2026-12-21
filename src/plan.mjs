import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hashOf, readIfExists } from './fs-safe.mjs';
import { LOCK_PATH, readLock, toJson } from './lock.mjs';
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

async function settingsChange(projectRoot, wanted, stamp) {
  const unchanged = { writes: [], added: [], isCreated: false };
  if (!wanted.length) return unchanged;
  const current = await readIfExists(projectRoot, SETTINGS_PATH);
  const { settings, added } = addHooks(parseSettings(current), wanted);
  if (!added.length) return unchanged;
  const writes = [{ path: SETTINGS_PATH, content: toJson(settings) }];
  if (current !== null) writes.push({ path: `${BACKUP_DIR}/${stamp}/settings.json`, content: current });
  return { writes, added, isCreated: current === null };
}

function nextLock({ lock, version }, installed, files, settings) {
  const tracked = files.filter((file) => file.action !== 'keep' || lock?.files[file.key]);
  const hooks = [...(lock?.hooks ?? []), ...settings.added];
  return {
    schemaVersion: 1,
    version,
    components: [...new Set([...(lock?.components ?? []), ...installed])].sort(),
    files: { ...lock?.files, ...Object.fromEntries(tracked.map((file) => [file.key, file.hash])) },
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
 * @returns {Promise<{writes: object[], installed: string[], skipped: Map<string, string>, hooks: object[]}>}
 * @throws {Error} when the target has a link in the way, or unreadable settings or lock file
 */
export async function planInstall(options) {
  const { baseDir, projectRoot, manifest, ids, stamp, version, force = false } = options;
  const lock = await readLock(projectRoot);
  const context = { baseDir, projectRoot, owned: lock?.files ?? {}, force };
  const components = await readComponents(context, manifest, ids);
  const skipped = findSkipped(manifest, components);
  const accepted = components.filter(({ id }) => !skipped.has(id));
  const installed = accepted.map(({ id }) => id);
  const files = accepted.flatMap((component) => component.files);
  const settings = await settingsChange(projectRoot, wantedHooks(manifest, installed), stamp);
  const writes = [...fileWrites(files, stamp), ...settings.writes];
  if (installed.length) {
    writes.push(...(await lockWrites(projectRoot, nextLock({ lock, version }, installed, files, settings))));
  }
  return { writes, installed, skipped, hooks: settings.added };
}

async function settingsRemoval(projectRoot, lock) {
  const current = await readIfExists(projectRoot, SETTINGS_PATH);
  if (current === null || !lock.hooks.length) return [];
  const settings = parseSettings(current);
  const next = removeHooks(settings, lock.hooks);
  if (toJson(next) === toJson(settings)) return [];
  const isEmptyAndOurs = lock.createdSettings && !Object.keys(next).length;
  return [{ path: SETTINGS_PATH, content: isEmptyAndOurs ? null : toJson(next) }];
}

/**
 * Works out how to remove an install. Files edited since are kept.
 * @param {{projectRoot: string}} options
 * @returns {Promise<{writes: object[], kept: string[]}|null>} null when nothing is installed
 */
export async function planUninstall({ projectRoot }) {
  const lock = await readLock(projectRoot);
  if (!lock) return null;
  const writes = [];
  const kept = [];
  for (const [key, hash] of Object.entries(lock.files)) {
    const path = `.claude/${key}`;
    const current = await readIfExists(projectRoot, path);
    if (current === null) continue;
    if (hashOf(current) === hash) writes.push({ path, content: null });
    else kept.push(path);
  }
  writes.push(...(await settingsRemoval(projectRoot, lock)), { path: LOCK_PATH, content: null });
  return { writes, kept };
}
