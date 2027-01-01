import { it } from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../src/server.mjs';
it('answers the root', () => assert.equal(route('/').code, 200));
