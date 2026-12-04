

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  AndroidDeviceAdapter,
  assertMeasurable,
  softUnplug,
  restoreBattery,
  resetBatterystats,
  startBatterySampler,
  dumpBatterystatsForApp,
  extractAppMah,
  summariseSeries,
  sleep,
  formatDuration,
} from '../lib/index.mjs';

const DURATION_S = Number(process.env.DURATION_S ?? 60);
const ALLOW_ON_CHARGER = process.env.ALLOW_ON_CHARGER === '1';

const device = new AndroidDeviceAdapter();
console.log(`Device: ${device.fingerprint()}`);

console.log('\n--- Pre-flight hygiene ---');
try {
  const pre = assertMeasurable(device, { allowOnCharger: ALLOW_ON_CHARGER });
  console.log(`  battery: ${pre.level_pct}%  temp: ${pre.temperature_C}°C  onCharger: ${pre.onCharger}`);
} catch (e) {
  console.log(`⚠ ${e.message}`);
  if (!ALLOW_ON_CHARGER) {
    console.log('  Pass ALLOW_ON_CHARGER=1 to bypass (results will be useless but library smoke-tests).');
    process.exit(1);
  }
}

console.log('\n--- Soft-unplug + reset ---');
softUnplug(device);
resetBatterystats(device);
console.log('  done. cable stays in for adb.');

console.log(`\n--- Sampling at 1 Hz for ${DURATION_S}s ---`);
const sampler = startBatterySampler(device, 1000);
const startTs = Date.now();
for (let i = 0; i < DURATION_S; i += 10) {
  await sleep(Math.min(10_000, (DURATION_S - i) * 1000));
  const recent = sampler.samples.slice(-10);
  const curs = recent.map(s => s.current_uA).filter(Number.isFinite);
  const avg = curs.length ? Math.abs(curs.reduce((a, b) => a + b, 0) / curs.length) / 1000 : null;
  console.log(`  +${Math.min(i + 10, DURATION_S)}s  level=${recent.at(-1)?.level}%  temp=${recent.at(-1)?.temp_C}°C  mean|I|=${avg?.toFixed(1) ?? '—'} mA`);
}
const samples = await sampler.stop();
const elapsedMs = Date.now() - startTs;

console.log('\n--- Pulling batterystats for FSM ---');
const { summary } = dumpBatterystatsForApp(device);
const app = extractAppMah(device, summary);
console.log(`  app UID:     ${app.app_uid_str ?? '—'}`);
console.log(`  app mAh:     ${app.app_mAh ?? '—'}`);
console.log(`  total mAh:   ${app.total_mAh ?? '—'}`);
console.log(`  app share:   ${app.app_share_pct?.toFixed(1) ?? '—'}%`);

console.log('\n--- Restoring battery state ---');
restoreBattery(device);

const series = summariseSeries(samples.map(s => s.current_uA));
console.log('\n--- current_now summary (signed-corrected magnitude) ---');
console.log(series ?? '  (no readable current_now path)');

const outDir = 'battery-output';
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `baseline-${new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19)}.json`);
writeFileSync(outFile, JSON.stringify({
  device: { fingerprint: device.fingerprint(), pkg: device.pkg, uid: device.getAppUid() },
  workload: 'idle-foreground',
  durationMs: elapsedMs,
  samples,
  app,
  currentSummary: series,
}, null, 2));
console.log(`\nSaved: ${outFile}`);
console.log(`Duration: ${formatDuration(elapsedMs)} — samples: ${samples.length}`);
