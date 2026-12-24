#!/usr/bin/env node
// ForgeKit — factory approval guard
// Event: PreToolUse(Bash|PowerShell|Write|Edit)
// Makes Claude Code ask the person before the software factory's decisions that belong to them:
//   1. `factory.mjs approve` and `factory.mjs configure`
//   2. direct edits of docs/factory/project.json and docs/factory/board.json
// The decision goes through permissionDecision, so the exit code is always 0.
// It stops mistakes, not an agent that hides a command on purpose.

const PERSONS_COMMANDS = new Map([
  ['approve', 'Approve this factory job? Only you can decide that.'],
  ['configure', 'Change the settings of the factory? They decide what it may test, push and merge.'],
]);
const SETTINGS_FILE = /(^|\/)docs\/factory\/(project|board)\.json$/i;
const AFTER_SCRIPT = /factory\.mjs["']?\s([\s\S]*)$/;
const QUOTED = /'[^']*'|"(?:\\.|[^"\\])*"/g;

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

/** The words after the script's name. Quoted text with a space in it is a note or a title, so it is left out. */
function wordsAfterScript(command) {
  const rest = command.match(AFTER_SCRIPT)?.[1] ?? '';
  return rest
    .replace(QUOTED, (text) => (/\s/.test(text) ? ' ' : text.slice(1, -1)))
    .split(/[\s;&|()]+/)
    .filter(Boolean);
}

function questionForCommand(command) {
  const words = wordsAfterScript(command);
  const known = words.find((word) => PERSONS_COMMANDS.has(word));
  if (known) return PERSONS_COMMANDS.get(known);
  return /[$`]/.test(words[0] ?? '') ? 'This factory command is hidden in a variable. Run it?' : null;
}

/** @returns {string|null} what to ask the person, or null when the call needs no question */
function questionFor({ tool_input: input } = {}) {
  if (typeof input?.command === 'string') return questionForCommand(input.command);
  const path = typeof input?.file_path === 'string' ? input.file_path.replaceAll('\\', '/') : '';
  const question = 'Edit the state of the factory by hand? Only its script should change this file.';
  return SETTINGS_FILE.test(path) ? question : null;
}

function parse(text) {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {}; // unparseable input is not a factory command
  }
}

const question = questionFor(parse(await readStdin()));
if (question) {
  const decision = { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: question };
  console.log(JSON.stringify({ hookSpecificOutput: decision }));
}
