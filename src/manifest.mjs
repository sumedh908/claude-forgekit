import { readFile } from 'node:fs/promises';

/** Component types, each with the only `base/`-relative path shape it may use. */
export const PATH_PATTERNS = Object.freeze({
  skill: /^skills\/(?!shared$)[a-z0-9-]+$/,
  agent: /^agents\/[a-z0-9-]+\.md$/,
  command: /^commands\/[a-z0-9-]+\.md$/,
  rule: /^rules\/claude\/[a-z0-9-]+\.md$/,
  hook: /^hooks\/[a-z0-9-]+\.(mjs|sh)$/,
  shared: /^skills\/shared\/[a-z0-9-]+\.md$/,
});

const HOOK_EVENTS = Object.freeze(['PreToolUse', 'PostToolUse']);
const MATCHER_PATTERN = /^[A-Za-z|]+$/;

export const typeOf = (id) => id.slice(0, id.indexOf(':'));
export const nameOf = (id) => id.slice(id.indexOf(':') + 1);

function assertRegistration(id, register) {
  const isValid =
    typeOf(id) === 'hook' &&
    HOOK_EVENTS.includes(register.event) &&
    MATCHER_PATTERN.test(register.matcher) &&
    Number.isInteger(register.timeout) &&
    register.timeout > 0;
  if (!isValid) throw new Error(`Invalid hook registration for ${id}`);
}

function assertComponent(id, component, components) {
  const pattern = PATH_PATTERNS[typeOf(id)];
  if (!pattern || !pattern.test(component.path ?? '')) {
    throw new Error(`Invalid type or path for component ${id}`);
  }
  for (const dependency of [...(component.requires ?? []), ...(component.recommends ?? [])]) {
    if (!Object.hasOwn(components, dependency)) {
      throw new Error(`Component ${id} refers to unknown component ${dependency}`);
    }
  }
  if (component.register) assertRegistration(id, component.register);
}

/**
 * Checks a parsed manifest. Component paths are restricted by type, so a manifest
 * cannot point outside `base/` or choose a destination.
 * @param {object} manifest parsed manifest.json
 * @returns {object} the same manifest
 * @throws {Error} when the schema, a path, a dependency or a hook entry is invalid
 */
export function validateManifest(manifest) {
  if (manifest?.schemaVersion !== 1 || typeof manifest.components !== 'object') {
    throw new Error('Unsupported manifest');
  }
  for (const [id, component] of Object.entries(manifest.components)) {
    assertComponent(id, component, manifest.components);
  }
  return manifest;
}

/**
 * @param {string} file path of manifest.json
 * @returns {Promise<object>} the validated manifest
 */
export async function loadManifest(file) {
  return validateManifest(JSON.parse(await readFile(file, 'utf8')));
}
