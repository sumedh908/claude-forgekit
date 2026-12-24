import { detectStack } from './detect.mjs';
import { readIfExists } from './fs-safe.mjs';
import { readLock } from './lock.mjs';
import { typeOf } from './manifest.mjs';
import { installPath } from './plan.mjs';

/** Installed rules whose file is still there, so that a rule the user deleted stays away. */
async function installedRules(manifest, projectRoot) {
  const lock = await readLock(projectRoot);
  const ids = (lock?.components ?? []).filter((id) => manifest.components[id] && typeOf(id) === 'rule');
  const files = await Promise.all(
    ids.map((id) => readIfExists(projectRoot, `.claude/${installPath(manifest.components[id].path)}`)),
  );
  return ids.filter((_, index) => files[index] !== null);
}

/**
 * Picks the rules for an install of everything: those that fit the project and those already
 * installed. Asks when no stack is found, unless there is no terminal or `--yes` was given.
 * @param {object} context the CLI context
 * @returns {Promise<{ids: string[], detected: Map<string, string|null>, kept: string[],
 *   isPartial: boolean, isUnknownStack: boolean}>} `kept` are installed rules that were neither
 *   detected nor picked; `isUnknownStack` means that no stack was found and nobody was asked
 * @throws {Error} when the project or its lock file cannot be read, or the user cancels
 */
export async function chooseRules({ flags, isInteractive, loadUi, manifest, projectRoot }) {
  const { rules: detected, hasStack, isPartial } = await detectStack(projectRoot);
  const installed = await installedRules(manifest, projectRoot);
  const canAsk = isInteractive && !flags.yes;
  let wanted = [...detected.keys()];
  if (!hasStack && canAsk) {
    const ui = await loadUi();
    wanted = await ui.askRules(manifest, [...wanted, ...installed]);
  }
  return {
    ids: [...new Set([...wanted, ...installed])],
    detected: new Map([...detected].filter(([id]) => wanted.includes(id))),
    kept: installed.filter((id) => !wanted.includes(id)),
    isPartial,
    isUnknownStack: !hasStack && !canAsk,
  };
}

/**
 * Says which rules were chosen and why.
 * @param {Awaited<ReturnType<typeof chooseRules>>} choice
 * @param {(line: string) => void} log
 */
export function describeRules({ detected, kept, isPartial, isUnknownStack }, log) {
  log('\nRules for this project:');
  for (const [id, reason] of detected) log(`  ${id} (${reason ? `found ${reason}` : 'general'})`);
  for (const id of kept) log(`  keep   ${id} (installed earlier, not detected in this project)`);
  if (isPartial) log('  Note: this project has too many folders to scan them all, so a rule may be missing');
  const start = isUnknownStack ? 'No tech stack was found, so stack rules are left out' : 'Other rules are left out';
  log(`  ${start}. To add one, use --select rule:<name>`);
}
