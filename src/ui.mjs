import * as prompts from '@clack/prompts';
import { stepChoices } from './resolve.mjs';

const GROUPS = Object.freeze({
  skill: 'Skills',
  command: 'Commands',
  agent: 'Agents',
  rule: 'Rules',
  hook: 'Hooks',
});

function answerOf(value) {
  if (prompts.isCancel(value)) throw new Error('Cancelled, nothing was changed');
  return value;
}

/** @returns {Promise<'all'|'custom'>} */
export async function askMode() {
  const options = [
    { value: 'all', label: 'Everything (recommended)' },
    { value: 'custom', label: 'Custom install' },
  ];
  return answerOf(await prompts.select({ message: 'What do you want to install?', options }));
}

/**
 * Asks about one component type at a time. Shared files are left out: they only
 * come with whatever needs them.
 * @param {object} manifest
 * @param {string[]} preselected component ids ticked at the start
 * @returns {Promise<string[]>} chosen component ids
 */
export async function askComponents(manifest, preselected) {
  const chosen = [];
  for (const [type, title] of Object.entries(GROUPS)) {
    const { options, initialValues } = stepChoices(manifest, type, chosen, preselected);
    if (!options.length) continue;
    const note = type === 'hook' ? 'unticking an installed hook removes it' : 'unticking does not uninstall';
    const message = `${title} (space toggles, enter confirms; ${note})`;
    chosen.push(...answerOf(await prompts.multiselect({ message, options, initialValues, required: false })));
  }
  return chosen;
}

export const askConfirm = async (message) => answerOf(await prompts.confirm({ message }));
