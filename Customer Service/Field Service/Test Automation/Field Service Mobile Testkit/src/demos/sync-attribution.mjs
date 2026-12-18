

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import {
  AndroidDeviceAdapter,
  startBracket,
  triggerSyncViaDeepLink,
  formatNetstatsDiff,
  formatDuration,
  sleep,
  readFixtureConfig,
} from '../lib/index.mjs';

const { fixture } = readFixtureConfig();
const ORG_URL   = process.env.ORG_URL   ?? fixture.org.url;
const APP_ID    = process.env.APP_ID    ?? fixture.org.appId;
const TENANT_ID = process.env.TENANT_ID ?? fixture.org.tenantId;

const device = new AndroidDeviceAdapter();
console.log(`Device:  ${device.fingerprint()}`);
console.log(`App UID: ${device.getAppUid()}`);
console.log(`Org:     ${ORG_URL} / app=${APP_ID}\n`);

console.log('Opening attribution bracket...');
const bracket = startBracket(device);
console.log(`Pre-snapshot total: ${(bracket.pre.parsed.total / (1024 * 1024)).toFixed(2)} MB cumulative\n`);

console.log('Triggering forced refresh via deep link (forceOfflineDataSync=true)...');
const { url } = triggerSyncViaDeepLink(device, {
  orgUrl: ORG_URL,
  appId: APP_ID,
  tenantId: TENANT_ID,
});
console.log(`Launched: ${url}\n`);

const waitSeconds = process.env.WAIT_SECONDS ? Number(process.env.WAIT_SECONDS) : null;
let currentBracket = bracket;
let totalRx = 0;
let totalTx = 0;
let totalDurationMs = 0;
const segments = [];

if (waitSeconds && Number.isFinite(waitSeconds)) {
  console.log(`Waiting ${waitSeconds}s for sync to complete (WAIT_SECONDS override)...`);
  const tickEvery = 15;
  for (let elapsed = 0; elapsed < waitSeconds; elapsed += tickEvery) {
    await sleep(Math.min(tickEvery, waitSeconds - elapsed) * 1000);
    const { segment, next } = currentBracket.split();
    currentBracket = next;
    const b = segment.diff.buckets;
    const rx = b.wifi.rx + b.mobile.rx + b.other.rx;
    const tx = b.wifi.tx + b.mobile.tx + b.other.tx;
    totalRx += rx; totalTx += tx; totalDurationMs += segment.durationMs;
    segments.push({ elapsedS: elapsed + tickEvery, rx, tx, durationMs: segment.durationMs });
    console.log(`  +${elapsed + tickEvery}s  segment rx=${(rx / 1024).toFixed(0)} KB  tx=${(tx / 1024).toFixed(0)} KB`);
  }
} else {
  const rl = readline.createInterface({ input, output });
  await rl.question('Press Enter once the sync indicator settles in the app...');
  rl.close();
}

const finalSegment = currentBracket.close();
const fb = finalSegment.diff.buckets;
totalRx += fb.wifi.rx + fb.mobile.rx + fb.other.rx;
totalTx += fb.wifi.tx + fb.mobile.tx + fb.other.tx;
totalDurationMs += finalSegment.durationMs;

console.log(`\nfinal segment:`);
console.log(formatNetstatsDiff(finalSegment));
console.log(`\nTOTAL across ${segments.length + 1} segment(s):`);
console.log(`  rx:       ${(totalRx / (1024 * 1024)).toFixed(2)} MB`);
console.log(`  tx:       ${(totalTx / (1024 * 1024)).toFixed(2)} MB`);
console.log(`  combined: ${((totalRx + totalTx) / (1024 * 1024)).toFixed(2)} MB`);
console.log(`  duration: ${formatDuration(totalDurationMs)}`);
