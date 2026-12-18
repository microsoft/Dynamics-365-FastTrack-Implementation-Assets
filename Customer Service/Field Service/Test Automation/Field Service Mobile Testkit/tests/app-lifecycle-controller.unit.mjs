import assert from 'node:assert/strict';
import { AppLifecycleController } from '../src/lib/index.mjs';

let backgrounded = false;
const controller = new AppLifecycleController({
  device: {
    pkg: 'com.example.fsm',
    async backgroundApp() {
      backgrounded = true;
    },
    readInteractiveState() {
      return {
        wakefulness: 'Awake',
        locked: false,
        focus: 'Window{launcher}',
      };
    },
  },
});

const result = await controller.background();
assert.equal(backgrounded, true);
assert.equal(result.ok, true);
assert.equal(result.state, 'backgrounded');

console.log('app lifecycle controller unit checks passed');

const reconfigureCalls = [];
let socketUp = false;
const reconfiguring = new AppLifecycleController({
  device: {
    async reconfigureApp() {
      reconfigureCalls.push('reconfigure');
      return { ok: true, events: ['reconfigure'] };
    },
    hasWebViewSocket() {
      return socketUp;
    },
    async configureAppSettings() {
      reconfigureCalls.push('restore');
      socketUp = true;
      return { ok: true };
    },
  },
});
const reconfigured = await reconfiguring.reconfigure();
assert.equal(reconfigured.ok, true);
assert.equal(reconfigured.state, 'reconfigured');
assert.deepEqual(reconfigureCalls, ['reconfigure', 'restore']);

const failing = new AppLifecycleController({
  device: { async reconfigureApp() { return { ok: false, reason: 'reconfigure-unavailable' }; } },
});
const failed = await failing.reconfigure();
assert.equal(failed.ok, false);

let appliedSettings = null;
const settingsController = new AppLifecycleController({
  device: {
    async configureAppSettings(settings) {
      appliedSettings = settings;
      return { ok: true, changed: { optimizeImages: true } };
    },
  },
});
const applied = await settingsController.configureSettings({ optimizeImages: false, showNonProduction: true });
assert.equal(applied.ok, true);
assert.deepEqual(appliedSettings, { optimizeImages: false, showNonProduction: true });
assert.equal((await new AppLifecycleController({ device: {} }).configureSettings({})).ok, false);

let reacquireAttempts = 0;
let recoveryCalls = 0;
const recoveringController = new AppLifecycleController({
  device: {
    async launchApp() {},
    hasWebViewSocket() {
      return recoveryCalls > 0;
    },
    async configureAppSettings() {
      recoveryCalls += 1;
      return { ok: true };
    },
  },
  reacquire: async () => {
    reacquireAttempts += 1;
    if (recoveryCalls === 0) throw new Error('No WebView socket');
    return {
      isClosed: () => false,
      title: async () => 'FSM',
    };
  },
});
const originalNow = Date.now;
let clock = 0;
Date.now = () => (clock += 5_000);
try {
  const recovered = await recoveringController.launch({ timeoutMs: 60_000, pollMs: 0 });
  assert.equal(recovered.ok, true);
  assert.equal(recoveryCalls, 1);
  assert.ok(reacquireAttempts >= 2);
  assert.equal(recovered.remoteDebugRecovery.ok, true);
} finally {
  Date.now = originalNow;
}
