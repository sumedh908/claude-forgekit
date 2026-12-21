import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadManifest } from './manifest.mjs';
import { stepChoices } from './resolve.mjs';

const manifest = await loadManifest(fileURLToPath(new URL('../manifest.json', import.meta.url)));

describe('stepChoices', () => {
  it('ticks the agents that the picked skills need and says which', () => {
    const { options, initialValues } = stepChoices(manifest, 'agent', ['skill:db-review'], []);

    assert.deepStrictEqual(initialValues, [
      'agent:db-query-analyzer',
      'agent:db-query-reviewer',
      'agent:db-schema-reviewer',
    ]);
    const analyzer = options.find(({ value }) => value === 'agent:db-query-analyzer');
    assert.equal(analyzer.hint, 'needed by db-review');
  });

  it('ticks the hooks that the picked agents need', () => {
    const { initialValues } = stepChoices(manifest, 'hook', ['agent:architect'], []);

    assert.deepStrictEqual(initialValues, ['hook:validate-memory-write']);
  });

  it('ticks preselected components of that type only', () => {
    const { initialValues } = stepChoices(manifest, 'rule', [], ['rule:go', 'hook:typecheck']);

    assert.deepStrictEqual(initialValues, ['rule:go']);
  });

  it('offers every component of the type', () => {
    const { options } = stepChoices(manifest, 'command', [], []);

    assert.equal(options.length, 6);
  });
});
