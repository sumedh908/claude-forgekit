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
    { value: 'all', label: 'Everything, with the rules that fit this project (recommended)' },
    { value: 'custom', label: 'Custom install' },
  ];
  return answerOf(await prompts.select({ message: 'What do you want to install?', options }));
}

const askMany = async (message, choices) =>
  answerOf(await prompts.multiselect({ message, ...choices, required: false }));

/**
 * Asks which rules to install when the project does not show its stack yet.
 * @param {object} manifest
 * @param {string[]} preselected rule ids ticked at the start
 * @returns {Promise<string[]>} chosen rule ids
 */
export async function askRules(manifest, preselected) {
  const message = 'No tech stack found. Which rules do you want? (space toggles, enter confirms)';
  return askMany(message, stepChoices(manifest, 'rule', [], preselected));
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
    const choices = stepChoices(manifest, type, chosen, preselected);
    if (!choices.options.length) continue;
    const note = type === 'hook' ? 'unticking an installed hook removes it' : 'unticking does not uninstall';
    const message = `${title} (space toggles, enter confirms; ${note})`;
    chosen.push(...(await askMany(message, choices)));
  }
  return chosen;
}

export const askConfirm = async (message) => answerOf(await prompts.confirm({ message }));
