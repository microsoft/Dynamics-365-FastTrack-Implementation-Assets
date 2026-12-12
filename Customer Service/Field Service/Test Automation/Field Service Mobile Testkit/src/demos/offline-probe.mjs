

import {
  AndroidDeviceAdapter,
  WebView,
  goOffline,
  goOnline,
  summariseRtts,
  detectAriaTransitions,
  sleep,
} from '../lib/index.mjs';

const device = new AndroidDeviceAdapter();
console.log(`Device: ${device.fingerprint()}`);

const webView = new WebView(device);
console.log(`Connecting to Appium at ${webView.appiumUrl}...`);
await webView.connect();
console.log(`WebView attached.\n`);

console.log('--- 1. State probe ---');
const state = await webView.probeState();
console.log(JSON.stringify(state, null, 2));

console.log('\n--- 2. Baseline RTTs (5 over 30s) ---');
const baseline = [];
for (let i = 0; i < 5; i++) {
  const r = await webView.measureRtt(`baseline-${i}`, 10_000);
  baseline.push(r);
  console.log(`  baseline-${i}: ${r.status} ${r.elapsedMs}ms`);
  if (i < 4) await sleep(5_000);
}
console.log('Summary:', summariseRtts(baseline));

console.log('\n--- 3. 5-second airplane drop with sampler ---');
const sampler = webView.startSampler(500);
await sleep(1_000);
console.log('Going offline...');
await goOffline(webView);
await sleep(5_000);
console.log('Going online...');
await goOnline(webView);
await sleep(8_000);  // recovery window
const samples = await sampler.stop();
const transitions = detectAriaTransitions(samples);
console.log(`Samples: ${samples.length}`);
console.log('ARIA transitions:');
for (const t of transitions) {
  console.log(`  ${new Date(t.at).toISOString().substring(11, 23)}  ${t.from ?? '(start)'} → ${t.to}`);
}

console.log(`\nTap count for the session: ${webView.tapCount}`);
await webView.disconnect();
console.log('Disconnected.');
