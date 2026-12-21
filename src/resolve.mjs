import { nameOf, typeOf } from './manifest.mjs';

/**
 * Turns user input such as `review-code` or `agent:architect` into component ids.
 * @param {object} manifest validated manifest
 * @param {string[]} names
 * @returns {string[]}
 * @throws {Error} when a name is unknown or matches more than one component
 */
export function parseSelection(manifest, names) {
  const ids = Object.keys(manifest.components);
  return names.map((name) => {
    if (ids.includes(name)) return name;
    const matches = ids.filter((id) => nameOf(id) === name);
    if (matches.length === 1) return matches[0];
    if (!matches.length) throw new Error(`Unknown component: ${name}`);
    throw new Error(`"${name}" is ambiguous, use one of: ${matches.join(', ')}`);
  });
}

/**
 * Adds everything the selected components require.
 * @param {object} manifest validated manifest
 * @param {string[]} selected component ids
 * @returns {Map<string, string|null>} component id to the id that pulled it in (null when selected)
 */
export function resolveDependencies(manifest, selected) {
  const resolved = new Map(selected.map((id) => [id, null]));
  const queue = [...resolved.keys()];
  while (queue.length) {
    const id = queue.shift();
    for (const dependency of manifest.components[id].requires ?? []) {
      if (resolved.has(dependency)) continue;
      resolved.set(dependency, id);
      queue.push(dependency);
    }
  }
  return resolved;
}

/**
 * One step of the custom install: every component of a type, with what earlier
 * picks require and what was preselected already ticked.
 * @param {object} manifest validated manifest
 * @param {string} type component type
 * @param {string[]} chosen ids picked in earlier steps
 * @param {string[]} preselected ids ticked at the start, such as installed ones
 * @returns {{options: object[], initialValues: string[]}}
 */
export function stepChoices(manifest, type, chosen, preselected) {
  const required = resolveDependencies(manifest, chosen);
  const options = Object.keys(manifest.components)
    .filter((id) => typeOf(id) === type)
    .map((id) => {
      const by = required.get(id);
      const notes = [by && `needed by ${nameOf(by)}`, manifest.components[id].description];
      return { value: id, label: nameOf(id), hint: notes.filter(Boolean).join('; ') || undefined };
    });
  const initialValues = options
    .map(({ value }) => value)
    .filter((id) => required.has(id) || preselected.includes(id));
  return { options, initialValues };
}

/**
 * @param {object} manifest validated manifest
 * @param {string[]} ids components being installed
 * @returns {string[]} optional components that would help but are not among them
 */
export function missingRecommendations(manifest, ids) {
  const present = new Set(ids);
  const wanted = [...present].flatMap((id) => manifest.components[id].recommends ?? []);
  return [...new Set(wanted)].filter((id) => !present.has(id));
}
