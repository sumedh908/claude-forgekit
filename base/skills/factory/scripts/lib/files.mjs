import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Windows refuses to replace a file while another process, such as the dashboard, reads it
const RENAME_ATTEMPTS = 20;
const RENAME_DELAY_MS = 25;
const BUSY_CODES = Object.freeze(['EPERM', 'EACCES', 'EBUSY']);

/** @returns {Promise<string|null>} the text, or null when there is no such file */
export async function readText(path) {
  try {
    return (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

export async function hasContent(path) {
  return Boolean((await readText(path))?.trim());
}

/** @returns {Promise<string>} the first line, or '' when the file is missing */
export async function firstLine(path) {
  return ((await readText(path)) ?? '').split('\n', 1)[0].trim();
}

/** @returns {string} the text below a `## ` heading, up to the next one, or '' when it is not there */
export function sectionOf(text, heading) {
  const lines = (text ?? '').split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return rest.slice(0, end === -1 ? undefined : end).join('\n').trim();
}

async function replace(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (!BUSY_CODES.includes(error.code) || attempt === RENAME_ATTEMPTS) throw error;
      await sleep(RENAME_DELAY_MS);
    }
  }
}

/** Writes through a temporary file, so that a reader never sees half a file. */
export async function writeAtomic(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content);
    await replace(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** @returns {Promise<boolean>} whether the file was created. An existing file is left alone. */
export async function writeIfMissing(path, content) {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, content, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}
