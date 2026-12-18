// demos/storyboard-fsm-day.mjs — M-Storyboard slice-1 acceptance.
//
// Six scenes driving the Scheduled → Traveling → InProgress → Completed
// transition on WO-SPIN-2604-008. Each scene captures:
//   - PNG screenshot via Appium
//   - DOM dump of every [data-id] visible (the discovery primitive)
//   - aria oracle for offline button (connectivity state)
//   - document.title
//   - tap count (cumulative + per-scene)
//
// FIRST RUN IS A DISCOVERY RUN. We don't yet know FSM's selectors for the
// booking row or status field. The demo deliberately doesn't tap anything
// after the initial settle until the user wires real selectors. Output:
//   storyboard-output/<ts>/manifest.json  — scenes + DOM dumps
//   storyboard-output/<ts>/scene-NN-*.png
//
// Once we read the DOM dumps from run #1, swap the TODO blocks below for
// real `await wv.click('<data-id>')` calls and re-run.
//
// Prereqs:
//   - Appium running with: --allow-insecure=uiautomator2:chromedriver_autodownload
//   - FSM signed in on device, on the bookings grid
//   - Dedicated Android test device (ADB=/DEVICE_SERIAL= env override)

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  AndroidDeviceAdapter,
  WebView,
  CaptureSession,
  sleep,
  formatDuration,
  readFixtureConfig,
} from '../lib/index.mjs';

const { fixture: FIXTURE, path: FIXTURE_PATH } = readFixtureConfig();
const { url: ORG, appId: FSM_APP_ID, tenantId: TENANT_ID } = FIXTURE.org;

const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
const OUT_DIR = join('storyboard-output', RUN_ID);
mkdirSync(OUT_DIR, { recursive: true });

const device = new AndroidDeviceAdapter();
console.log(`Device: ${device.fingerprint()}`);
console.log(`Fixture: ${FIXTURE_PATH}`);
console.log(`Org:    ${ORG} (app ${FSM_APP_ID})`);
console.log(`Target: ${FIXTURE.target.name} (${FIXTURE.target.id}) on resource ${FIXTURE.resource.name}`);
console.log(`Out:    ${OUT_DIR}`);

console.log('\n--- Launching FSM (restart to land on home/bookings) ---');
const url = AndroidDeviceAdapter.buildDeepLink({
  orgUrl: ORG, appId: FSM_APP_ID, tenantId: TENANT_ID,
  restartApp: true, forceOfflineDataSync: false,
});
device.startDeepLink(url);
// Cold restart needs longer settle than warm. Poll until the WebView has
// something to show rather than guessing.
console.log('  waiting 25s for cold launch + home render...');
await sleep(25000);

console.log('\n--- Attaching WebView via Appium ---');
const wv = new WebView({ device });
await wv.connect();
console.log('  connected');

// FSM destroys + recreates the WebView page during initial route resolution,
// which kills the chromedriver session if we start interacting too early.
// Wait for the page to stabilise (same data-id count two probes in a row).
async function waitForStablePage(maxAttempts = 8, intervalMs = 1500) {
  let last = -1;
  let stable = 0;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const dump = await wv.dumpDataIds(50);
      console.log(`  stabilise probe ${i + 1}: ${dump.count} [data-id]`);
      if (dump.count > 0 && dump.count === last) {
        stable++;
        if (stable >= 1) return { ok: true, count: dump.count, probes: i + 1 };
      } else {
        stable = 0;
      }
      last = dump.count;
    } catch (e) {
      console.log(`  stabilise probe ${i + 1}: ERR ${(e.message || '').slice(0, 80)} — re-attaching`);
      try { await wv.attachWebView(); } catch { /* ignore */ }
      stable = 0; last = -1;
    }
    await sleep(intervalMs);
  }
  return { ok: false, lastCount: last };
}

const stab = await waitForStablePage();
console.log(`  page stable: ${JSON.stringify(stab)}`);

const cap = new CaptureSession({ label: 'fsm-day-storyboard', outDir: OUT_DIR });

async function captureScene(label, note, opts = {}) {
  const dump = await wv.dumpDataIds(200).catch(e => ({ count: 0, items: [], error: e.message }));
  const interactive = await wv.dumpInteractiveElements({ limit: 300 }).catch(e => ({ count: 0, items: [], error: e.message }));
  const state = await wv.probeState().catch(e => ({ error: e.message }));
  const tapCount = wv.tapCount;
  try {
    await cap.screenshot(wv, {
      label,
      note: `${label} — ${note}`,
      meta: {
        label,
        title: state.title,
        ariaConnectivity: state.ariaLabel,
        clientState: state.clientState,
        navigatorOnLine: state.navigatorOnLine,
        dataIdCount: dump.count,
        dataIds: dump.items,
        interactiveCount: interactive.count,
        interactive: interactive.items,
        ...(opts.meta ?? {}),
      },
    });
  } catch (e) {
    console.log(`  ⚠ screenshot failed for "${label}": ${(e.message || '').slice(0, 120)} — continuing`);
  }
  console.log(`  scene "${label}": ${dump.count} [data-id], ${interactive.count} interactive, title="${(state.title ?? '').slice(0, 60)}", aria="${state.ariaLabel}", taps=${tapCount}`);
  try { cap.writeManifest(); } catch { /* ignore */ }
}

const started = Date.now();

console.log('\n--- Scene 1: Home / bookings list ---');
await captureScene('home', 'After launch + 8s settle');

console.log('\n--- Scene 2: Open booking (WIRED: click row) ---');
// Booking rows render as role=button with multiline aria-label containing
// the booking's identifying text (WO number or customer name depending on
// org customisation). Match primarily on customer name; the date string
// format varies with FSM's agenda day picker so we don't constrain it.
const rowSelector = `[role="button"][aria-label*="${FIXTURE.target.ariaSubstring}"]`;
console.log(`  selector: ${rowSelector}`);
const row = await wv.driver.$(rowSelector);
if (!(await row.isExisting())) {
  console.log('  ⚠ row not found by selector — capturing scene as-is for discovery');
} else {
  await row.click();
  wv.tapCount++;
  console.log(`  tapped (tapCount=${wv.tapCount}), waiting for form to be ready (≤45s)`);
  const ready = await wv.waitForFormReady(45_000);
  console.log(`  form ready: ${ready.ok}  (spinner gone: ${ready.spinnerGone.ok}, form present: ${ready.formPresent.ok}, ${ready.elapsedMs}ms)`);
  // waitForFormReady returns when the DOM is up but Xrm onload handlers
  // may still be wiring — interacting too early causes Microsoft's own
  // BookableResourceBooking.Library.js to throw "Cannot read properties of
  // null (reading 'ui')". Wait for Xrm to fully hydrate.
  const fullyReady = await wv.waitForFormFullyReady({
    expectedEntity: 'bookableresourcebooking',
    timeoutMs: 30_000,
    stableProbes: 3,
    settleMs: 2000,
  });
  console.log(`  form fully ready: ${fullyReady.ok} (formType=${fullyReady.formType}, attrs=${fullyReady.attrCount}, ${fullyReady.elapsedMs}ms +${fullyReady.settleMs ?? 0}ms settle)`);
}
await captureScene('open-booking', `attempted ${FIXTURE.target.name}`);

async function dismissOverlay() {
  // Always dismiss any Script Error dialog first — these are modal and block
  // every other interaction in the WebView.
  try {
    const errs = await wv.dismissErrorDialogs();
    if (errs.count > 0) {
      console.log(`  dismissed ${errs.count} error dialog(s):`);
      for (const d of errs.dismissed) {
        const summary = (d.subtitle || d.detail_0 || '').slice(0, 120);
        const where = (d.detail_3 || d.detail_4 || '').slice(0, 80);
        console.log(`    - ${summary} ${where ? '(' + where + ')' : ''}`);
      }
    }
  } catch { /* ignore */ }
  try {
    const backdrop = await wv.driver.$('.fui-OverlayDrawer__backdrop');
    if (await backdrop.isExisting()) {
      await backdrop.click();
      wv.tapCount++;
      await sleep(500);
    }
  } catch { /* ignore */ }
}

async function selectStatus(targetStatusName) {
  await dismissOverlay();
  console.log(`  waiting for [data-id="bookingstatus.fieldControl_container"] (≤20s)`);
  const fieldWait = await wv.waitForSelectorCount({
    selector: '[data-id="bookingstatus.fieldControl_container"]',
    predicate: n => n >= 1,
    timeoutMs: 20_000,
    intervalMs: 400,
    label: 'bookingstatus-field',
  });
  if (!fieldWait.ok) {
    console.log(`  ⚠ status field never appeared (${fieldWait.elapsedMs}ms)`);
    return { ok: false, reason: 'field-missing' };
  }
  const field = await wv.driver.$('[data-id="bookingstatus.fieldControl_container"]');
  try {
    await field.click();
  } catch (e) {
    console.log(`  ⚠ field click intercepted: ${(e.message || '').slice(0, 80)}`);
    return { ok: false, reason: 'field-click-intercepted' };
  }
  wv.tapCount++;

  const statusId = FIXTURE.statuses[targetStatusName.replace(/\s+/g, '')];
  if (!statusId) return { ok: false, reason: 'unknown-status', targetStatusName };
  const optSelector = `[data-id="CC_BookingStatusControl_PanelOption_${statusId}"]`;
  console.log(`  waiting for option ${optSelector} (≤10s)`);
  const optWait = await wv.waitForSelectorCount({
    selector: optSelector,
    predicate: n => n >= 1,
    timeoutMs: 10_000,
    intervalMs: 200,
    label: `option-${targetStatusName}`,
  });
  if (!optWait.ok) return { ok: false, reason: 'option-never-appeared' };
  const opt = await wv.driver.$(optSelector);
  try {
    await opt.click();
  } catch (e) {
    return { ok: false, reason: 'option-click-intercepted', error: (e.message || '').slice(0, 80) };
  }
  wv.tapCount++;
  console.log(`  tapped "${targetStatusName}" (tapCount=${wv.tapCount})`);
  await sleep(1500);
  await dismissOverlay();
  return { ok: true, statusId };
}

async function commitForm(label = '') {
  console.log(`  saving form via wv.saveForm() ${label}`);
  const saveResult = await wv.saveForm(8000);
  if (!saveResult.ok) {
    console.log(`  ⚠ saveForm failed: ${saveResult.reason}`);
    const errs = await wv.dumpValidationErrors();
    if (errs.count > 0) {
      console.log(`  validation errors (${errs.count}):`);
      for (const item of errs.items.slice(0, 5)) {
        console.log(`    [${item.dataId || '?'}] ${item.text}`);
      }
    }
    return { ok: false, reason: saveResult.reason, saveResult, validationErrors: errs };
  }
  console.log(`  saved (settled, tapCount=${wv.tapCount})`);
  return { ok: true, saveResult };
}

async function changeStatus(targetStatusName) {
  const sel = await selectStatus(targetStatusName);
  if (!sel.ok) return sel;
  const save = await commitForm();
  if (!save.ok) return { ...save, statusId: sel.statusId };
  return { ok: true, statusId: sel.statusId, saveResult: save.saveResult };
}
async function safeScene(label, fn) {
  try {
    return await fn();
  } catch (e) {
    console.log(`  ⚠ scene "${label}" threw: ${(e.message || e).toString().slice(0, 120)}`);
    return { ok: false, reason: 'exception', error: (e.message || e).toString() };
  }
}

async function setEndTimeAfterStart(minutesAfter = 30) {
  const start = await wv.getAttribute('starttime');
  if (!start.ok || !start.value) {
    console.log(`  setEndTimeAfterStart: no starttime (${JSON.stringify(start)})`);
    return { ok: false, reason: 'no-start', start };
  }
  const startMs = new Date(start.value).getTime();
  const end = new Date(startMs + minutesAfter * 60_000);
  const result = await wv.setAttribute('endtime', end);
  console.log(`  setEndTimeAfterStart(${minutesAfter}m): start=${start.value} end=${end.toISOString()} ok=${result.ok}`);
  return result;
}

console.log('\n--- Scene 3: Change status → Traveling ---');
const r3 = await safeScene('status-traveling', () => changeStatus('Traveling'));
await captureScene('status-traveling', `result: ${JSON.stringify(r3)}`);

console.log('\n--- Scene 4: Change status → In Progress ---');
const r4 = await safeScene('status-inprogress', () => changeStatus('In Progress'));
await captureScene('status-inprogress', `result: ${JSON.stringify(r4)}`);

console.log('\n--- Scene 5: Pick Completed → fix endtime → save ---');
// FSM auto-overwrites starttime AND endtime to "now" the moment the status
// changes to Completed (same behaviour as InProgress). We have to set the
// endtime AFTER picking the option but BEFORE clicking Save.
const r5pick = await safeScene('completed-pick', () => selectStatus('Completed'));
const r5end  = await safeScene('completed-endtime', () => setEndTimeAfterStart(45));
const r5save = await safeScene('completed-save', () => commitForm('(completed)'));
const r5 = { pick: r5pick, endtime: r5end, save: r5save };
await captureScene('status-completed', `pick:${r5pick.ok} endtime:${r5end.ok} save:${r5save.ok}`);

console.log('\n--- Scene 6: Settled detail ---');
await sleep(2000);
await captureScene('settled', '2s post-transition settle');

const elapsed = Date.now() - started;
cap.writeManifest();

console.log('\n--- Cleanup ---');
await wv.disconnect();

console.log(`\n✓ Done in ${formatDuration(elapsed)}.`);
console.log(`  ${OUT_DIR}/manifest.json`);
console.log(`  total taps: ${wv.tapCount}`);
console.log('\nNext: open manifest.json, inspect dataIds per scene, wire real selectors into the TODO blocks above, re-run.');
