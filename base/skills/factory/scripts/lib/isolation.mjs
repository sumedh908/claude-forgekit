import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ISOLATION } from './context.mjs';
import { FactoryError } from './errors.mjs';
import { writeIfMissing } from './files.mjs';

const TEMPLATE = fileURLToPath(new URL('../../assets/devcontainer/devcontainer.json', import.meta.url));
const [NONE, CONTAINER] = ISOLATION;

const exists = async (path) => Boolean(await stat(path).catch(() => null));

/**
 * Adds the dev container file to the project, unless it already has a dev container of its own.
 * @returns {Promise<{path: string, isCreated: boolean, template: string}>}
 */
export async function addContainer(root) {
  const path = join(root, '.devcontainer', 'devcontainer.json');
  const hasOwn = (await exists(dirname(path))) || (await exists(join(root, '.devcontainer.json')));
  if (hasOwn) return { path, isCreated: false, template: TEMPLATE };
  await mkdir(dirname(path), { recursive: true });
  return { path, isCreated: await writeIfMissing(path, await readFile(TEMPLATE, 'utf8')), template: TEMPLATE };
}

/** @throws {FactoryError} when the person chose the container and this session runs outside it */
export function assertIsolated({ project }) {
  if (project.isolation !== CONTAINER || process.env.FORGEKIT_CONTAINER) return;
  throw new FactoryError(
    'This project runs its jobs in a container, and this session is outside it. Open the project in its dev ' +
      `container and start Claude Code there, or run "configure --isolation ${NONE}" to work on this machine.`,
  );
}
