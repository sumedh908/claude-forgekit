import { nameOf } from './manifest.mjs';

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
 * @param {object} manifest validated manifest
 * @param {string[]} ids components being installed
 * @returns {string[]} optional components that would help but are not among them
 */
export function missingRecommendations(manifest, ids) {
  const present = new Set(ids);
  const wanted = [...present].flatMap((id) => manifest.components[id].recommends ?? []);
  return [...new Set(wanted)].filter((id) => !present.has(id));
}
