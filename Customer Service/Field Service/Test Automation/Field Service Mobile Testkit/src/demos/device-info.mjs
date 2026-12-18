// demos/device-info.mjs — smoke test for the M1 device primitive.
//
// Run:   node src/demos/device-info.mjs
//
// Verifies: adb discovery, device serial resolution, package lookup, UID
// resolution, WebView socket presence, basic shell calls.

import { AndroidDeviceAdapter, formatBytes, readFixtureConfig } from '../lib/index.mjs';

const device = new AndroidDeviceAdapter();

console.log(`adb:        ${device.adb}`);
console.log(`serial:     ${device.serial}`);
console.log(`pkg:        ${device.pkg}`);
console.log(`fingerprint: ${device.fingerprint()}`);
console.log(`app uid:    ${device.getAppUid()}`);
console.log(`webview:    ${device.hasWebViewSocket() ? 'socket exposed (remote debugging ON)' : 'no socket (remote debugging OFF or app not running)'}`);

// Demonstrate the deep-link builder (does NOT launch).
const { fixture } = readFixtureConfig();
const url = AndroidDeviceAdapter.buildDeepLink({
  orgUrl: fixture.org.url,
  appId: fixture.org.appId,
  tenantId: fixture.org.tenantId,
});
console.log(`\nexample deep-link URL (not launched):`);
console.log(`  ${url}`);
console.log(`  length: ${formatBytes(url.length)}`);
