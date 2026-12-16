import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const DOCS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(DOCS_DIR);
const BASE = join(ROOT, 'base');

const STALE = 'changed since the snapshot; update its record in asset-inventory.json';
const readText = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const readJson = (name) => JSON.parse(readFileSync(join(DOCS_DIR, name), 'utf8'));
const countLines = (text) => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0));
const toPosix = (path) => path.split('\\').join('/');

const schema = readJson('asset-inventory.schema.json');
const inventory = readJson('asset-inventory.json');
const report = readText(join(DOCS_DIR, 'asset-inventory.md'));
const assets = inventory.assets;

// ---------- minimal JSON Schema validator (the subset the schema uses) ----------

function typeMatches(value, type) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  return typeof value === type;
}

function resolveRef(ref) {
  if (!ref.startsWith('#/')) throw new Error(`unsupported $ref ${ref}`);
  return ref.slice(2).split('/').reduce((node, key) => node[key], schema);
}

/** Returns a list of error strings; empty when `value` satisfies `node`. */
function validate(value, node, at = '$') {
  if (node.$ref) return validate(value, resolveRef(node.$ref), at);
  const errors = [];
  if (node.oneOf) {
    const passing = node.oneOf.filter((option) => validate(value, option, at).length === 0);
    if (passing.length !== 1) errors.push(`${at}: matches ${passing.length} oneOf branches`);
  }
  if (node.type) {
    const types = Array.isArray(node.type) ? node.type : [node.type];
    if (!types.some((type) => typeMatches(value, type))) return [`${at}: expected ${types.join('|')}`];
  }
  if ('const' in node && value !== node.const) errors.push(`${at}: expected ${JSON.stringify(node.const)}`);
  if (node.enum && !node.enum.includes(value)) errors.push(`${at}: ${JSON.stringify(value)} not in enum`);
  if (typeof value === 'string') {
    if (node.pattern && !new RegExp(node.pattern).test(value)) errors.push(`${at}: does not match ${node.pattern}`);
    if (node.minLength !== undefined && value.length < node.minLength) errors.push(`${at}: shorter than ${node.minLength}`);
    if (node.maxLength !== undefined && value.length > node.maxLength) errors.push(`${at}: longer than ${node.maxLength}`);
  }
  if (typeof value === 'number' && node.minimum !== undefined && value < node.minimum) {
    errors.push(`${at}: below ${node.minimum}`);
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) errors.push(`${at}: fewer than ${node.minItems} items`);
    if (node.items) value.forEach((item, i) => errors.push(...validate(item, node.items, `${at}[${i}]`)));
  }
  if (typeMatches(value, 'object')) {
    for (const key of node.required ?? []) if (!(key in value)) errors.push(`${at}: missing ${key}`);
    for (const [key, child] of Object.entries(value)) {
      const propertySchema = node.properties?.[key];
      if (propertySchema) errors.push(...validate(child, propertySchema, `${at}.${key}`));
      else if (node.additionalProperties === false) errors.push(`${at}: unexpected property ${key}`);
    }
  }
  return errors;
}

// ---------- disk helpers ----------

function walkFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walkFiles(path) : [path];
  });
}

const markdownIn = (dir) =>
  readdirSync(join(BASE, dir))
    .filter((file) => file.endsWith('.md'))
    .map((file) => join(BASE, dir, file));

function assetFilesOnDisk() {
  return [...walkFiles(join(BASE, 'skills')), ...markdownIn('agents'), ...markdownIn('commands'), ...markdownIn('rules/claude')]
    .map((path) => toPosix(relative(ROOT, path)))
    .sort();
}

function frontmatterKeys(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return new Set();
  const end = lines.indexOf('---', 1);
  return new Set(lines.slice(1, end).map((line) => /^([A-Za-z][\w-]*):/.exec(line)?.[1]).filter(Boolean));
}

const SECRET_PATTERNS = [
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /sk-[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /xox[abposr]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(api[_-]?key|secret|password|passwd|token)\b\s*[:=]\s*['"][^'"\s[\]]{8,}['"]/i,
];

// ---------- tests ----------

describe('asset inventory schema', () => {
  it('accepts asset-inventory.json', () => {
    assert.deepEqual(validate(inventory, schema), []);
  });

  it('rejects a missing field, a bad enum value and a path that leaves base/', () => {
    const { rating: _dropped, ...withoutRating } = assets[0];
    const broken = {
      ...inventory,
      assets: [withoutRating, { ...assets[1], type: 'plugin' }, { ...assets[2], dependencies: ['base/../outside.md'] }],
    };
    const errors = validate(broken, schema);
    assert.ok(errors.some((error) => error.includes('missing rating')));
    assert.ok(errors.some((error) => error.includes('not in enum')));
    assert.ok(errors.some((error) => error.includes('dependencies[0]: does not match')));
  });
});

describe('asset inventory coverage', () => {
  it('lists every asset file on disk exactly once and nothing else', () => {
    const paths = assets.map((asset) => asset.path);
    assert.equal(new Set(paths).size, paths.length, 'duplicate path');
    assert.deepEqual([...paths].sort(), assetFilesOnDisk());
  });

  it('types each record by its location', () => {
    for (const { path, type } of assets) {
      let expected = 'rule';
      if (path.startsWith('base/skills/')) expected = path.endsWith('/SKILL.md') ? 'skill' : 'skill-support';
      else if (path.startsWith('base/agents/')) expected = 'agent';
      else if (path.startsWith('base/commands/')) expected = 'command';
      assert.equal(type, expected, path);
    }
  });

  it('points every dependency at a file that exists', () => {
    for (const { path, dependencies } of assets) {
      for (const dependency of dependencies) assert.ok(existsSync(join(ROOT, dependency)), `${path} -> ${dependency}`);
    }
  });
});

describe('asset inventory values come from disk', () => {
  it('records sizes that match the files with LF line endings', () => {
    for (const { path, sizeBytes, sizeLines } of assets) {
      const text = readText(join(ROOT, path));
      assert.equal(sizeBytes, Buffer.byteLength(text, 'utf8'), `${path} bytes ${STALE}`);
      assert.equal(sizeLines, countLines(text), `${path} lines ${STALE}`);
    }
  });

  it('uses null exactly when the frontmatter key is absent', () => {
    for (const { path, description, tools } of assets) {
      const keys = frontmatterKeys(readText(join(ROOT, path)));
      assert.equal(description === null, !keys.has('description'), `${path} description`);
      assert.equal(tools === null, !keys.has('tools') && !keys.has('allowed-tools'), `${path} tools`);
    }
  });

  it('puts every flag on a real line and quotes that line', () => {
    for (const { path, sizeLines, flags } of assets) {
      const lines = readText(join(ROOT, path)).split('\n');
      for (const flag of flags) {
        assert.ok(flag.line >= 1 && flag.line <= sizeLines, `${path}:${flag.line} out of range`);
        if (flag.category === 'secret') continue;
        const quoted = flag.excerpt.replace(/\.\.\.$/, '');
        const line = lines[flag.line - 1].trim().replace(/\s+/g, ' ');
        assert.ok(line.startsWith(quoted), `${path}:${flag.line} excerpt does not match the line; ${STALE}`);
      }
    }
  });
});

describe('asset inventory proposed names', () => {
  it('gives every asset a unique forgekit: name', () => {
    const names = assets.map((asset) => asset.proposedName);
    assert.equal(new Set(names).size, names.length, 'duplicate proposedName');
    for (const name of names) assert.ok(name.startsWith('forgekit:'), name);
  });

  it('lists every old and new name in the report name map', () => {
    const mapSection = report.split('## Old-to-new name map')[1].split('\n## ')[0];
    for (const { path, proposedName } of assets) {
      assert.ok(mapSection.includes(`\`${proposedName}\``), `${proposedName} missing from map`);
      assert.ok(mapSection.includes(path), `${path} missing from map`);
    }
  });
});

describe('asset inventory secrets', () => {
  it('contains no secret value in any new file', () => {
    const newFiles = ['asset-inventory.md', 'asset-inventory.json', 'asset-inventory.schema.json', 'asset-inventory.test.mjs'];
    for (const file of newFiles) {
      const text = readText(join(DOCS_DIR, file));
      for (const pattern of SECRET_PATTERNS) assert.doesNotMatch(text, pattern, `${file} matches ${pattern}`);
    }
  });

  it('redacts the excerpt of every secret flag', () => {
    const secretFlags = assets.flatMap((asset) => asset.flags.filter((flag) => flag.category === 'secret'));
    for (const flag of secretFlags) assert.match(flag.excerpt, /\[REDACTED\]/);
  });

  it('has a Security findings section that reports the result', () => {
    const section = report.split('### Security findings')[1]?.split('\n#')[0];
    assert.ok(section, 'missing Security findings section');
    const secretCount = assets.flatMap((asset) => asset.flags).filter((flag) => flag.category === 'secret').length;
    if (secretCount === 0) assert.match(section, /none found/i);
  });
});

describe('asset inventory report', () => {
  it('has the required sections in order, ending with Ready for Job 2', () => {
    const headings = report.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3).trim());
    assert.deepEqual(headings, [
      'Schema',
      'Summary',
      'Per-asset findings',
      'Duplicates and overlaps',
      'Old-to-new name map',
      'Missing or unreadable paths',
      'Open questions for the user',
      'Ready for Job 2',
    ]);
  });

  it('mentions every asset path in the summary table', () => {
    const summary = report.split('## Summary')[1].split('\n## ')[0];
    for (const { path } of assets) assert.ok(summary.includes(`\`${path}\``), `${path} missing from summary`);
  });
});
