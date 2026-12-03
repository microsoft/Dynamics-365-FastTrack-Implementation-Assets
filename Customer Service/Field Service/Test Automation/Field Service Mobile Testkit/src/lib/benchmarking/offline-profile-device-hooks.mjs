import {
  triggerInitialSync as defaultTriggerInitialSync,
  triggerSyncViaDeepLink as defaultTriggerSyncViaDeepLink,
  waitForSyncIdle as defaultWaitForSyncIdle,
  isSyncNotificationPresent as defaultIsSyncNotificationPresent,
} from '../handlers/sync/sync-trigger.mjs';

/**
 * Profile switchers change which offline profile the device user receives.
 * `select(profile)` must leave the user assigned to `profile.id`; `restore()`
 * must return the user to the profile held before the first `select()`.
 */
export function createUserAssignmentProfileSwitcher({
  dataverse,
  userId,
  getUserOfflineProfile,
  setUserOfflineProfile,
}) {
  if (!userId) throw new Error('A dedicated test userId is required.');
  if (typeof getUserOfflineProfile !== 'function' || typeof setUserOfflineProfile !== 'function') {
    throw new Error('getUserOfflineProfile and setUserOfflineProfile are required.');
  }
  let original = null;
  let current = null;
  return {
    strategy: 'swap-user-assignment',
    userKey: String(userId),
    async select(profile) {
      const profileId = profile?.id ?? profile?.ref;
      if (!profileId) throw new Error(`Benchmark profile "${profile?.label}" requires an id.`);
      if (original == null) {
        const user = await getUserOfflineProfile({ ...dataverse, userId });
        original = user.profile?.id ?? null;
        if (original == null) {
          throw new Error('Test user has no offline profile to restore; assign a baseline profile first.');
        }
      }
      if (current === profileId) return { changed: false };
      await setUserOfflineProfile({ ...dataverse, userId, profileId });
      current = profileId;
      return { changed: true };
    },
    async restore() {
      if (original == null || current === original) return { restored: false };
      await setUserOfflineProfile({ ...dataverse, userId, profileId: original });
      current = original;
      return { restored: true, profileId: original };
    },
  };
}

/**
 * Switcher for setups with one dedicated user or app per profile. The caller
 * maps each profile role to the signed-in identity that already holds it; the
 * switcher only verifies the mapping and records which identity is active.
 */
export function createDedicatedIdentityProfileSwitcher({ identities, activate }) {
  if (!identities || typeof activate !== 'function') {
    throw new Error('identities and activate() are required.');
  }
  return {
    strategy: 'dedicated-identity-per-profile',
    userKey: 'per-profile',
    async select(profile) {
      const identity = identities[profile.role];
      if (!identity) throw new Error(`No identity mapped for profile role "${profile.role}".`);
      await activate(identity, profile);
      return { changed: true, identity: identity.label ?? profile.role };
    },
    async restore() {
      return { restored: false };
    },
  };
}

/**
 * Builds the scenario hooks consumed by `createOfflineProfileSyncBenchmarkDriver`.
 * Every device or server effect is injected so the loop runs identically against
 * a real device and against the dry-run simulation.
 */
export function createOfflineProfileDeviceHooks({
  device,
  app,
  switcher,
  deepLink,
  networkProfile = 'unshaped',
  dataFixture,
  checkForUpdates,
  applyServerChange,
  countHydratedRecords = async () => null,
  readSyncErrors = async () => [],
  cdp,
  waitTimeoutMs,
  cleanInitial = false,
  syncStartTimeoutMs = 90_000,
  syncTriggerRetries = 1,
  deps = {},
}) {
  if (!device) throw new Error('A device adapter is required.');
  if (!switcher || typeof switcher.select !== 'function') {
    throw new Error('A profile switcher is required.');
  }
  if (!deepLink) throw new Error('deepLink args (orgUrl, appId, tenantId) are required.');
  if (typeof dataFixture?.fingerprint !== 'function') {
    throw new Error('dataFixture.fingerprint() is required to prove matched data state.');
  }
  const triggerInitialSync = deps.triggerInitialSync ?? defaultTriggerInitialSync;
  const triggerSyncViaDeepLink = deps.triggerSyncViaDeepLink ?? defaultTriggerSyncViaDeepLink;
  const waitForSyncIdle = deps.waitForSyncIdle ?? defaultWaitForSyncIdle;
  const isSyncNotificationPresent = deps.isSyncNotificationPresent ?? defaultIsSyncNotificationPresent;
  let lastTrigger = null;

  return {
    async selectProfile(profile) {
      // FSM must be closed while membership changes; it applies the profile on the next launch.
      if (app) await app.terminate();
      const selected = await switcher.select(profile);
      if (app) {
        const launched = await app.launch();
        if (launched?.ok === false) {
          throw new Error(`App relaunch after profile switch failed: ${launched.reason ?? 'unknown'}`);
        }
      }
      return selected;
    },
    async captureMatchedContext() {
      return {
        user: switcher.userKey,
        network: networkProfile,
        dataState: await dataFixture.fingerprint(),
      };
    },
    async prepareMeasurement({ syncType }) {
      if (syncType === 'delta' || syncType === 'single-record') {
        if (typeof applyServerChange !== 'function') {
          throw new Error(`applyServerChange is required to measure "${syncType}" sync.`);
        }
        await applyServerChange({ syncType });
      }
      await waitForSyncIdle(device, { cdp, timeoutMs: waitTimeoutMs });
    },
    async triggerSync({ syncType }) {
      let trigger;
      if (syncType === 'initial') {
        // Deep links to a running app, and in practice cold deep links, start no sync on current FSM builds;
        // a plain cold launch reliably does. launchApp returns immediately so polling sees the short sync.
        trigger = async () => {
          if (cleanInitial) return triggerInitialSync(device, deepLink);
          if (app) {
            await app.terminate();
            return device.launchApp();
          }
          return triggerSyncViaDeepLink(device, deepLink);
        };
      } else if (syncType === 'single-record') {
        trigger = () => triggerSyncViaDeepLink(device, { ...deepLink, record: dataFixture.targetRecord });
      } else {
        if (typeof checkForUpdates !== 'function') {
          throw new Error(`checkForUpdates is required to measure "${syncType}" sync.`);
        }
        trigger = () => checkForUpdates({ syncType });
      }
      // Only re-send idempotent triggers; a clean initial sync wipes app data.
      lastTrigger = cleanInitial && syncType === 'initial' ? null : trigger;
      return trigger();
    },
    async waitForSyncCompletion() {
      // An idle probe right after the trigger is not a finished sync: require it to start first.
      // The deep-link intent is occasionally dropped; re-send it once before declaring no sync.
      let started = false;
      for (let attempt = 0; attempt <= syncTriggerRetries && !started; attempt += 1) {
        if (attempt > 0 && lastTrigger) await lastTrigger();
        const startedBy = Date.now() + syncStartTimeoutMs;
        while (Date.now() < startedBy) {
          if (isSyncNotificationPresent(device)) { started = true; break; }
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      if (!started) throw new Error(`No sync started within ${syncStartTimeoutMs}ms of the trigger; measurement is invalid.`);
      return waitForSyncIdle(device, { cdp, timeoutMs: waitTimeoutMs });
    },
    async readHydratedRecords({ syncType }) {
      return countHydratedRecords({ syncType });
    },
    async readSyncErrors({ syncType }) {
      return readSyncErrors({ syncType });
    },
  };
}
