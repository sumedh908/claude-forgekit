import { it } from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../src/server.mjs';
it('answers the root', () => assert.equal(route('/').code, 200));
it('answers health', () => assert.deepEqual(route('/health').body, { status: 'ok' }));
