import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest, nameOf, typeOf, validateManifest } from './manifest.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = join(ROOT, 'base');
const manifest = await loadManifest(join(ROOT, 'manifest.json'));
const components = Object.entries(manifest.components);

// Names Claude Code already uses, from https://code.claude.com/docs/en/commands
const BUILT_INS = `access add-dir advisor agents artifacts autocompact autofix-pr background bg batch
branch btw bug cd changelog chrome claude-api clear reset new code-review review color compact config
settings context copy cost dataviz debug deep-research design desktop diff doctor checkup effort exit
quit export fast feedback focus fork goal heapdump help hooks ide import init insights keybindings
login logout loop mcp memory mobile model permissions plan plugin powerup pr-comments privacy-settings
project radio recap reload-plugins reload-skills remote-control rc remote-env rename restart update
resume continue rewind checkpoint undo run sandbox schedule routines security-review ship simplify
skills stats status statusline steward stickers stop subtask tags tasks team-onboarding teleport
terminal-setup theme tui ultraplan ultrareview update-config upgrade usage verify vim voice web-setup
whiteboard workflows explore plan general-purpose claude claude-code-guide statusline-setup`.split(/\s+/);

const MODEL_PIN = /^model: claude-(opus|sonnet|haiku|fable)-\d+-\d+\r?$/m;
const EFFORT_PIN = /^effort: (low|medium|high|xhigh|max)\r?$/m;

async function filesUnder(dir) {
  const entries = await readdir(join(BASE, dir), { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith('.test.mjs'))
    .map((entry) => join(entry.parentPath, entry.name).slice(BASE.length + 1).replaceAll('\\', '/'));
}

const isCovered = (file) =>
  components.some(([, { path }]) => file === path || file.startsWith(`${path}/`));

async function textOf(path) {
  const files = path.includes('.') ? [path] : await filesUnder(path);
  const contents = await Promise.all(files.map((file) => readFile(join(BASE, file), 'utf8')));
  return contents.join('\n');
}

function closureOf(id, seen = new Set()) {
  if (seen.has(id)) return seen;
  seen.add(id);
  for (const next of manifest.components[id].requires ?? []) closureOf(next, seen);
  return seen;
}

describe('manifest.json', () => {
  it('lists every file under base/', async () => {
    const missing = (await filesUnder('.')).filter((file) => !isCovered(file));
    assert.deepStrictEqual(missing, []);
  });

  it('only lists paths that exist', async () => {
    await Promise.all(components.map(([, { path }]) => textOf(path)));
  });

  it('uses no name that Claude Code already uses', () => {
    const clashes = components
      .filter(([id]) => ['skill', 'agent', 'command'].includes(typeOf(id)))
      .filter(([id]) => BUILT_INS.includes(nameOf(id).toLowerCase()));
    assert.deepStrictEqual(clashes, []);
  });

  it('declares every shared file and memory guard that a component refers to', async () => {
    const undeclared = [];
    for (const [id, { path }] of components) {
      const text = await textOf(path);
      const referred = [...text.matchAll(/shared\/([a-z0-9-]+)\.md/g)].map((m) => `shared:${m[1]}`);
      if (/hooks\/validate-memory-write\.mjs/.test(text) && typeOf(id) === 'agent') {
        referred.push('hook:validate-memory-write');
      }
      const closure = closureOf(id);
      undeclared.push(...referred.filter((ref) => !closure.has(ref)).map((ref) => `${id} -> ${ref}`));
    }
    assert.deepStrictEqual(undeclared, []);
  });

  it('pins a full model ID and a valid effort for every agent', async () => {
    const agents = components.filter(([id]) => typeOf(id) === 'agent');
    const texts = await Promise.all(agents.map(([, { path }]) => textOf(path)));
    const unpinned = agents.map(([id]) => id).filter((_, index) => {
      const [, frontmatter = ''] = texts[index].split(/^---\r?$/m);
      return !MODEL_PIN.test(frontmatter) || !EFFORT_PIN.test(frontmatter);
    });
    assert.deepStrictEqual(unpinned, []);
  });
});

describe('validateManifest', () => {
  const withComponent = (id, component) => ({ schemaVersion: 1, components: { [id]: component } });

  for (const [label, id, component] of [
    ['a path that climbs out of base', 'agent:x', { path: 'agents/../../x.md' }],
    ['an absolute path', 'agent:x', { path: '/etc/passwd' }],
    ['an unknown type', 'plugin:x', { path: 'agents/x.md' }],
    ['an unknown dependency', 'agent:x', { path: 'agents/x.md', requires: ['agent:y'] }],
    ['an unknown hook event', 'hook:x', { path: 'hooks/x.mjs', register: { event: 'Stop' } }],
  ]) {
    it(`rejects ${label}`, () => {
      assert.throws(() => validateManifest(withComponent(id, component)), Error);
    });
  }
});
