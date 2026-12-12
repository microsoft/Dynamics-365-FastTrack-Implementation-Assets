import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import {
  AndroidDeviceAdapter,
  CAPABILITY_STATUS,
  createDeviceAdapter,
  DeviceAdapter,
  FsmNativeControls,
  normalizeClientFormFactor,
  readPresentationContext,
  WebView,
} from '../src/lib/index.mjs';
import { normalizeAdbCommandTimeout } from '../src/lib/device/android-device-adapter.mjs';

assert.equal(normalizeAdbCommandTimeout(), 30_000);
assert.equal(normalizeAdbCommandTimeout('45000'), 45_000);
assert.equal(normalizeAdbCommandTimeout(12_345.9), 12_345);
assert.throws(() => normalizeAdbCommandTimeout(999), /at least 1000ms/);
assert.throws(() => normalizeAdbCommandTimeout('invalid'), /finite number/);

const originalExec = childProcess.execFileSync;
childProcess.execFileSync(process.execPath, ['--input-type=module', '-e', `
  import assert from 'node:assert/strict';
  import childProcess from 'node:child_process';
  import { syncBuiltinESMExports } from 'node:module';
  import {
    AndroidDeviceAdapter, classifyAndroidDialog, extractAppMah, normalizeOrgUrl,
    parsePs, parseUiAutomatorNodes,
  } from ${JSON.stringify(new URL('../src/lib/index.mjs', import.meta.url).href)};
  const longUrl = 'https://example.test/' + '/'.repeat(100_000) + 'tail';
  assert.equal(normalizeOrgUrl(longUrl), longUrl);
  assert.equal(normalizeOrgUrl(longUrl + '/'.repeat(100_000)), longUrl);
  assert.equal(extractAppMah({ getAppUid: () => 10001 }, 'Capacity:'.repeat(100_000)).total_mAh, null);
  assert.equal(extractAppMah({ getAppUid: () => 10001 },
    'Capacity: 4000, Computed drain: 5\\nUID u0a1: 2').app_share_pct, 40);
  const [node] = parseUiAutomatorNodes('<node ' + '-'.repeat(100_000)
    + ' text="visible" resource-id="modalDialogView_test" class="android.app.AlertDialog" bounds="[0,0][100,100]" />');
  assert.equal(node.text, 'visible');
  const dialog = classifyAndroidDialog([{ ...node, text: 'discard '.repeat(100_000) }]);
  assert.equal(dialog.kind, 'native-dialog');
  assert.equal(classifyAndroidDialog([{ ...node, text: 'Save these changes?' }]).kind, 'unsaved-changes');
  assert.equal(classifyAndroidDialog([{ ...node, text: 'Changes before save' }]).kind, 'native-dialog');
  assert.equal(parsePs('12 34 00:01 command with spaces')[0].cmd, 'command with spaces');
  assert.deepEqual(parsePs('0 0 !' + ' '.repeat(100_000)), []);
  const adapter = new AndroidDeviceAdapter({ adb: process.execPath, serial: 'unit' });
  const failure = Object.assign(new Error('synthetic adb failure'), { stderr: "device '".repeat(100_000) });
  let calls = 0;
  childProcess.execFileSync = () => { calls++; throw failure; };
  syncBuiltinESMExports();
  assert.throws(() => adapter.shell('echo unit'), error => error === failure);
  assert.equal(calls, 1);
`], { timeout: 30_000, stdio: 'pipe' });
const previousSerial = process.env.DEVICE_SERIAL;
try {
  delete process.env.DEVICE_SERIAL;
  let inventory = '';
  const commands = [];
  childProcess.execFileSync = (file, args) => {
    assert.equal(file, process.execPath, 'Only the controlled ADB stand-in may be called');
    commands.push(args);
    assert.ok(args[0] === 'devices' || args[0] === 'wait-for-device',
      'Device selection must not prepare, attach to, or mutate any device');
    return args[0] === 'devices' ? 'List of devices attached\n' + inventory : '';
  };
  syncBuiltinESMExports();
  for (const rows of ['', 'unit-unauthorized\tunauthorized\n', 'unit-offline\toffline\n']) {
    inventory = rows;
    commands.length = 0;
    assert.throws(() => new AndroidDeviceAdapter({ adb: process.execPath }), /No adb devices connected/);
    assert.deepEqual(commands, [['devices'], ['wait-for-device'], ['devices'], ['wait-for-device'], ['devices']]);
  }
  inventory = 'unit-one\tdevice\nunit-two\tdevice\n';
  commands.length = 0;
  assert.throws(() => new AndroidDeviceAdapter({ adb: process.execPath }), /Multiple devices connected.*Set DEVICE_SERIAL/);
  assert.deepEqual(commands, [['devices']], 'Ambiguous device selection must stop immediately');
  inventory = 'unit-one\tdevice\n';
  commands.length = 0;
  assert.equal(new AndroidDeviceAdapter({ adb: process.execPath, adbCommandTimeoutMs: 30_000 }).serial, 'unit-one');
  assert.deepEqual(commands, [['devices']]);
} finally {
  childProcess.execFileSync = originalExec;
  syncBuiltinESMExports();
  if (previousSerial == null) delete process.env.DEVICE_SERIAL;
  else process.env.DEVICE_SERIAL = previousSerial;
}

assert.equal(AndroidDeviceAdapter.prototype instanceof DeviceAdapter, true);

const android = Object.create(AndroidDeviceAdapter.prototype);
android.platform = 'android';
android.adapterVersion = '0.1.0';
const capabilities = await android.capabilities();

assert.equal(capabilities.platform, 'android');
assert.equal(capabilities.webViewAutomation, CAPABILITY_STATUS.SUPPORTED);
assert.equal(capabilities.appLifecycle, CAPABILITY_STATUS.SUPPORTED);

const deepLinkAdapter = Object.create(AndroidDeviceAdapter.prototype);
deepLinkAdapter.pkg = 'com.example.fsm';
const deepLinkCommands = [];
deepLinkAdapter.shell = (command) => {
  deepLinkCommands.push(command);
  if (command === 'dumpsys window') {
    return 'mCurrentFocus=Window{123 u0 com.example.fsm/.MainActivity}\n';
  }
  return 'Status: ok\n';
};
const deepLinkResult = deepLinkAdapter.startDeepLink('ms-apps-fs://org_app?forceOfflineDataSync=true');
assert.equal(deepLinkResult, 'Status: ok\n');
assert.equal(
  deepLinkCommands[0],
  'am start -W -a android.intent.action.VIEW -d "ms-apps-fs://org_app?forceOfflineDataSync=true" -p com.example.fsm',
);
assert.throws(
  () => {
    deepLinkAdapter.shell = (command) => command === 'dumpsys window'
      ? 'mCurrentFocus=Window{456 u0 com.microsoft.emmx/.MainActivity}\n'
      : 'Status: ok\n';
    deepLinkAdapter.startDeepLink('ms-apps-fs://org_app?forceOfflineDataSync=true');
  },
  /did not leave Field Service Mobile in the foreground/,
);
assert.throws(() => deepLinkAdapter.startDeepLink('https://example.com'), /must use the ms-apps-fs/);

const androidContextAdapter = Object.create(AndroidDeviceAdapter.prototype);
androidContextAdapter.platform = 'android';
androidContextAdapter.adapterVersion = '0.1.0';
androidContextAdapter.serial = 'android-1';
androidContextAdapter.pkg = 'com.example.fsm';
androidContextAdapter.shell = (command) => ({
  'getprop ro.product.model': 'Pixel Test\n',
  'getprop ro.product.manufacturer': 'Google\n',
  'getprop ro.build.version.sdk': '36\n',
  'getprop ro.build.version.release': '16\n',
  'getprop ro.build.display.id': 'TEST.123\n',
  'wm size': 'Physical size: 1080x2424\n',
  'wm density': 'Physical density: 420\n',
  'cat /proc/meminfo': [
    'MemTotal:        8000000 kB',
    'MemFree:         1000000 kB',
    'MemAvailable:    4000000 kB',
    'SwapTotal:       2000000 kB',
    'SwapFree:        1500000 kB',
  ].join('\n'),
  'df -k /data': [
    'Filesystem     1K-blocks     Used Available Use% Mounted on',
    '/dev/block/dm-1 100000000 40000000 60000000 40% /data',
  ].join('\n'),
  'dumpsys package com.example.fsm': 'versionCode=123 minSdk=28\nversionName=1.2.3\n',
})[command];
const androidContext = await androidContextAdapter.deviceContext();
assert.equal(androidContext.screen.widthPx, 1080);
assert.equal(androidContext.screen.shortestWidthDp, 411);
assert.equal(androidContext.formFactor, 'phone');
assert.equal(androidContext.memory.availableKb, 4000000);
assert.equal(androidContext.storage.availableKb, 60000000);
assert.equal(androidContext.app.versionName, '1.2.3');

const awakeAdapter = Object.create(AndroidDeviceAdapter.prototype);
awakeAdapter.pkg = 'com.example.fsm';
awakeAdapter._stayAwakeState = null;
const awakeCommands = [];
awakeAdapter.shell = (command) => {
  awakeCommands.push(command);
  return ({
    'settings get global stay_on_while_plugged_in': '3\n',
    'dumpsys power': 'mWakefulness=Awake\n',
    'dumpsys window': 'mDreamingLockscreen=false\nmShowingLockscreen=false\nisStatusBarKeyguard=false\nmCurrentFocus=Window{123 u0 com.example.fsm/.MainActivity}\n',
  })[command] || '';
};
awakeAdapter.adbCmd = (args) => {
  awakeCommands.push(`adb ${args.join(' ')}`);
  return '';
};
await awakeAdapter.prepare();
await awakeAdapter.cleanup();
assert.ok(awakeCommands.includes('svc power stayon true'));
assert.ok(awakeCommands.includes('settings put global stay_on_while_plugged_in 3'));

awakeAdapter._stayAwakeState = { value: '3' };
awakeAdapter.shell = () => { throw new Error('device disconnected'); };
await assert.rejects(() => awakeAdapter.cleanup(), /Could not restore Android stay-awake setting: device disconnected/);
assert.deepEqual(awakeAdapter._stayAwakeState, { value: '3' });

const fake = createDeviceAdapter({
  platform: 'test',
  factories: {
    test: (options) => ({ platform: 'test', options }),
  },
  serial: 'test-1',
});
assert.deepEqual(fake, { platform: 'test', options: { serial: 'test-1' } });
assert.throws(() => createDeviceAdapter({ platform: 'ios', factories: {} }), /not implemented/);

assert.equal(normalizeClientFormFactor(1), 'desktop');
assert.equal(normalizeClientFormFactor(2), 'tablet');
assert.equal(normalizeClientFormFactor(3), 'phone');

const presentation = await readPresentationContext({
  page: {
    evaluate: async () => ({
      rawFormFactor: 2,
      width: 1280,
      height: 800,
      coarsePointer: true,
    }),
  },
  device: {
    platform: 'android',
    deviceContext: async () => ({
      formFactor: 'tablet',
      orientation: 'landscape',
    }),
  },
});
assert.equal(presentation.platform, 'android');
assert.equal(presentation.formFactor, 'tablet');
assert.equal(presentation.orientation, 'landscape');
assert.equal(presentation.inputMode, 'touch');

const base = new DeviceAdapter({ platform: 'test' });
await assert.rejects(() => base.prepare(), /does not support prepare/);

const nativeCommands = [];
const nativeControls = new FsmNativeControls({
  shell(command) {
    nativeCommands.push(command);
    if (command === 'uiautomator dump /dev/tty 2>/dev/null') {
      return `UI hierarchy:
        <hierarchy rotation="0">
          <node class="android.widget.FrameLayout">
            <node class="android.widget.DatePicker" resource-id="android:id/datePicker"/>
            <node class="android.widget.Button" text="SET &amp; DONE" bounds="[10,20][30,40]"/>
          </node>
        </hierarchy>`;
    }
    assert.equal(command, 'input tap 20 30');
    return '';
  },
}, { waitForTimeout: async () => {} });
assert.equal(await nativeControls.pickerOpen(), true);
assert.deepEqual(await nativeControls._tapButton(/^SET & DONE$/), { ok: true, tapped: 'SET & DONE' });
assert.equal(nativeCommands.at(-1), 'input tap 20 30');
assert.equal(await new FsmNativeControls({
  shell: () => '<hierarchy rotation="0"/>',
}, {}).pickerOpen(), false);

const appiumRequests = [];
const appiumContext = 'WEBVIEW_com.microsoft.crm.crmphone_1';
const appiumProbe = { onLine: true, isOffline: true, clientState: 'Online' };
const appiumReplies = new Map([
  ['POST /wd/hub/session', {
    sessionId: 'unit-session',
    capabilities: { platformName: 'Android', 'appium:automationName': 'UiAutomator2' },
  }],
  ['GET /wd/hub/session/unit-session/contexts', ['NATIVE_APP', appiumContext]],
  ['POST /wd/hub/session/unit-session/context', null],
  ['POST /wd/hub/session/unit-session/execute/sync', appiumProbe],
  ['DELETE /wd/hub/session/unit-session', null],
]);
const appiumServer = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  const key = `${request.method} ${request.url}`;
  appiumRequests.push({ key, body: text ? JSON.parse(text) : null });
  const known = appiumReplies.has(key);
  response.writeHead(known ? 200 : 404, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({
    value: known ? appiumReplies.get(key) : { error: 'unknown command', message: key },
  }));
});
let appiumView;
try {
  appiumServer.listen(0, '127.0.0.1');
  await once(appiumServer, 'listening');
  const address = appiumServer.address();
  assert.ok(address && typeof address === 'object');
  appiumView = new WebView({ serial: 'android-unit', pkg: 'com.example.fsm' }, {
    appiumUrl: `http://127.0.0.1:${address.port}/wd/hub`,
    logLevel: 'error',
  });
  await appiumView.connect();
  assert.deepEqual(await appiumView.probeState(), appiumProbe);
  await appiumView.disconnect();
  assert.equal(appiumView.driver, null);
  assert.deepEqual(appiumRequests.map(({ key }) => key), [...appiumReplies.keys()]);
  assert.equal(appiumRequests[0].body.capabilities.alwaysMatch['appium:udid'], 'android-unit');
  assert.equal(appiumRequests[0].body.capabilities.alwaysMatch['appium:appPackage'], 'com.example.fsm');
  assert.deepEqual(appiumRequests[2].body, { name: appiumContext });
  assert.deepEqual(appiumRequests[3].body.args, []);
  assert.match(appiumRequests[3].body.script, /navigator\.onLine/);
} finally {
  try {
    if (appiumView?.driver) await appiumView.disconnect();
  } finally {
    appiumServer.closeAllConnections();
    await new Promise((resolve, reject) => {
      appiumServer.close((error) => error ? reject(error) : resolve());
    });
  }
}

console.log('device-adapter unit checks passed');
