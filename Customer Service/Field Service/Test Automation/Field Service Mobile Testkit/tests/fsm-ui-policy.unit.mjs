import assert from 'node:assert/strict';
import {
  DEFAULT_FSM_UI_POLICY,
  FsmUiPolicyMonitor,
  normalizeFsmUiPolicy,
} from '../src/lib/index.mjs';

assert.deepEqual(normalizeFsmUiPolicy(), {
  notifications: {
    mode: 'auto-dismiss',
    types: [...DEFAULT_FSM_UI_POLICY.notifications.types],
  },
  scriptErrors: 'fail',
});
assert.ok(DEFAULT_FSM_UI_POLICY.notifications.types.includes('data-refresh'));

assert.deepEqual(
  normalizeFsmUiPolicy({
    notifications: {
      mode: 'preserve',
      types: ['offline-ready'],
    },
    scriptErrors: 'wait',
  }),
  {
    notifications: {
      mode: 'preserve',
      types: ['offline-ready'],
    },
    scriptErrors: 'wait',
  },
);

assert.throws(
  () => normalizeFsmUiPolicy({ scriptErrors: 'sometimes' }),
  /Unsupported FSM script-error mode/,
);

assert.throws(
  () => normalizeFsmUiPolicy({ notifications: { mode: 'click-everything' } }),
  /Unsupported FSM notification mode/,
);

const scoped = new FsmUiPolicyMonitor({ page: null });
await scoped.allowScriptErrors(async () => {
  assert.equal(scoped.allowScriptErrorDepth, 1);
  scoped.events.push({ kind: 'script-error', expected: true });
});
assert.equal(scoped.allowScriptErrorDepth, 0);
assert.doesNotThrow(() => scoped.assertSatisfied());
scoped.events.push({ kind: 'script-error', expected: false, title: 'Script Error' });
assert.throws(() => scoped.assertSatisfied(), /FSM script error detected/);

console.log('FSM UI policy unit checks passed');
