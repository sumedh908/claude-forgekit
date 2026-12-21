import { readIfExists } from './fs-safe.mjs';
import { HOOK_COMMAND_PATTERN, isObject } from './settings.mjs';

export const LOCK_PATH = '.claude/forgekit-lock.json';

const FILE_PATTERN = /^(skills|agents|commands|rules|hooks)(\/(?!\.\.?(\/|$))[A-Za-z0-9._-]+)+$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

function isValidLock(lock) {
  return (
    lock?.schemaVersion === 1 &&
    Array.isArray(lock.components) &&
    isObject(lock.files) &&
    Object.entries(lock.files).every(([path, hash]) => FILE_PATTERN.test(path) && HASH_PATTERN.test(hash)) &&
    Array.isArray(lock.hooks) &&
    lock.hooks.every((hook) => HOOK_COMMAND_PATTERN.test(hook?.command))
  );
}

/**
 * Reads the lock file. It lives in the target repository, so it is treated as untrusted.
 * @param {string} projectRoot
 * @returns {Promise<object|null>} null when nothing has been installed
 * @throws {Error} when the file is unreadable or names anything outside `.claude/`
 */
export async function readLock(projectRoot) {
  const content = await readIfExists(projectRoot, LOCK_PATH);
  if (content === null) return null;
  let lock;
  try {
    lock = JSON.parse(content.toString('utf8'));
  } catch (error) {
    throw new Error(`${LOCK_PATH} is not valid JSON: ${error.message}`);
  }
  if (!isValidLock(lock)) throw new Error(`${LOCK_PATH} has unexpected content, nothing was changed`);
  return lock;
}

export const toJson = (value) => `${JSON.stringify(value, null, 2)}\n`;
