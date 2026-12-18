import { startBracket } from '../device/data-transfer.mjs';

const DEFAULT_SYNC_TYPES = Object.freeze([
  'initial',
  'grid',
  'delta',
  'single-record',
]);

export function createOfflineProfileSyncBenchmarkDriver(options) {
  const device = options?.device;
  if (!device || typeof device.deviceContext !== 'function') {
    throw new Error('A device adapter with deviceContext() is required.');
  }
  const hooks = validateHooks(options);
  return {
    selectProfile: hooks.selectProfile,
    prepareMeasurement: hooks.prepareMeasurement,
    triggerSync: hooks.triggerSync,
    waitForSyncCompletion: hooks.waitForSyncCompletion,
    readHydratedRecords: hooks.readHydratedRecords,
    readSyncErrors: hooks.readSyncErrors,
    async captureMatchedContext(args) {
      const context = await device.deviceContext();
      const scenario = await hooks.captureMatchedContext(args);
      return {
        device: {
          serial: context.serial,
          model: context.model,
          manufacturer: context.manufacturer,
          osVersion: context.osVersion,
          app: context.app,
          formFactor: context.formFactor,
        },
        ...scenario,
      };
    },
    async readStorage() {
      const context = await device.deviceContext();
      return context.storage;
    },
    async startNetworkBracket() {
      return startBracket(device);
    },
  };
}

export async function runOfflineProfileSyncBenchmark(options) {
  const profiles = normalizeProfiles(options?.profiles);
  const syncTypes = normalizeSyncTypes(options?.syncTypes);
  const driver = validateDriver(options?.driver);
  const createdAt = new Date().toISOString();
  const measurements = [];
  let matchedContext = null;

  for (const profile of profiles) {
    const phase = await measureOfflineProfile({ profile, syncTypes, driver, matchedContext });
    matchedContext = phase.matchedContext;
    measurements.push(...phase.measurements);
  }

  return buildOfflineProfileBenchmarkReport({ profiles, syncTypes, createdAt, matchedContext, measurements });
}

/**
 * One profile's phase: select it, check the matched context against the first
 * phase, then measure every sync type. Lets callers interleave other work
 * (such as an in-place profile change or a journey) between phases.
 */
export async function measureOfflineProfile({ profile, syncTypes, driver, matchedContext = null }) {
  await driver.selectProfile(profile);
  const context = await driver.captureMatchedContext({ profile });
  if (matchedContext == null) {
    matchedContext = context;
  } else {
    assertMatchedContext(matchedContext, context, profile.label);
  }
  const measurements = [];
  for (const syncType of syncTypes) {
    measurements.push(await runMeasurement(driver, profile, syncType));
  }
  return { matchedContext, measurements };
}

export function buildOfflineProfileBenchmarkReport({
  profiles,
  syncTypes,
  createdAt = new Date().toISOString(),
  matchedContext,
  measurements,
}) {
  return {
    schemaVersion: 1,
    mode: 'benchmark-fetchxml',
    createdAt,
    productionProfileWritesAllowed: false,
    profiles: profiles.map(({ role, label }) => ({ role, label })),
    syncTypes,
    matchedContext,
    measurements,
    comparisons: compareMeasurements(measurements, syncTypes),
    promotionAllowed: false,
    nextGate: 'validate-candidate',
  };
}

async function runMeasurement(driver, profile, syncType) {
  const identity = `${profile.role}/${syncType}`;
  try {
    await driver.prepareMeasurement({ profile, syncType });
    const storageBefore = await driver.readStorage({ profile, syncType, point: 'before' });
    const bracket = await driver.startNetworkBracket({ profile, syncType });
    const startedAt = new Date().toISOString();
    const started = Date.now();
    let trigger;
    let completion;
    let network;
    try {
      trigger = await driver.triggerSync({ profile, syncType });
      completion = await driver.waitForSyncCompletion({ profile, syncType, trigger });
    } finally {
      network = await bracket.close();
    }
    const endedAt = new Date().toISOString();
    const durationMs = completion?.elapsedMs ?? Date.now() - started;
    const storageAfter = await driver.readStorage({ profile, syncType, point: 'after' });
    const hydratedRecords = await driver.readHydratedRecords({ profile, syncType });
    const syncErrors = await driver.readSyncErrors({ profile, syncType });

    return {
      profileRole: profile.role,
      profileLabel: profile.label,
      syncType,
      startedAt,
      endedAt,
      durationMs,
      bytes: normalizeBytes(network),
      hydratedRecords: normalizeCount(hydratedRecords, 'hydratedRecords'),
      storage: normalizeStorage(storageBefore, storageAfter),
      syncErrors: normalizeErrors(syncErrors),
      trigger: trigger ?? null,
      completion: completion ?? null,
    };
  } catch (error) {
    throw new Error(`Offline profile benchmark failed at ${identity}: ${error.message}`, {
      cause: error,
    });
  }
}

function normalizeProfiles(profiles) {
  if (!Array.isArray(profiles) || profiles.length !== 2) {
    throw new Error('Benchmark requires exactly two profiles: baseline and candidate.');
  }
  const normalized = profiles.map((profile) => ({
    role: String(profile?.role || '').trim().toLowerCase(),
    label: String(profile?.label || '').trim(),
    ref: profile?.ref ?? null,
  }));
  if (normalized[0].role !== 'baseline' || normalized[1].role !== 'candidate') {
    throw new Error('Profiles must be ordered as baseline then candidate.');
  }
  if (normalized.some((profile) => !profile.label)) {
    throw new Error('Each profile requires a safe report label.');
  }
  return normalized;
}

function normalizeSyncTypes(syncTypes = DEFAULT_SYNC_TYPES) {
  if (!Array.isArray(syncTypes) || syncTypes.length === 0) {
    throw new Error('At least one sync type is required.');
  }
  const normalized = syncTypes.map((value) => String(value).trim().toLowerCase());
  const unsupported = normalized.filter((value) => !DEFAULT_SYNC_TYPES.includes(value));
  if (unsupported.length) {
    throw new Error(`Unsupported sync type(s): ${unsupported.join(', ')}.`);
  }
  if (new Set(normalized).size !== normalized.length) {
    throw new Error('Sync types must not contain duplicates.');
  }
  return normalized;
}

function validateDriver(driver) {
  const required = [
    'selectProfile',
    'captureMatchedContext',
    'prepareMeasurement',
    'startNetworkBracket',
    'triggerSync',
    'waitForSyncCompletion',
    'readStorage',
    'readHydratedRecords',
    'readSyncErrors',
  ];
  const missing = required.filter((name) => typeof driver?.[name] !== 'function');
  if (missing.length) {
    throw new Error(`Benchmark driver is missing: ${missing.join(', ')}.`);
  }
  return driver;
}

function validateHooks(options) {
  const required = [
    'selectProfile',
    'captureMatchedContext',
    'prepareMeasurement',
    'triggerSync',
    'waitForSyncCompletion',
    'readHydratedRecords',
    'readSyncErrors',
  ];
  const missing = required.filter((name) => typeof options?.[name] !== 'function');
  if (missing.length) {
    throw new Error(`Benchmark scenario hooks are missing: ${missing.join(', ')}.`);
  }
  return options;
}

function assertMatchedContext(expected, actual, candidateLabel) {
  if (stableJson(expected) !== stableJson(actual)) {
    throw new Error(
      `Matched benchmark context changed before candidate "${candidateLabel}". `
      + `Device, user, data state, and network profile must remain identical.`,
    );
  }
}

function normalizeBytes(network) {
  const diff = network?.diff ?? network;
  const buckets = diff?.buckets ?? {};
  const read = (bucket, direction) => Number(buckets?.[bucket]?.[direction] ?? 0);
  const rx = read('wifi', 'rx') + read('mobile', 'rx') + read('other', 'rx');
  const tx = read('wifi', 'tx') + read('mobile', 'tx') + read('other', 'tx');
  return { rx, tx, total: rx + tx };
}

function normalizeStorage(before, after) {
  const beforeUsedKb = Number(before?.usedKb);
  const afterUsedKb = Number(after?.usedKb);
  if (!Number.isFinite(beforeUsedKb) || !Number.isFinite(afterUsedKb)) {
    throw new Error('Storage readings must include numeric usedKb values.');
  }
  return {
    beforeUsedKb,
    afterUsedKb,
    deltaUsedKb: afterUsedKb - beforeUsedKb,
  };
}

function normalizeCount(value, name) {
  if (value == null) return null;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`${name} must be a non-negative integer or null.`);
  }
  return count;
}

function normalizeErrors(errors) {
  if (!Array.isArray(errors)) {
    throw new Error('Sync errors must be returned as an array.');
  }
  return errors.map((error) => ({
    code: error?.code == null ? null : String(error.code),
    message: String(error?.message || error || '').trim(),
  }));
}

function compareMeasurements(measurements, syncTypes) {
  return syncTypes.map((syncType) => {
    const baseline = measurements.find((item) =>
      item.profileRole === 'baseline' && item.syncType === syncType
    );
    const candidate = measurements.find((item) =>
      item.profileRole === 'candidate' && item.syncType === syncType
    );
    return {
      syncType,
      durationDeltaMs: candidate.durationMs - baseline.durationMs,
      durationRatio: ratio(candidate.durationMs, baseline.durationMs),
      totalBytesDelta: candidate.bytes.total - baseline.bytes.total,
      totalBytesRatio: ratio(candidate.bytes.total, baseline.bytes.total),
      storageDeltaKb: candidate.storage.deltaUsedKb - baseline.storage.deltaUsedKb,
      hydratedRecordsDelta: nullableDelta(candidate.hydratedRecords, baseline.hydratedRecords),
      baselineSyncErrors: baseline.syncErrors.length,
      candidateSyncErrors: candidate.syncErrors.length,
      improvedDuration: candidate.durationMs < baseline.durationMs,
      improvedBytes: candidate.bytes.total < baseline.bytes.total,
    };
  });
}

function ratio(value, baseline) {
  return baseline > 0 ? Number((value / baseline).toFixed(4)) : null;
}

function nullableDelta(value, baseline) {
  return value == null || baseline == null ? null : value - baseline;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export {
  DEFAULT_SYNC_TYPES as OFFLINE_PROFILE_BENCHMARK_SYNC_TYPES,
  normalizeProfiles as normalizeBenchmarkProfiles,
  normalizeSyncTypes as normalizeBenchmarkSyncTypes,
  validateDriver as validateBenchmarkDriver,
};
