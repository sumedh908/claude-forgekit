import * as prompts from '@clack/prompts';
import { nameOf, typeOf } from './manifest.mjs';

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
 * Shared files are left out: they only come with whatever needs them.
 * @param {object} manifest
 * @param {string[]} preselected component ids ticked at the start
 * @returns {Promise<string[]>} chosen component ids
 */
export async function askComponents(manifest, preselected) {
  const options = {};
  for (const [type, title] of Object.entries(GROUPS)) {
    options[title] = Object.keys(manifest.components)
      .filter((id) => typeOf(id) === type)
      .map((id) => ({ value: id, label: nameOf(id), hint: manifest.components[id].description }));
  }
  const message = 'Pick components (space toggles, enter confirms). Dependencies are added for you.';
  return answerOf(
    await prompts.groupMultiselect({ message, options, initialValues: preselected, required: true }),
  );
}

export const askConfirm = async (message) => answerOf(await prompts.confirm({ message }));
