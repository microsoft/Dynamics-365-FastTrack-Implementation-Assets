import assert from 'node:assert/strict';
import {
  OFFLINE_PROFILE_BENCHMARK_SYNC_TYPES,
  createOfflineProfileSyncBenchmarkDriver,
  runOfflineProfileSyncBenchmark,
} from '../src/lib/index.mjs';

const calls = [];
let activeProfile = null;
let sequence = 0;
const driver = {
  async selectProfile(profile) {
    activeProfile = profile.role;
    calls.push(`profile:${profile.role}`);
  },
  async captureMatchedContext() {
    return {
      device: 'pixel-test',
      user: 'technician-alias',
      dataState: 'fixture-v1',
      networkProfile: 'good',
    };
  },
  async prepareMeasurement({ syncType }) {
    calls.push(`prepare:${activeProfile}:${syncType}`);
  },
  async readStorage({ point }) {
    return { usedKb: point === 'before' ? 1000 : 1010 + sequence };
  },
  async startNetworkBracket({ syncType }) {
    const current = ++sequence;
    return {
      async close() {
        const candidate = activeProfile === 'candidate';
        const total = candidate ? 60 + current : 100 + current;
        return {
          diff: {
            buckets: {
              wifi: { rx: total - 10, tx: 10 },
              mobile: { rx: 0, tx: 0 },
              other: { rx: 0, tx: 0 },
            },
          },
        };
      },
    };
  },
  async triggerSync({ syncType }) {
    return { route: syncType };
  },
  async waitForSyncCompletion() {
    return { ok: true, elapsedMs: activeProfile === 'candidate' ? 600 : 1000 };
  },
  async readHydratedRecords() {
    return activeProfile === 'candidate' ? 8 : 10;
  },
  async readSyncErrors() {
    return [];
  },
};

const report = await runOfflineProfileSyncBenchmark({
  profiles: [
    { role: 'baseline', label: 'Baseline profile', ref: 'not-reported' },
    { role: 'candidate', label: 'Candidate profile', ref: 'not-reported' },
  ],
  driver,
});

assert.deepEqual(report.syncTypes, [...OFFLINE_PROFILE_BENCHMARK_SYNC_TYPES]);
assert.equal(report.measurements.length, 8);
assert.equal(report.comparisons.length, 4);
assert.equal(report.comparisons.every((item) => item.improvedDuration), true);
assert.equal(report.comparisons.every((item) => item.improvedBytes), true);
assert.equal(report.promotionAllowed, false);
assert.equal(report.nextGate, 'validate-candidate');
assert.deepEqual(calls.slice(0, 3), [
  'profile:baseline',
  'prepare:baseline:initial',
  'prepare:baseline:grid',
]);
assert.equal(JSON.stringify(report).includes('not-reported'), false);

{
  const shellCalls = [];
  const adapter = createOfflineProfileSyncBenchmarkDriver({
    device: {
      async deviceContext() {
        return {
          serial: 'SERIAL',
          model: 'Pixel',
          manufacturer: 'Google',
          osVersion: '16',
          app: { package: 'com.example.fsm', versionName: '1.0', versionCode: '1' },
          formFactor: 'phone',
          storage: { usedKb: 100, availableKb: 900 },
        };
      },
      getAppUid() {
        return 123;
      },
      shell(command) {
        shellCalls.push(command);
        if (command === 'dumpsys netstats --poll') return 'Forced poll\n';
        return [
          'ident=[{type=1, wifiNetworkKey="test"}] uid=123 set=DEFAULT tag=0x0',
          'st=1 rb=10 rp=1 tb=5 tp=1 op=0',
        ].join('\n');
      },
    },
    async selectProfile() {},
    async captureMatchedContext() {
      return { user: 'tech', dataState: 'v1', networkProfile: 'good' };
    },
    async prepareMeasurement() {},
    async triggerSync() {},
    async waitForSyncCompletion() {
      return { elapsedMs: 1 };
    },
    async readHydratedRecords() {
      return 1;
    },
    async readSyncErrors() {
      return [];
    },
  });
  const context = await adapter.captureMatchedContext({});
  assert.equal(context.device.model, 'Pixel');
  assert.equal(context.user, 'tech');
  const bracket = await adapter.startNetworkBracket({});
  await bracket.close();
  assert.deepEqual(shellCalls, [
    'dumpsys netstats --poll',
    'dumpsys netstats detail',
    'dumpsys netstats --poll',
    'dumpsys netstats detail',
  ]);
}

await assert.rejects(
  () => runOfflineProfileSyncBenchmark({
    profiles: [
      { role: 'baseline', label: 'Baseline' },
      { role: 'candidate', label: 'Candidate' },
    ],
    syncTypes: ['delta'],
    driver: {
      ...driver,
      async captureMatchedContext({ profile }) {
        return { device: profile.role };
      },
    },
  }),
  /Matched benchmark context changed/,
);

await assert.rejects(
  () => runOfflineProfileSyncBenchmark({
    profiles: [
      { role: 'baseline', label: 'Baseline' },
      { role: 'candidate', label: 'Candidate' },
    ],
    syncTypes: ['whole-profile-refresh'],
    driver,
  }),
  /Unsupported sync type/,
);

console.log('offline profile sync benchmark unit checks passed');
