// demos/storyboard-skeleton.mjs — slice-3 acceptance + M-Storyboard scaffold.
//
// Captures a short visual sequence with every scene labelled, timestamped,
// and tap-counted. Produces an outDir like:
//
//   storyboard-2026-05-28T13-15-00/
//     001-home.png
//     002-open-booking.png
//     003-travelling.png
//     recording.mp4   (optional, single-segment <180s)
//     manifest.json
//
// The manifest.json is the source-of-truth that the eventual HTML renderer
// will consume. Stable shape: { label, startedAt, finishedAt, events: [...] }.
//
// This demo only takes screenshots (no taps yet) so it's safe to run without
// any booking data — perfect for validating capture lifecycle on-device.
//
// Run (device + Appium + remote-debug ON):
//   appium --allow-insecure=uiautomator2:chromedriver_autodownload
//   node src/demos/storyboard-skeleton.mjs
//
// With screenrecord:
//   RECORD=1 node src/demos/storyboard-skeleton.mjs

import { join } from 'node:path';
import {
  AndroidDeviceAdapter,
  WebView,
  CaptureSession,
  sleep,
} from '../lib/index.mjs';

const tsLabel = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
const device = new AndroidDeviceAdapter();
const webView = new WebView(device);
const session = new CaptureSession({
  outDir: join('storyboard-output', tsLabel),
  label: 'OOB FSM smoke storyboard',
});

console.log(`Device:  ${device.fingerprint()}`);
console.log(`Out dir: ${session.outDir}\n`);

await webView.connect();
console.log('WebView attached.');

let recorder = null;
if (process.env.RECORD === '1') {
  console.log('Starting screenrecord (180s ceiling)...');
  recorder = session.startScreenRecord(device, { label: 'session', timeLimitS: 60 });
}

session.mark('scene-1-home', 'Booking list — entry point');
await session.screenshot(webView, { label: 'home', note: 'Booking list as opened' });
await sleep(2_000);

session.mark('scene-2-probe', 'Sampling app state');
const state = await webView.probeState();
console.log('  state:', state.ariaLabel, '/', state.clientState);
await session.screenshot(webView, {
  label: 'state-snapshot',
  note: `aria=${state.ariaLabel} clientState=${state.clientState}`,
  meta: state,
});
await sleep(2_000);

session.mark('scene-3-end', 'Closing the storyboard');
await session.screenshot(webView, { label: 'end', note: 'Final frame' });

if (recorder) {
  console.log('Stopping screenrecord, pulling mp4...');
  const mp4 = await recorder.stop();
  console.log(`  saved: ${mp4}`);
}

const manifestPath = await session.writeManifest();
console.log(`\nmanifest:    ${manifestPath}`);
console.log(`events:      ${session.events.length}`);
console.log(`tap count:   ${webView.tapCount}`);

await webView.disconnect();
console.log('Disconnected.');
