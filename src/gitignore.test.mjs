import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isGeneratedIgnore, withIgnoreEntries } from './gitignore.mjs';

const GENERATED = '# Added by claude-forgekit\n/forgekit-backup/\n/logs/\n/settings.local.json\n';

describe('withIgnoreEntries', () => {
  const cases = [
    ['creates the whole file when there is none', null, GENERATED],
    ['fills an empty file', '', '/forgekit-backup/\n/logs/\n/settings.local.json\n'],
    ['appends only what is missing', 'logs/\n', 'logs/\n/forgekit-backup/\n/settings.local.json\n'],
    ['starts a new line when the last one is open', 'a\n/logs\n/forgekit-backup', 'a\n/logs\n/forgekit-backup\n/settings.local.json\n'],
    ['keeps CRLF line endings', '/logs/\r\n/forgekit-backup/\r\n', '/logs/\r\n/forgekit-backup/\r\n/settings.local.json\r\n'],
    ['returns null when nothing is missing', GENERATED, null],
    ['leaves a negated entry alone', '!logs/\nforgekit-backup/\nsettings.local.json\n', null],
  ];

  for (const [name, current, expected] of cases) {
    it(name, () => {
      assert.equal(withIgnoreEntries(current === null ? null : Buffer.from(current)), expected);
    });
  }
});

describe('isGeneratedIgnore', () => {
  it('accepts the generated file with CRLF line endings', () => {
    assert.equal(isGeneratedIgnore(Buffer.from(GENERATED.replaceAll('\n', '\r\n'))), true);
  });

  it('rejects a file with an added line', () => {
    assert.equal(isGeneratedIgnore(Buffer.from(`${GENERATED}mine\n`)), false);
  });
});
