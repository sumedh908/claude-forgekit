import { it } from 'node:test';
import assert from 'node:assert/strict';
import { findOrder } from '../src/order-repository.mjs';
it('findOrder binds the id', () => {
  const calls = [];
  findOrder({ query: (...args) => calls.push(args) }, 7);
  assert.deepEqual(calls[0][1], [7]);
});
