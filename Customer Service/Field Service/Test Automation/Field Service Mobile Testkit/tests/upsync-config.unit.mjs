import assert from 'node:assert/strict';
import {
  hostLocalDayTag,
  normalizeUpsyncMatrix,
  UPSYNC_CONDITIONS,
  UPSYNC_MODES,
} from './lib/upsync-config.mjs';

const smoke = normalizeUpsyncMatrix();
assert.deepEqual(smoke.modes, ['plain']);
assert.deepEqual(smoke.conditions, ['good']);
assert.equal(smoke.reps, 1);

const full = normalizeUpsyncMatrix({ preset: 'full' });
assert.deepEqual(full.modes, UPSYNC_MODES);
assert.deepEqual(full.conditions, UPSYNC_CONDITIONS);
assert.equal(full.reps, 3);

const custom = normalizeUpsyncMatrix({
  preset: 'smoke',
  modes: 'inject,plain,inject',
  conditions: 'offline,good',
  reps: '2',
  timeoutMinutes: '45',
});
assert.deepEqual(custom.modes, ['inject', 'plain']);
assert.deepEqual(custom.conditions, ['offline', 'good']);
assert.equal(custom.reps, 2);
assert.equal(custom.timeoutMinutes, 45);

assert.throws(
  () => normalizeUpsyncMatrix({ conditions: 'good,edge' }),
  /Unknown upsync condition: edge/,
);
assert.throws(
  () => normalizeUpsyncMatrix({ modes: 'plain,magic' }),
  /Unknown upsync mode: magic/,
);
assert.equal(hostLocalDayTag({
  getFullYear: () => 2026,
  getMonth: () => 8,
  getDate: () => 15,
}), '20260915');

console.log('upsync config unit checks passed');
