import { createOfflineProfileSyncBenchmarkDriver } from './offline-profile-sync-benchmark.mjs';
import { createOfflineProfileDeviceHooks } from './offline-profile-device-hooks.mjs';

/**
 * Fixture-driven simulation of the whole benchmark loop: fake Dataverse clone
 * requests, fake device, no network or adb. Candidate profiles are simulated
 * as lighter so the report shape and comparison logic can be reviewed safely.
 */
export function createDryRunBenchmarkFixtures({ sourceProfileName = 'Dry-run source profile' } = {}) {
  const ids = { source: 'source-id', copy: 'copy-id', original: 'original-id' };
  const sourceItems = [
    { mobileofflineprofileitemid: 'i1', selectedentitytypecode: 'msdyn_inspection', recordsfilter: '<fetch/>' },
  ];
  let assigned = ids.original;
  let active = null;
  let mutated = false;
  let sequence = 0;
  const log = [];

  const prepare = async (_org, { candidateProfileName, mutation }) => {
    log.push(`clone:${mutation.id}`);
    return {
      status: 'created-verified',
      sourceProfile: { id: ids.source, name: sourceProfileName },
      candidateProfile: { id: ids.copy, name: candidateProfileName, label: candidateProfileName },
      mutation: { id: mutation.id, entity: mutation.entity, description: mutation.description },
      verification: { ok: true, itemCount: sourceItems.length },
    };
  };
  const applyMutation = async (_org, { mutation }) => {
    mutated = true;
    log.push(`mutate:${mutation.id}`);
    return {
      mutation: { id: mutation.id, entity: mutation.entity, description: mutation.description },
      verification: { ok: true, itemCount: sourceItems.length },
    };
  };
  const deleteCopy = async (_org, profileId) => {
    log.push(`delete:${profileId}`);
    return { deleted: true, profileId };
  };
  const deleteStale = async () => [];

  const device = {
    async deviceContext() {
      return {
        serial: 'dry-run', model: 'Simulated', manufacturer: 'Testkit', osVersion: '0',
        app: { version: 'dry-run' }, formFactor: 'phone', storage: { usedKb: 1000 + sequence },
      };
    },
    shell: () => '',
  };

  const switcherCalls = [];
  const switcher = {
    strategy: 'dry-run-swap',
    userKey: 'dry-run-user',
    async select(profile) {
      active = profile.ref;
      assigned = profile.ref;
      switcherCalls.push(`select:${profile.role}`);
      return { changed: true };
    },
    async restore() {
      assigned = ids.original;
      switcherCalls.push('restore');
      return { restored: true, profileId: ids.original };
    },
  };

  const hooks = createOfflineProfileDeviceHooks({
    device,
    switcher,
    deepLink: { orgUrl: 'dry-run.crm.dynamics.com', appId: 'dry-run', tenantId: 'dry-run' },
    dataFixture: { fingerprint: async () => 'dry-run-fixture', targetRecord: { id: 'dry-run-record' } },
    checkForUpdates: async () => ({ route: 'dry-run-check' }),
    applyServerChange: async () => {},
    countHydratedRecords: async () => (mutated ? 80 : 100),
    deps: {
      waitForSyncIdle: async () => ({ ok: true, elapsedMs: mutated ? 600 : 1000 }),
      isSyncNotificationPresent: () => true,
      triggerSyncViaDeepLink: () => ({ route: 'dry-run' }),
      triggerInitialSync: () => ({ route: 'dry-run' }),
    },
  });

  const driver = createOfflineProfileSyncBenchmarkDriver({ ...hooks, device });
  driver.startNetworkBracket = async () => {
    const total = (mutated ? 60 : 100) + ++sequence;
    return {
      async close() {
        return { diff: { buckets: { wifi: { rx: total - 10, tx: 10 }, mobile: { rx: 0, tx: 0 }, other: { rx: 0, tx: 0 } } } };
      },
    };
  };

  return { prepare, applyMutation, deleteCopy, deleteStale, switcher, driver, log, switcherCalls, getAssigned: () => assigned, ids };
}
