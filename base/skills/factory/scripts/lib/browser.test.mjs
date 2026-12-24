import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openBrowser } from './browser.mjs';

const URL = 'http://127.0.0.1:4780/';

/** Stands in for `spawn`: records the call and emits one event. */
function fakeStart(event, ...details) {
  const calls = [];
  const start = (file, args, options) => {
    calls.push({ file, args, options });
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    setImmediate(() => child.emit(event, ...details));
    return child;
  };
  return { calls, start };
}

describe('openBrowser', () => {
  for (const [platform, file, args] of [
    ['win32', 'rundll32', ['url.dll,FileProtocolHandler', URL]],
    ['darwin', 'open', [URL]],
    ['linux', 'xdg-open', [URL]],
  ]) {
    it(`starts ${file} without a shell on ${platform}`, async () => {
      const { calls, start } = fakeStart('spawn');

      assert.equal(await openBrowser(URL, { platform, start }), true);
      assert.deepEqual([calls[0].file, calls[0].args], [file, args]);
      assert.equal(calls[0].options.shell, undefined);
    });
  }

  it('returns false when the program is missing', async () => {
    const { start } = fakeStart('error', new Error('spawn xdg-open ENOENT'));

    assert.equal(await openBrowser(URL, { platform: 'linux', start }), false);
  });
});
