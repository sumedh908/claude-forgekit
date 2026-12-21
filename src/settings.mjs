export const SETTINGS_PATH = '.claude/settings.json';
/** Your own settings file. It is read, never written. */
export const LOCAL_SETTINGS_PATH = '.claude/settings.local.json';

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

export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * @param {Buffer|null} content current content of a settings file
 * @param {string} [path] the file, named in errors
 * @returns {object} parsed settings, `{}` when there is no file
 * @throws {Error} when the file is not a JSON object with the expected `hooks` shape
 */
export function parseSettings(content, path = SETTINGS_PATH) {
  if (content === null) return {};
  let settings;
  try {
    settings = JSON.parse(content.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${path} is not valid JSON, fix it first: ${error.message}`);
  }
  const hooks = settings?.hooks ?? {};
  const isValid = isObject(settings) && isObject(hooks) && Object.values(hooks).every(Array.isArray);
  if (!isValid) throw new Error(`${path} has an unexpected shape, nothing was changed`);
  return settings;
}

const hasCommand = (groups, command) =>
  groups.some((group) => group?.hooks?.some((hook) => hook?.command === command));

/**
 * @param {object} settings parsed settings.json, not modified
 * @param {{event: string, matcher: string, timeout: number, command: string}[]} wanted
 * @returns {{settings: object, added: {event: string, command: string, matcher: string, timeout: number}[]}}
 */
export function addHooks(settings, wanted) {
  const next = structuredClone(settings);
  const added = [];
  for (const { event, matcher, timeout, command } of wanted) {
    next.hooks ??= {};
    next.hooks[event] ??= [];
    if (hasCommand(next.hooks[event], command)) continue;
    next.hooks[event].push({ matcher, hooks: [{ type: 'command', command, timeout }] });
    added.push({ event, command, matcher, timeout });
  }
  return { settings: next, added };
}

/**
 * Moves one recorded entry to the wanted matcher and timeout, where the file still holds what
 * the installer wrote. Changes `settings` in place.
 */
function updateEntry(settings, entry, wanted) {
  const groups = (settings.hooks?.[entry.event] ?? []).filter((group) => hasCommand([group], entry.command));
  const group = groups.find((candidate) => candidate.matcher === entry.matcher) ?? groups[0];
  if (!group) return { entry, isChanged: false };
  const hook = group.hooks.find((candidate) => candidate?.command === entry.command);
  const isOurs = (key, current) => entry[key] !== undefined && current === entry[key] && current !== wanted[key];
  // A matcher covers its whole group, so it is changed only when nothing else shares the group
  const hasNewMatcher = group.hooks.length === 1 && isOurs('matcher', group.matcher);
  const hasNewTimeout = isOurs('timeout', hook.timeout);
  if (hasNewMatcher) group.matcher = wanted.matcher;
  if (hasNewTimeout) hook.timeout = wanted.timeout;
  const record = (key, current) => (current === wanted[key] ? wanted[key] : entry[key]);
  return {
    entry: { ...entry, matcher: record('matcher', group.matcher), timeout: record('timeout', hook.timeout) },
    isChanged: hasNewMatcher || hasNewTimeout,
  };
}

/**
 * @param {object} settings parsed settings.json, not modified
 * @param {{event: string, command: string, matcher?: string, timeout?: number}[]} recorded lock entries
 * @param {{event: string, matcher: string, timeout: number, command: string}[]} wanted
 * @returns {{settings: object, recorded: object[], updated: object[]}} the new settings, the lock
 *   entries to keep, and the wanted hooks whose matcher or timeout changed
 */
export function updateHooks(settings, recorded, wanted) {
  const next = structuredClone(settings);
  const updated = [];
  const entries = recorded.map((entry) => {
    const target = wanted.find((hook) => hook.event === entry.event && hook.command === entry.command);
    if (!target) return entry;
    const result = updateEntry(next, entry, target);
    if (result.isChanged) updated.push(target);
    return result.entry;
  });
  return { settings: next, recorded: entries, updated };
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

/** @returns {boolean} whether any event runs the command */
export const isCommandUsed = (settings, command) =>
  Object.values(settings.hooks ?? {}).some((groups) => hasCommand(groups, command));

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
