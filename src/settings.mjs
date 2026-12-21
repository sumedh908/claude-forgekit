export const SETTINGS_PATH = '.claude/settings.json';

/** Matches only the commands this installer writes. */
export const HOOK_COMMAND_PATTERN =
  /^(node|bash) "\$\{CLAUDE_PROJECT_DIR\}\/\.claude\/hooks\/[a-z0-9-]+\.(mjs|sh)"$/;

/**
 * @param {string} sourcePath the hook's path below `base/`
 * @returns {string} the settings.json command that runs the installed file
 */
export function hookCommand(sourcePath) {
  const runner = sourcePath.endsWith('.sh') ? 'bash' : 'node';
  return `${runner} "\${CLAUDE_PROJECT_DIR}/.claude/${sourcePath}"`;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * @param {Buffer|null} content current settings.json
 * @returns {object} parsed settings, `{}` when there is no file
 * @throws {Error} when the file is not a JSON object with the expected `hooks` shape
 */
export function parseSettings(content) {
  if (content === null) return {};
  let settings;
  try {
    settings = JSON.parse(content.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${SETTINGS_PATH} is not valid JSON, fix it first: ${error.message}`);
  }
  const hooks = settings?.hooks ?? {};
  const isValid = isObject(settings) && isObject(hooks) && Object.values(hooks).every(Array.isArray);
  if (!isValid) throw new Error(`${SETTINGS_PATH} has an unexpected shape, nothing was changed`);
  return settings;
}

const hasCommand = (groups, command) =>
  groups.some((group) => group?.hooks?.some((hook) => hook?.command === command));

/**
 * @param {object} settings parsed settings.json, not modified
 * @param {{event: string, matcher: string, timeout: number, command: string}[]} wanted
 * @returns {{settings: object, added: {event: string, command: string}[]}}
 */
export function addHooks(settings, wanted) {
  const next = structuredClone(settings);
  const added = [];
  for (const { event, matcher, timeout, command } of wanted) {
    next.hooks ??= {};
    next.hooks[event] ??= [];
    if (hasCommand(next.hooks[event], command)) continue;
    next.hooks[event].push({ matcher, hooks: [{ type: 'command', command, timeout }] });
    added.push({ event, command });
  }
  return { settings: next, added };
}

function withoutCommand(groups, command) {
  return groups.flatMap((group) => {
    if (!group?.hooks?.some((hook) => hook?.command === command)) return [group];
    const hooks = group.hooks.filter((hook) => hook?.command !== command);
    return hooks.length ? [{ ...group, hooks }] : [];
  });
}

/**
 * @param {object} settings parsed settings.json, not modified
 * @param {string} event
 * @param {string} command
 * @returns {boolean} whether the command is registered for the event
 */
export const isRegistered = (settings, event, command) =>
  hasCommand(settings.hooks?.[event] ?? [], command);

/**
 * @param {object} settings parsed settings.json, not modified
 * @param {{event: string, command: string}[]} recorded entries the installer added
 * @returns {object} settings without those entries, everything else kept
 */
export function removeHooks(settings, recorded) {
  const next = structuredClone(settings);
  for (const { event, command } of recorded) {
    if (!next.hooks?.[event]) continue;
    next.hooks[event] = withoutCommand(next.hooks[event], command);
    if (!next.hooks[event].length) delete next.hooks[event];
  }
  if (next.hooks && !Object.keys(next.hooks).length) delete next.hooks;
  return next;
}
