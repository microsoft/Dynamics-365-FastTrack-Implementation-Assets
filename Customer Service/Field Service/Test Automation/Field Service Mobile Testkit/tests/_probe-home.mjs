// _probe-home.mjs — THROWAWAY. Validates the CDP-only interaction primitives
// the upsync test needs, so we design the engine against reality not guesses:
//   1. force a sync so the 4 new M1-UPSYNC bookings land on the device
//   2. attach CDP, enumerate the home booking rows (expect hero + 4)
//   3. open the hero booking via a CDP DOM click, wait for form-ready
//   4. enumerate editable Xrm attributes -> pick a benign field to dirty
//   5. discover the "back to home" control on the form
// Pure adb + CDP. No Appium.

import {
  AndroidDeviceAdapter, triggerSyncViaDeepLink, waitForSyncIdle,
  attachFsmCdp, evalInFsm, sleep, readFixtureConfig,
} from '../src/lib/index.mjs';

const { fixture: FIX, path: FIXTURE_PATH } = readFixtureConfig();
const { url: orgUrl, appId, tenantId } = FIX.org;

const device = new AndroidDeviceAdapter();
console.log('Device:', device.fingerprint());
console.log('Fixture:', FIXTURE_PATH);

console.log('\n[1] Force sync (deep link) so new bookings land...');
triggerSyncViaDeepLink(device, { orgUrl, appId, tenantId });
// NOTE: on this device/build the SyncDbForegrndSvc notification stayed active
// for >5min (persistent foreground service, or a long whole-profile refresh).
// For the probe we don't gate on sync-idle — the row delta lands quickly.
const SETTLE_MS = 45000;
console.log(`  settling ${SETTLE_MS / 1000}s for launch + delta...`);
await sleep(SETTLE_MS);

console.log('\n[2] Attach CDP + enumerate home rows...');
const { cdp, page } = await attachFsmCdp(device);
console.log('  page title:', page.title, '| url:', page.url.slice(0, 60));

const rows = await evalInFsm(cdp, `
  (() => {
    const els = [...document.querySelectorAll('[role="button"][aria-label]')]
      .filter(e => /booked|Status:/i.test(e.getAttribute('aria-label') || ''));
    return { count: els.length, labels: els.map(e => (e.getAttribute('aria-label')||'').replace(/\\s+/g,' ').slice(0,90)) };
  })()
`);
console.log('  booking-like rows:', rows.count);
for (const l of rows.labels) console.log('    -', l);

console.log('\n[3] Open hero booking via CDP click...');
const heroSub = FIX.target.ariaSubstring;
const clicked = await evalInFsm(cdp, `
  (() => {
    const el = [...document.querySelectorAll('[role="button"][aria-label]')]
      .find(e => (e.getAttribute('aria-label')||'').includes(${JSON.stringify(heroSub)}));
    if (!el) return { ok:false, reason:'row-not-found' };
    el.scrollIntoView(); el.click();
    return { ok:true, aria:(el.getAttribute('aria-label')||'').slice(0,80) };
  })()
`);
console.log('  click:', JSON.stringify(clicked));

let formReady = null;
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  formReady = await evalInFsm(cdp, `
    (() => {
      const root = document.querySelector('[data-id="editFormRoot"]');
      const X = window.Xrm;
      let entity=null, attrs=0, ready=false;
      try {
        const fc = X && X.Page;
        if (fc && fc.data && fc.data.entity) {
          entity = fc.data.entity.getEntityName();
          attrs = fc.data.entity.attributes.getLength();
          ready = true;
        }
      } catch(e) {}
      return { root: !!root, entity, attrs, ready, title: document.title };
    })()
  `).catch(e => ({ err: e.message }));
  console.log(`  probe ${i + 1}:`, JSON.stringify(formReady));
  if (formReady && formReady.ready && formReady.entity === 'bookableresourcebooking' && formReady.attrs > 0) break;
}

console.log('\n[4] Enumerate editable attributes...');
const attrs = await evalInFsm(cdp, `
  (() => {
    const fc = window.Xrm && window.Xrm.Page;
    if (!fc) return { err:'no Xrm.Page' };
    const out = [];
    fc.data.entity.attributes.forEach(a => {
      let rl='?'; try { rl = a.getRequiredLevel(); } catch(e){}
      let controls = 0; try { controls = a.controls.getLength(); } catch(e){}
      let disabled = null;
      try { const c = a.controls.get(0); disabled = c ? c.getDisabled() : null; } catch(e){}
      out.push({ name:a.getName(), type:a.getAttributeType(), required:rl, controls, disabled });
    });
    return { count: out.length, attrs: out };
  })()
`);
console.log('  attribute count:', attrs.count);
for (const a of (attrs.attrs || [])) {
  console.log(`    ${a.name}  type=${a.type} req=${a.required} controls=${a.controls} disabled=${a.disabled}`);
}

console.log('\n[5] Discover back-to-home control (data-ids with back/nav hints)...');
const backCandidates = await evalInFsm(cdp, `
  (() => {
    const hits = [];
    document.querySelectorAll('[data-id],[aria-label],button').forEach(e => {
      const id = e.getAttribute('data-id') || '';
      const al = e.getAttribute('aria-label') || '';
      if (/back|home|nav|close|breadcrumb/i.test(id + ' ' + al)) {
        hits.push({ dataId:id, aria:al.slice(0,50), tag:e.tagName });
      }
    });
    return hits.slice(0, 25);
  })()
`);
for (const h of backCandidates) console.log('    -', JSON.stringify(h));

cdp.close();
console.log('\nProbe done.');
