import assert from 'node:assert/strict';
import { humanThinkMs, waitForHumanThinkTime } from '../src/lib/core/human-interaction.mjs';

assert.equal(humanThinkMs(), 250);
assert.equal(humanThinkMs('0'), 0);
assert.equal(humanThinkMs('375.4'), 375);
assert.equal(humanThinkMs('-100'), 0);
assert.equal(humanThinkMs('5000'), 2_000);
assert.equal(humanThinkMs('invalid'), 250);

const waits = [];
await waitForHumanThinkTime({
  waitForTimeout: async (ms) => waits.push(ms),
}, 325);
await waitForHumanThinkTime({
  waitForTimeout: async (ms) => waits.push(ms),
}, 0);
assert.deepEqual(waits, [325]);

console.log('human interaction pacing unit checks passed');
