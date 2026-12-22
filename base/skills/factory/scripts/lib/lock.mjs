import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { FactoryError } from './errors.mjs';
import { readText } from './files.mjs';

const OWNER_FILE = 'owner.json';
// Longer than the moment between creating a lock folder and naming its owner
const UNNAMED_LOCK_AGE_MS = 10_000;
// Windows reports a folder that is being deleted as EPERM or EACCES
const TAKEN_CODES = Object.freeze(['EEXIST', 'EPERM', 'EACCES']);

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function ownerOf(directory) {
  try {
    return JSON.parse(await readText(join(directory, OWNER_FILE)));
  } catch {
    return null; // half written, so treated like a lock without an owner
  }
}

async function isStale(directory) {
  const owner = await ownerOf(directory);
  if (owner) return !isAlive(owner.pid);
  const info = await stat(directory).catch(() => null);
  return info !== null && Date.now() - info.mtimeMs > UNNAMED_LOCK_AGE_MS;
}

async function tryAcquire(directory, label) {
  try {
    await mkdir(directory);
  } catch (error) {
    if (TAKEN_CODES.includes(error.code)) return false;
    throw error;
  }
  await writeFile(join(directory, OWNER_FILE), JSON.stringify({ pid: process.pid, label }));
  return true;
}

/**
 * Removes a lock whose process has died. A second lock makes sure that only one process does it,
 * because another could otherwise delete the lock that the first one has just taken.
 */
async function removeStale(directory) {
  const guard = `${directory}.cleanup`;
  if (!(await tryAcquire(guard, 'cleanup'))) {
    if (await isStale(guard)) await rm(guard, { recursive: true, force: true });
    return;
  }
  try {
    if (await isStale(directory)) await rm(directory, { recursive: true, force: true });
  } finally {
    await rm(guard, { recursive: true, force: true });
  }
}

/**
 * Runs an action while holding a lock folder. Creating a folder is atomic, so one process gets it.
 * @template T
 * @param {string} directory
 * @param {{label: string, timeoutMs: number, pollMs: number}} options
 * @param {() => Promise<T>} action
 * @returns {Promise<T>}
 * @throws {FactoryError} when the lock is still taken after the timeout
 */
export async function withLock(directory, { label, timeoutMs, pollMs }, action) {
  const deadline = Date.now() + timeoutMs;
  while (!(await tryAcquire(directory, label))) {
    if (await isStale(directory)) await removeStale(directory);
    if (Date.now() > deadline) {
      const owner = await ownerOf(directory);
      throw new FactoryError(`Still locked by ${owner?.label ?? 'another process'}: ${directory}`);
    }
    await sleep(pollMs);
  }
  try {
    return await action();
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}
