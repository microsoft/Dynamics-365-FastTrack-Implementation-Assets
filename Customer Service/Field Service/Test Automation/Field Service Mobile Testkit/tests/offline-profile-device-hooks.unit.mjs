import assert from 'node:assert/strict';
import {
  createDedicatedIdentityProfileSwitcher,
  createOfflineProfileDeviceHooks,
  createUserAssignmentProfileSwitcher,
} from '../src/lib/benchmarking/offline-profile-device-hooks.mjs';

const assignments = [];
let assigned = 'prod-id';
const switcher = createUserAssignmentProfileSwitcher({
  dataverse: { orgUrl: 'https://example.crm.dynamics.com' },
  userId: 'user-1',
  getUserOfflineProfile: async () => ({ profile: { id: assigned } }),
  setUserOfflineProfile: async ({ profileId }) => {
    assigned = profileId;
    assignments.push(profileId);
  },
});

assert.deepEqual(await switcher.select({ id: 'control-id', label: 'control' }), { changed: true });
assert.deepEqual(await switcher.select({ id: 'control-id', label: 'control' }), { changed: false });
await switcher.select({ id: 'candidate-id', label: 'candidate' });
assert.deepEqual(await switcher.restore(), { restored: true, profileId: 'prod-id' });
assert.deepEqual(assignments, ['control-id', 'candidate-id', 'prod-id']);

const missingProfile = createUserAssignmentProfileSwitcher({
  dataverse: {},
  userId: 'user-2',
  getUserOfflineProfile: async () => ({ profile: null }),
  setUserOfflineProfile: async () => {},
});
await assert.rejects(() => missingProfile.select({ id: 'x' }), /no offline profile to restore/);

const activated = [];
const dedicated = createDedicatedIdentityProfileSwitcher({
  identities: { baseline: { label: 'user-a' }, candidate: { label: 'user-b' } },
  activate: async (identity) => activated.push(identity.label),
});
await dedicated.select({ role: 'candidate' });
assert.deepEqual(activated, ['user-b']);
await assert.rejects(() => dedicated.select({ role: 'other' }), /No identity mapped/);

const calls = [];
const hooks = createOfflineProfileDeviceHooks({
  device: {},
  switcher,
  deepLink: { orgUrl: 'org', appId: 'app', tenantId: 'tenant' },
  dataFixture: { fingerprint: async () => 'fixture-v1', targetRecord: { id: 'rec' } },
  checkForUpdates: async ({ syncType }) => {
    calls.push(`check:${syncType}`);
    return { route: 'check-for-updates' };
  },
  applyServerChange: async ({ syncType }) => calls.push(`change:${syncType}`),
  deps: {
    waitForSyncIdle: async () => ({ ok: true, elapsedMs: 5 }),
    triggerSyncViaDeepLink: (_device, args) => {
      calls.push(`deeplink:${args.record?.id ?? 'none'}`);
      return { route: 'deep-link' };
    },
    triggerInitialSync: () => {
      calls.push('initial-clean');
      return { route: 'clean' };
    },
  },
});

assert.deepEqual(await hooks.captureMatchedContext(), {
  user: 'user-1',
  network: 'unshaped',
  dataState: 'fixture-v1',
});
await hooks.prepareMeasurement({ syncType: 'delta' });
await hooks.triggerSync({ syncType: 'initial' });
await hooks.triggerSync({ syncType: 'grid' });
await hooks.triggerSync({ syncType: 'single-record' });
assert.deepEqual(calls, ['change:delta', 'deeplink:none', 'check:grid', 'deeplink:rec']);
assert.equal(await hooks.readHydratedRecords({ syncType: 'grid' }), null);
assert.deepEqual(await hooks.readSyncErrors({ syncType: 'grid' }), []);

const noChange = createOfflineProfileDeviceHooks({
  device: {},
  switcher,
  deepLink: {},
  dataFixture: { fingerprint: async () => 'x' },
  deps: { waitForSyncIdle: async () => ({}) },
});
await assert.rejects(() => noChange.prepareMeasurement({ syncType: 'delta' }), /applyServerChange is required/);

const lifecycle = [];
const appHooks = createOfflineProfileDeviceHooks({
  device: {},
  app: {
    terminate: async () => lifecycle.push('terminate'),
    launch: async () => { lifecycle.push('launch'); return { ok: true }; },
  },
  switcher,
  deepLink: {},
  dataFixture: { fingerprint: async () => 'x' },
});
await appHooks.selectProfile({ id: 'candidate-id', label: 'candidate' });
assert.deepEqual(lifecycle, ['terminate', 'launch']);

const failedLaunch = createOfflineProfileDeviceHooks({
  device: {},
  app: { terminate: async () => {}, launch: async () => ({ ok: false, reason: 'app-webview-reacquire-timeout' }) },
  switcher,
  deepLink: {},
  dataFixture: { fingerprint: async () => 'x' },
});
await assert.rejects(() => failedLaunch.selectProfile({ id: 'control-id', label: 'control' }), /relaunch after profile switch failed/);

const neverStarts = createOfflineProfileDeviceHooks({
  device: {},
  switcher,
  deepLink: {},
  dataFixture: { fingerprint: async () => 'x' },
  syncStartTimeoutMs: 600,
  deps: { isSyncNotificationPresent: () => false, waitForSyncIdle: async () => ({ ok: true }) },
});
await assert.rejects(() => neverStarts.waitForSyncCompletion(), /No sync started/);

let probes = 0;
const starts = createOfflineProfileDeviceHooks({
  device: {},
  switcher,
  deepLink: {},
  dataFixture: { fingerprint: async () => 'x' },
  syncStartTimeoutMs: 5_000,
  deps: { isSyncNotificationPresent: () => ++probes > 1, waitForSyncIdle: async () => ({ ok: true, elapsedMs: 9 }) },
});
assert.deepEqual(await starts.waitForSyncCompletion(), { ok: true, elapsedMs: 9 });

let triggers = 0;
let retryProbes = 0;
const retried = createOfflineProfileDeviceHooks({
  device: {},
  switcher,
  deepLink: {},
  dataFixture: { fingerprint: async () => 'x' },
  syncStartTimeoutMs: 600,
  deps: {
    triggerSyncViaDeepLink: () => { triggers += 1; },
    isSyncNotificationPresent: () => triggers >= 2 && ++retryProbes > 0,
    waitForSyncIdle: async () => ({ ok: true, elapsedMs: 3 }),
  },
});
await retried.triggerSync({ syncType: 'initial' });
assert.deepEqual(await retried.waitForSyncCompletion(), { ok: true, elapsedMs: 3 });
assert.equal(triggers, 2, 'a dropped trigger is re-sent once');

console.log('offline-profile-device-hooks unit checks passed');
