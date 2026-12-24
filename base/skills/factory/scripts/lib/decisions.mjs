import { mkdir, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { DECISION_FILES, stepsOf } from './steps.mjs';
import { hasContent } from './files.mjs';

const EARLIER = 'earlier';

/**
 * Moves a file of the job to `earlier/<name>-<number>.md`, so that it cannot be taken for a new one.
 * @returns {Promise<string|null>} where it is now, or null when there was none
 */
export async function retireFile(folder, file) {
  if (!(await hasContent(join(folder, file)))) return null;
  const target = join(folder, EARLIER);
  await mkdir(target, { recursive: true });
  const name = file.replace(/\.md$/, '');
  const count = (await readdir(target)).filter((entry) => new RegExp(`^${name}-\\d+\\.md$`).test(entry)).length;
  const path = join(target, `${name}-${count + 1}.md`);
  await rename(join(folder, file), path);
  return path;
}

/** Retires every decision that has to be made again when the job goes back to a step. */
export async function retireDecisions(paths, job, step) {
  const steps = stepsOf(job);
  const again = Object.keys(DECISION_FILES).filter((name) => steps.indexOf(name) >= steps.indexOf(step));
  for (const name of again) await retireFile(paths.job(job.id), DECISION_FILES[name]);
}
