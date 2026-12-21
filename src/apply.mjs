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

/**
 * Applies planned writes. If one fails, the earlier ones are undone.
 * @param {string} projectRoot resolved target project folder
 * @param {{path: string, content: Buffer|string|null}[]} writes
 * @throws {Error} the original failure, after restoring what was there before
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
    // The write that failed may have left nothing to restore, so keep undoing the rest
    await Promise.allSettled(undo.reverse().map((write) => writeOne(projectRoot, write)));
    throw error;
  }
}
