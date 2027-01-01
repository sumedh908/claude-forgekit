import { it } from 'node:test';
import assert from 'node:assert/strict';
import { onOrderPaid } from '../src/on-order-paid.mjs';
it('adds one point per full euro', async () => {
  const calls = [];
  await onOrderPaid({ query: async (...args) => calls.push(args) }, { userId: 7, total: 1250 });
  assert.deepEqual(calls[0][1], [12, 7]);
});
it('refuses a negative total', () => assert.rejects(onOrderPaid({}, { userId: 7, total: -1 }), RangeError));
