import { hashOf } from './fs-safe.mjs';

export const IGNORE_PATH = '.claude/.gitignore';

/** Local files below `.claude/` that should not be committed. */
export const LOCAL_PATHS = Object.freeze(['forgekit-backup/', 'logs/', 'settings.local.json']);

const HEADER = '# Added by claude-forgekit';
const toPattern = (path) => `/${path}`;
const GENERATED = `${[HEADER, ...LOCAL_PATHS.map(toPattern)].join('\n')}\n`;

/** A line without what does not change which path it is about: `!`, outer slashes, trailing spaces. */
const bare = (line) => line.trimEnd().replace(/^!?\/?/, '').replace(/\/$/, '');

/**
 * Adds the entries a `.gitignore` lacks, keeping what is there. A negated entry counts as
 * present, so that choice is not overridden.
 * @param {Buffer|null} current content of the file, or null when there is none
 * @returns {string|null} the new content, or null when nothing is missing
 */
export function withIgnoreEntries(current) {
  if (current === null) return GENERATED;
  const text = current.toString('utf8');
  const present = new Set(text.split('\n').map(bare));
  const missing = LOCAL_PATHS.filter((path) => !present.has(bare(path))).map(toPattern);
  if (!missing.length) return null;
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const separator = !text || text.endsWith('\n') ? '' : newline;
  return `${text}${separator}${missing.join(newline)}${newline}`;
}

/**
 * @param {Buffer} content
 * @returns {boolean} whether this is exactly the file the installer creates, line endings aside
 */
export const isGeneratedIgnore = (content) => hashOf(content) === hashOf(Buffer.from(GENERATED));
