import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { readIfExists, safeDestination } from './fs-safe.mjs';

async function removeEmptyParents(projectRoot, destination) {
  let directory = dirname(destination);
  while (directory.length > projectRoot.length) {
    try {
      await rmdir(directory);
    } catch (error) {
      if (['ENOTEMPTY', 'EEXIST'].includes(error.code)) return;
      if (error.code !== 'ENOENT') throw error;
    }
    directory = dirname(directory);
  }
}

/** Writes one file, or removes it when `content` is null. Never writes through a link. */
async function writeOne(projectRoot, { path, content }) {
  const destination = await safeDestination(projectRoot, path);
  await rm(destination, { force: true });
  if (content === null) {
    await removeEmptyParents(projectRoot, destination);
    return;
  }
  await mkdir(dirname(destination), { recursive: true });
  // 'wx' fails instead of following anything that appeared since the check
  await writeFile(destination, content, { flag: 'wx' });
}

async function isAsBefore(projectRoot, { path, content }) {
  // A path that cannot be read counts as not restored
  const current = await readIfExists(projectRoot, path).catch(() => undefined);
  return content === null ? current === null : Boolean(current?.equals(content));
}

/**
 * Undoes one write at a time, newest first: together, one could remove a folder another is writing into.
 * @returns {Promise<string[]>} paths that could not be put back
 */
async function restore(projectRoot, undo) {
  const failed = [];
  for (const write of [...undo].reverse()) {
    try {
      await writeOne(projectRoot, write);
    } catch {
      if (!(await isAsBefore(projectRoot, write))) failed.push(write.path);
    }
  }
  return failed;
}

/**
 * Applies planned writes. If one fails, the earlier ones are undone.
 * @param {string} projectRoot resolved target project folder
 * @param {{path: string, content: Buffer|string|null}[]} writes
 * @throws {Error} the original failure, after restoring what was there before. When a restore
 *   fails too, an error that names those files, with the original as its cause.
 */
export async function applyWrites(projectRoot, writes) {
  const undo = [];
  try {
    for (const write of writes) {
      const previous = await readIfExists(projectRoot, write.path);
      undo.push({ path: write.path, content: previous });
      await writeOne(projectRoot, write);
    }
  } catch (error) {
    const failed = await restore(projectRoot, undo);
    if (!failed.length) throw error;
    const message = `${error.message}\nCould not restore, check these files: ${failed.join(', ')}`;
    throw new Error(message, { cause: error });
  }
}
