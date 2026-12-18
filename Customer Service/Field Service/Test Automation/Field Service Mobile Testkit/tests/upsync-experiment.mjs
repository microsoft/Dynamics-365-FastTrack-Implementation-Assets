// upsync-experiment.mjs — the measurement engine for the Async-vs-Sync upsync UX
// question, reframed by the user to: "does an in-flight background upsync block
// the UI when I save then navigate to another booking?"
//
// Per rep (one network condition, inject on/off):
//   1. open Booking A (07:00), form ready              [online]
//   2. read A's baseline; set a UNIQUE benign value    [oracle baseline]
//   3. (optional) inject an 800ms async OnSave handler
//   4. apply the network condition (latency / radios)
//   5. SAVE  -> saveReturnMs (local write, +awaited OnSave if any)
//   6. Back  -> homeReturnMs (UI responsive while upsync is in flight?)
//   7. open Booking B (08:00) -> bookingBOpenMs
//   8. confirm A's new value reached the server -> upsyncConfirmedMs
//      (offline rep: re-enable radios first, also record upsyncAfterReconnectMs)
//   9. restore good network, return to home for the next rep
//
// Transport: adb + CDP only (no Appium). Runnable directly with `node` for fast
// iteration; also driven by tests/upsync-onsave.spec.mjs (Playwright runner).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AndroidDialogAdapter, AndroidNetworkAdapter, CdpEvalChannel, AndroidDeviceAdapter, triggerSyncViaDeepLink, attachFsmCdp, sleep, readFixtureConfig,
} from '../src/lib/index.mjs';
import { FsmBookingPage } from '../src/lib/index.mjs';
import { applyCondition, restore, CONDITIONS } from '../src/lib/telemetry/index.mjs';
import { getToken, readBooking, waitForMiles } from '../src/lib/dataverse/oracle.mjs';
import { hostLocalDayTag, normalizeUpsyncMatrix } from './lib/upsync-config.mjs';
import { summariseUpsyncResults } from './lib/upsync-thresholds.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const BOOKING_A_START = '07:00 AM';   // M1-UPSYNC-...-01 (Scheduled, benign)
const BOOKING_B_START = '08:00 AM';   // M1-UPSYNC-...-02
const BOOKING_PREFIX = process.env.FSM_UPSYNC_BOOKING_PREFIX ?? 'M1-UPSYNC-';
const ONSAVE_DELAY_MS = 800;

/** @typedef {{ mode:'plain'|'inject', condition:string, rep:number }} Cell */

export async function runExperiment(opts = {}) {
  const { fixture: FIX, path: FIXTURE_PATH } = readFixtureConfig();
  const matrix = normalizeUpsyncMatrix({
    preset: opts.preset ?? 'smoke',
    modes: opts.modes,
    conditions: opts.conditions,
    reps: opts.reps,
    timeoutMinutes: opts.timeoutMinutes,
  });
  const { conditions, modes, reps } = matrix;
  const orgUrl = 'https://' + FIX.org.url;
  const { url, appId, tenantId } = { url: FIX.org.url, appId: FIX.org.appId, tenantId: FIX.org.tenantId };

  const runId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = opts.outDir ?? join(HERE, '..', 'benchmark-output', `upsync-${runId}`);
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, 'results.json');

  const log = (...a) => console.log(...a);
  const device = new AndroidDeviceAdapter();
  log('Device:', device.fingerprint());
  log('Org:   ', orgUrl);
  log('Fixture:', FIXTURE_PATH);
  log('Matrix:', modes.join('/'), '×', conditions.join('/'), '×', reps, 'reps');
  log('Out:   ', outDir);

  const fixtureDayTag = hostLocalDayTag();
  const fixturePrefix = `${BOOKING_PREFIX}${fixtureDayTag}-`;

  // A deep link does not start a sync on current FSM builds; a cold launch does.
  log('[setup] cold relaunch so FSM syncs and the booking list is fresh…');
  await device.terminateApp();
  await sleep(2000);
  await device.launchApp();
  await sleep(30000);
  // Slow devices can sit on the splash screen for minutes, so retry until a deadline rather than a fixed count.
  const debugRestoreDeadline = Date.now() + (opts.debugRestoreTimeoutMs ?? 600000);
  for (let attempt = 1; Date.now() < debugRestoreDeadline && device.hasWebViewSocket?.() === false; attempt += 1) {
    const recovery = await device.configureAppSettings({ remoteDebugging: true }).catch((e) => ({ ok: false, reason: String(e.message || e).slice(0, 120) }));
    log(`  no WebView debug socket; restore attempt ${attempt}:`, JSON.stringify(recovery));
    if (!recovery.ok || device.hasWebViewSocket?.() === false) await sleep(20000);
  }

  log('[setup] attach CDP…');
  let { cdp, page } = await attachFsmCdp(device);
  log('  page:', (page.title || '').slice(0, 50));
  let channel = new CdpEvalChannel(cdp);
  let bp = new FsmBookingPage(channel, {
    nativeDialogAdapter: new AndroidDialogAdapter({ device }),
  });

  // A failed initial download (e.g. error 2006) leaves the offline store empty until FSM's own Restart is pressed.
  const recoverSync = async (label) => {
    const health = await bp.recoverSyncError({ timeoutMs: 180000 }).catch((e) => ({ ok: false, error: String(e.message || e).slice(0, 120) }));
    log(`  sync health (${label}):`, JSON.stringify({ ok: health.ok, recovered: health.recovered, before: health.before?.text, code: health.before?.errorCode, after: health.after?.text, error: health.error }));
    return health;
  };
  // After a profile swap the initial download can take minutes; wait for the drawer to read Ready.
  log('[setup] sync health gate…');
  const syncDeadline = Date.now() + 600000;
  while (Date.now() < syncDeadline) {
    const health = await bp.readSyncHealth().catch(() => ({ state: 'unknown' }));
    log('  sync state:', health.state, health.text || '');
    if (health.state === 'ready') break;
    if (health.state === 'error') await recoverSync('initial');
    await sleep(10000);
  }

  log('[setup] wait for Connected…');
  const conn = await bp.waitForConnected(120000);
  log('  connectivity:', await bp.connectivity(), '(waited', conn.elapsedMs + 'ms)');
  log('[setup] discover seeded bookings from the mobile offline store…');
  // FSM reloads the SPA after the first sync, so a failed gate recovers sync, re-acquires the page and retries.
  let offlineFixtures;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    offlineFixtures = await bp.waitForOfflineBookingsByPrefix(fixturePrefix, {
      minCount: 2,
      timeoutMs: 120000,
    });
    if (offlineFixtures.ok) break;
    log(`  offline gate attempt ${attempt} failed; recovering sync and re-acquiring page`);
    await recoverSync(`attempt ${attempt}`);
    await sleep(15000);
    const reacquired = await attachFsmCdp(device);
    cdp = reacquired.cdp;
    channel = new CdpEvalChannel(cdp);
    bp = new FsmBookingPage(channel, { nativeDialogAdapter: new AndroidDialogAdapter({ device }) });
    await bp.waitForConnected(120000).catch(() => {});
  }
  if (!offlineFixtures.ok) {
    throw new Error(`Seeded upsync bookings were not available offline: ${JSON.stringify(offlineFixtures)}`);
  }
  const bookingA = offlineFixtures.value.records.find((record) =>
    record.name.startsWith(`${fixturePrefix}01`)
  );
  const bookingB = offlineFixtures.value.records.find((record) =>
    record.name.startsWith(`${fixturePrefix}02`)
  );
  if (!bookingA || !bookingB) {
    throw new Error(`Offline fixture set did not contain ${fixturePrefix}01 and ${fixturePrefix}02.`);
  }
  log('  booking A:', bookingA.name, bookingA.id);
  log('  booking B:', bookingB.name, bookingB.id);
  await bp.dismissUnavailableRecord();
  const homeSetup = await bp.ensureHome();
  log('  ensureHome:', JSON.stringify(homeSetup));
  const primedRows = await bp.primeBookingRows([bookingA.id, bookingB.id], 180000);
  if (!primedRows.ok) {
    throw new Error(`Upsync fixtures are offline but not openable from the Booking list: ${JSON.stringify(primedRows)}`);
  }
  log('  UI rows:', primedRows.mappings.map((mapping) => mapping.aria.split('\n')[0]).join(' / '));

  log('[setup] token for post-save server confirmation…');
  const token = getToken('msal');
  log('  token acquired (len', token.length + ')');

  const results = [];
  let seq = Math.floor(Date.now() / 1000) % 100000;   // run-scoped unique base for miles
  const writeResults = (partial = true) => {
    const summary = summariseUpsyncResults(results, matrix);
    const payload = {
      runId,
      orgUrl,
      matrix,
      conditionSpecs: CONDITIONS,
      partial,
      results,
      summary,
    };
    writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
    return payload;
  };

  for (const mode of modes) {
    for (const condition of conditions) {
      for (let rep = 1; rep <= reps; rep++) {
        seq++;
        const milesValue = seq;
        const cell = { mode, condition, rep, milesValue };
        log(`\n=== ${mode} | ${condition} | rep ${rep}/${reps} (miles=${milesValue}) ===`);
        try {
          const r = await runRep({ device, cdp, bp, orgUrl, token, cell, bookingA, bookingB });
          results.push({ ...cell, ...r });
          log('  ->', JSON.stringify(r));
        } catch (e) {
          log('  ! rep failed:', (e.message || e).toString().slice(0, 160));
          results.push({ ...cell, ok: false, error: (e.message || e).toString() });
        }
        writeResults(true);
        // Always restore to a clean online state before the next rep.
        await restore(cdp, device);
        await sleep(1500);
        // Return to the home list for the next open (handles ending on any form).
        const back = await bp.ensureHome();
        if (!back.ok) log('  ⚠ not on home after rep; next open may retry');
      }
    }
  }

  log('\n[teardown] restore + close…');
  await restore(cdp, device);
  cdp.close();

  const payload = writeResults(false);
  log('\nWrote', jsonPath);
  printSummary(payload.summary);
  return payload;
}

async function runRep({ device, cdp, bp, orgUrl, token, cell, bookingA, bookingB }) {
  // 1. open Booking A (online, unshaped)
  const openA = await bp.openBookingFromListById(bookingA.id, 45000);
  if (!openA.ok) throw new Error(`open Booking A failed: ${JSON.stringify(openA)}`);
  const bookingAId = openA.id;

  // 2. baseline (host-side read is independent of device radios)
  const baseline = await readBooking(orgUrl, token, bookingAId);

  // 3. inject async OnSave delay if this is the inject mode
  if (cell.mode === 'inject') {
    await bp.clearOnSaveDelay();
    const inj = await bp.injectOnSaveDelay(ONSAVE_DELAY_MS);
    if (!inj?.ok) throw new Error('OnSave inject failed');
  } else {
    await bp.clearOnSaveDelay();
  }

  // 4. dirty the benign field to this rep's unique value
  let dirty = await bp.dirtyBenignField(cell.milesValue);
  if (dirty?.ok && !dirty.dirty) {
    // If a prior failed/partial rep already left the same value locally, choose
    // a unique fallback value for this attempt.
    cell.milesValue = cell.milesValue + 100000;
    dirty = await bp.dirtyBenignField(cell.milesValue);
  }
  if (!dirty?.ok || !dirty.dirty) throw new Error(`dirty field failed: ${JSON.stringify(dirty)}`);

  // 5. apply the network condition just before save+nav
  const spec = await applyCondition(cdp, device, cell.condition);
  await sleep(1200);   // let the radio/latency change settle

  const t0 = Date.now();

  // 6. SAVE -> saveReturnMs (measured inside the page)
  const save = await bp.save(60000);
  if (!save?.ok) throw new Error(`save failed: ${JSON.stringify(save)}`);

  // 7. Back -> homeReturnMs
  const back = await bp.backToHome(45000);
  if (!back.ok) throw new Error(`back to home failed: ${JSON.stringify(back)}`);

  // 8. open Booking B -> bookingBOpenMs
  const openB = await bp.openBookingFromListById(bookingB.id, 60000);
  if (!openB.ok) throw new Error(`open Booking B failed: ${JSON.stringify(openB)}`);

  // 9. upsync confirmation
  let upsync, upsyncAfterReconnectMs = null;
  if (cell.condition === 'offline') {
    // Save+nav happened offline. Wait for a real Android default network, then
    // use FSM's rendered Check for updates command so recovery is deterministic.
    const tReconnect = Date.now();
    const reconnect = await new AndroidNetworkAdapter({ device }).goOnline();
    if (!reconnect.ok) throw new Error(`network reconnect failed: ${JSON.stringify(reconnect)}`);
    const syncTrigger = await bp.triggerCheckForUpdates(60_000);
    if (!syncTrigger.ok) throw new Error(`check for updates failed: ${JSON.stringify(syncTrigger)}`);
    upsync = await waitForMiles(orgUrl, token, bookingAId, cell.milesValue, t0, { timeoutMs: 180000 });
    upsyncAfterReconnectMs = upsync.ok ? Date.now() - tReconnect : null;
    await bp.closeOfflineStatusDrawer().catch(() => {});
  } else {
    upsync = await waitForMiles(orgUrl, token, bookingAId, cell.milesValue, t0, { timeoutMs: 180000 });
  }
  if (!upsync.ok) throw new Error(`upsync confirmation failed: ${JSON.stringify(upsync)}`);

  // clean up injected handler reference (form B is fresh, but be safe on next A open)
  await bp.clearOnSaveDelay().catch(() => {});

  return {
    ok: true,
    conditionLabel: spec.label,
    bookingAId,
    baselineMiles: baseline.miles ?? null,
    saveReturnMs: save.ms,
    homeReturnMs: back.ok ? back.elapsedMs : null,
    homeOk: back.ok,
    bookingBOpenMs: openB.ok ? openB.elapsedMs : null,
    bookingBOk: openB.ok,
    upsyncConfirmedMs: upsync.ok ? upsync.elapsedMs : null,
    upsyncOk: upsync.ok,
    upsyncAfterReconnectMs,
  };
}

function printSummary(summary) {
  console.log('\n=== SUMMARY (p50 / p95, ms) ===');
  const hdr = ['mode', 'condition', 'n', 'saveReturn', 'homeReturn', 'openB', 'upsync'];
  console.log(hdr.join('\t'));
  for (const e of summary) {
    const fmt = m => e[m].p50 == null ? '-' : `${e[m].p50}/${e[m].p95}`;
    console.log([e.mode, e.condition, e.n, fmt('saveReturnMs'), fmt('homeReturnMs'), fmt('bookingBOpenMs'), fmt('upsyncConfirmedMs')].join('\t'));
  }
}

// --- CLI -------------------------------------------------------------------

function parseArgs(argv) {
  const o = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--reps') o.reps = parseInt(argv[++i], 10);
    else if (a === '--conditions') o.conditions = argv[++i].split(',');
    else if (a === '--modes') o.modes = argv[++i].split(',');
    else if (a === '--out') o.outDir = argv[++i];
    else if (a === '--preset') o.preset = argv[++i];
  }
  return o;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runExperiment(parseArgs(process.argv))
    .then(() => process.exit(0))
    .catch(e => { console.error('EXPERIMENT FAILED:', e); process.exit(1); });
}
