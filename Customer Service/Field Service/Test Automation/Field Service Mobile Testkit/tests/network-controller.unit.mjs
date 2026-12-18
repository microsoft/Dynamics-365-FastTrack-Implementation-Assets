import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  AndroidNetworkAdapter,
  NetworkController,
  startBracket,
  WebViewNetworkAdapter,
} from '../src/lib/index.mjs';
import {
  CONDITIONS,
  applyCondition,
  buildNetworkEmulationParams,
  normalizeNetworkCondition,
  restore,
  radiosOn,
} from '../src/lib/telemetry/index.mjs';

const netstats = (rx, tx) => [
  'UID stats:',
  'ident=[{type=1, ratType=COMBINED, transports={1}}] uid=10321 set=DEFAULT tag=0x0',
  `st=1 rb=${rx} rp=1 tb=${tx} tp=1 op=0`,
].join('\n');
const wifiStatus = `
Wifi is enabled
Wifi is connected to "Test"
WifiInfo: SSID: "Test", Supplicant state: COMPLETED, Wi-Fi standard: 11ax, RSSI: -42, Link speed: 866Mbps, Tx Link speed: 780Mbps, Rx Link speed: 720Mbps, Frequency: 5240MHz, score: 80, isUsable: true, IsPrimary: 1
`;

let snapshot = 0;
let online = true;
const radioCommands = [];
const device = {
  getAppUid: () => 10321,
  shell(command) {
    if (command === 'dumpsys netstats --poll') return 'Forced poll\n';
    if (command === 'dumpsys netstats detail') {
      snapshot++;
      return snapshot === 1 ? netstats(100, 50) : netstats(500, 250);
    }
    if (command === 'cmd wifi status') {
      return online ? wifiStatus : 'Wifi is disabled\nWifi scanning is always available';
    }
    if (command === 'dumpsys connectivity') {
      return `Active default network: ${online ? '174' : 'none'}`;
    }
    if (command === 'svc wifi disable') online = false;
    if (command === 'svc wifi enable') online = true;
    radioCommands.push(command);
    return '';
  },
};

const android = new AndroidNetworkAdapter({ device });
const offlineResult = await android.goOffline();
const onlineResult = await android.goOnline();
assert.equal(offlineResult.ok, true);
assert.equal(offlineResult.state.activeDefaultNetwork, null);
assert.equal(onlineResult.ok, true);
assert.equal(onlineResult.state.activeDefaultNetwork, '174');
assert.deepEqual(radioCommands, [
  'svc wifi disable',
  'svc data disable',
  'svc wifi enable',
  'svc data enable',
]);
await android.startMeasurement();
const androidResult = await android.stopMeasurement();
assert.equal(androidResult.bytes.total, 600);
assert.equal(androidResult.bytes.buckets.wifi.rx, 400);
assert.equal(androidResult.bytes.buckets.wifi.tx, 200);
assert.equal(androidResult.link.start.linkSpeedMbps, 866);
assert.equal(androidResult.link.end.rssiDbm, -42);
assert.equal(androidResult.link.end.standard, '11ax');
assert.equal(androidResult.link.end.usable, true);

let liveRx = 100;
let persistedRx = 0;
const polledCommands = [];
const polledDevice = {
  getAppUid: () => 10321,
  shell(command) {
    polledCommands.push(command);
    if (command === 'dumpsys netstats --poll') {
      persistedRx = liveRx;
      return 'Forced poll\n';
    }
    if (command === 'dumpsys netstats detail') return netstats(persistedRx, 0);
    throw new Error(`Unexpected command: ${command}`);
  },
};
const freshBracket = startBracket(polledDevice);
liveRx += 400;
assert.equal(freshBracket.close().diff.total, 400);
assert.deepEqual(polledCommands, [
  'dumpsys netstats --poll',
  'dumpsys netstats detail',
  'dumpsys netstats --poll',
  'dumpsys netstats detail',
]);
assert.throws(() => startBracket({
  getAppUid: () => 10321,
  shell: () => 'Permission Denial',
}), /Could not refresh Android network counters: Permission Denial/);

class FakeCdpSession extends EventEmitter {
  constructor() {
    super();
    this.commands = [];
    this.detached = false;
  }
  async send(method, params = {}) {
    this.commands.push({ method, params });
  }
  async detach() {
    this.detached = true;
  }
}

const sessions = [];
const page = {
  isClosed: () => false,
  context: () => ({
    async newCDPSession() {
      const session = new FakeCdpSession();
      sessions.push(session);
      return session;
    },
  }),
};

const webview = new WebViewNetworkAdapter({ page, maxEntries: 10 });
await webview.startMeasurement();
const measurementSession = sessions.at(-1);
const blockedProfile = await webview.applyProfile({
  name: 'block-whoami',
  lagMs: 0,
  downloadBps: -1,
  uploadBps: -1,
  blockedUrls: ['*WhoAmI*'],
});
assert.deepEqual(blockedProfile.profile.blockedUrls, ['*WhoAmI*']);
assert.deepEqual(
  measurementSession.commands.find(({ method }) => method === 'Network.setBlockedURLs')?.params,
  { urls: ['*WhoAmI*'] },
);
measurementSession.emit('Network.requestWillBeSent', {
  requestId: '1',
  timestamp: 10,
  wallTime: 1_786_000_000,
  type: 'Fetch',
  request: {
    method: 'POST',
    url: 'https://org.crm11.dynamics.com/api/data/v9.2/accounts(aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa)?$select=name&token=secret',
    postData: '{"safe":true}',
    headers: {
      Authorization: 'Bearer secret',
      'x-ms-client-request-id': 'request-1',
    },
  },
});
measurementSession.emit('Network.responseReceived', {
  requestId: '1',
  response: {
    status: 200,
    mimeType: 'application/json',
    protocol: 'h2',
    headers: { 'x-ms-request-id': 'server-1', 'set-cookie': 'secret' },
  },
});
measurementSession.emit('Network.loadingFinished', {
  requestId: '1',
  timestamp: 10.25,
  encodedDataLength: 2048,
});
const webviewResult = await webview.stopMeasurement();
assert.equal(webviewResult.requestCount, 1);
assert.equal(webviewResult.failedRequestCount, 0);
assert.equal(webviewResult.responseBytes, 2048);
assert.equal(webviewResult.duration.p50Ms, 250);
assert.equal(webviewResult.requests[0].category, 'dynamics');
assert.match(webviewResult.requests[0].url, /<guid>/);
assert.match(webviewResult.requests[0].url, /%24select=<redacted>/);
assert.equal(webviewResult.requests[0].requestHeaders.authorization, undefined);
assert.equal(webviewResult.requests[0].requestHeaders['x-ms-client-request-id'], 'request-1');
assert.equal(webviewResult.requests[0].responseHeaders['set-cookie'], undefined);

const calls = [];
const fakeAndroid = {
  goOffline: async () => ({ ok: true }),
  goOnline: async () => ({ ok: true }),
  restore: async () => ({ ok: true }),
  startMeasurement: async () => {
    calls.push('android-start');
    return { ok: true };
  },
  stopMeasurement: async () => {
    calls.push('android-stop');
    return {
      ok: true,
      durationMs: 20,
      bytes: {
        total: 30,
        buckets: {
          wifi: { rx: 10, tx: 20 },
          mobile: { rx: 0, tx: 0 },
          other: { rx: 0, tx: 0 },
        },
      },
      link: {
        start: { ok: true, linkSpeedMbps: 866 },
        end: { ok: true, linkSpeedMbps: 720 },
      },
    };
  },
};
const fakeWebview = {
  bindPage: () => {},
  rebindPage: async () => {},
  restore: async () => ({ ok: true }),
  applyProfile: async (profile) => ({ ok: true, profile }),
  startMeasurement: async () => {
    calls.push('webview-start');
    return { ok: true };
  },
  stopMeasurement: async () => {
    calls.push('webview-stop');
    return {
      ok: true,
      durationMs: 25,
      requestCount: 2,
      failedRequestCount: 1,
      responseBytes: 100,
      unexpectedExternalHosts: ['example.test'],
      requests: [],
    };
  },
};
const controller = new NetworkController({ android: fakeAndroid, webview: fakeWebview });
assert.equal((await controller.restore()).ok, true);
const failedRadioRestore = new NetworkController({
  android: { restore: async () => ({ ok: false, reason: 'radio-state-timeout' }) },
  webview: fakeWebview,
});
assert.equal((await failedRadioRestore.restore()).ok, false);

let androidRestoreCompleted = false;
const failedCdpRestore = new NetworkController({
  android: {
    restore: async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      androidRestoreCompleted = true;
      return { ok: true };
    },
  },
  webview: { restore: () => { throw new Error('CDP disconnected'); } },
});
await assert.rejects(() => failedCdpRestore.restore(), /webview restore: CDP disconnected/);
assert.equal(androidRestoreCompleted, true);

const measured = await controller.measure('online-journey', async () => {
  const marked = controller.mark('action');
  assert.equal(marked.marker.label, 'action');
  return 'action-result';
});
assert.equal(measured.action, 'action-result');
assert.equal(measured.network.summary.totalAppBytes, 30);
assert.equal(measured.network.summary.webRequestCount, 2);
assert.equal(measured.network.summary.wifiLink.end.linkSpeedMbps, 720);
assert.equal(measured.network.markers[0].label, 'action');
assert.equal(measured.network.phases.length, 2);
assert.equal(controller.measurements.length, 1);
assert.equal(controller.measurements[0].label, 'online-journey');
assert.deepEqual(calls, ['android-start', 'webview-start', 'android-stop', 'webview-stop']);
const profile = await controller.applyProfile('lag-500');
assert.equal(profile.profile.name, 'lag-500');

const normalizedSlow = normalizeNetworkCondition('slow');
assert.deepEqual(normalizedSlow, CONDITIONS.slow);
assert.deepEqual(buildNetworkEmulationParams(normalizedSlow), {
  offline: false,
  latency: 500,
  downloadThroughput: -1,
  uploadThroughput: -1,
  connectionType: 'none',
});

const customProfile = normalizeNetworkCondition({
  name: 'custom-latency',
  label: 'Custom latency',
  lagMs: 120,
  offline: true,
  downloadBps: 256,
  uploadBps: 128,
  connectionType: 'wifi',
});
assert.equal(customProfile.name, 'custom-latency');
assert.equal(customProfile.label, 'Custom latency');
assert.equal(customProfile.radios, false);
assert.deepEqual(buildNetworkEmulationParams(customProfile), {
  offline: true,
  latency: 120,
  downloadThroughput: 256,
  uploadThroughput: 128,
  connectionType: 'wifi',
});
assert.deepEqual(buildNetworkEmulationParams(customProfile, { offline: false }), {
  offline: false,
  latency: 120,
  downloadThroughput: 256,
  uploadThroughput: 128,
  connectionType: 'wifi',
});

const radiosCommands = [];
const radiosDevice = {
  shell(command) {
    radiosCommands.push(command);
    return '';
  },
};
assert.deepEqual(radiosOn(radiosDevice), {
  ok: true,
  radios: { wifi: true, data: true },
  commands: ['svc wifi enable', 'svc data enable'],
});
assert.deepEqual(radiosCommands, ['svc wifi enable', 'svc data enable']);

const rawDeviceCommands = [];
const rawDevice = {
  shell(command) {
    rawDeviceCommands.push(command);
    return '';
  },
};
const rawCdp = new FakeCdpSession();
const rawApplied = await applyCondition(rawCdp, rawDevice, 'good');
assert.equal(rawApplied.ok, true);
assert.equal(rawApplied.transport, 'cdp');
assert.equal(rawApplied.label, 'Good (no shaping)');
assert.deepEqual(rawDeviceCommands, ['svc wifi enable', 'svc data enable']);
assert.deepEqual(rawCdp.commands, [{
  method: 'Network.emulateNetworkConditions',
  params: {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
    connectionType: 'none',
  },
}]);
assert.equal(rawCdp.detached, false);

const retryDeviceCommands = [];
const retryDevice = {
  shell(command) {
    retryDeviceCommands.push(command);
    return '';
  },
};
const retryAttempts = [];
const retrySessions = [];
const retryPage = {
  isClosed: () => false,
  context: () => ({
    async newCDPSession() {
      retryAttempts.push(retryAttempts.length + 1);
      if (retryAttempts.length === 1) {
        throw new Error('transient CDP attachment failure');
      }
      const session = new FakeCdpSession();
      retrySessions.push(session);
      return session;
    },
  }),
};
const retryApplied = await applyCondition(retryPage, retryDevice, 'offline', { retries: 1, retryDelayMs: 0 });
assert.equal(retryApplied.ok, true);
assert.equal(retryApplied.transport, 'page');
assert.equal(retryApplied.evidence.attempts.length, 2);
assert.equal(retryApplied.evidence.attempts[0].ok, false);
assert.equal(retryApplied.evidence.attempts[1].ok, true);
assert.deepEqual(retryDeviceCommands, ['svc wifi disable', 'svc data disable']);
assert.equal(retrySessions[0].detached, true);

const restoreDeviceCommands = [];
const restoreDevice = {
  shell(command) {
    restoreDeviceCommands.push(command);
    return '';
  },
};
const brokenTarget = {
  send() {
    throw new Error('socket closed');
  },
};
const restored = await restore(brokenTarget, restoreDevice, { retries: 1, retryDelayMs: 0 });
assert.equal(restored.ok, true);
assert.equal(restored.fallback, true);
assert.equal(restored.reason, 'cdp-unavailable');
assert.deepEqual(restoreDeviceCommands, ['svc wifi enable', 'svc data enable']);
assert.equal(restored.evidence.attempts.length, 2);

console.log('network-controller unit checks passed');
