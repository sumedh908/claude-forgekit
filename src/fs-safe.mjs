import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const statOrNull = async (path) => {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

/**
 * Checks every existing part of a destination below `root`.
 * @param {string} root project directory, already resolved with realpath
 * @param {string} relativePath forward-slash path below `root`
 * @returns {Promise<string>} the absolute destination
 * @throws {Error} when a part is a symlink or junction, or is not the expected kind
 */
export async function safeDestination(root, relativePath) {
  const segments = relativePath.split('/');
  if (segments.some((segment) => ['', '.', '..'].includes(segment) || /[\\:]/.test(segment))) {
    throw new Error(`Unsafe path: ${relativePath}`);
  }
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const stats = await statOrNull(current);
    if (!stats) continue;
    if (stats.isSymbolicLink()) throw new Error(`Refusing to work through a link: ${current}`);
    const isLast = index === segments.length - 1;
    if (isLast ? !stats.isFile() : !stats.isDirectory()) {
      throw new Error(`Unexpected file or folder at ${current}`);
    }
  }
  return join(root, ...segments);
}

/** @returns {Promise<Buffer|null>} file content, or null when the file does not exist */
export async function readIfExists(root, relativePath) {
  const destination = await safeDestination(root, relativePath);
  return (await statOrNull(destination)) ? readFile(destination) : null;
}

/** SHA-256 that ignores CRLF/LF differences, so a Git checkout does not look like an edit. */
export const hashOf = (content) =>
  createHash('sha256').update(content.toString('utf8').replaceAll('\r\n', '\n')).digest('hex');
