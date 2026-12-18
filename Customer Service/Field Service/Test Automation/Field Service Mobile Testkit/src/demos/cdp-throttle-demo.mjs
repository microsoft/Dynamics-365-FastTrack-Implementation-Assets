
import {
  AndroidDeviceAdapter,
  applyCdpProfile,
  attachFsmCdp,
  evalInFsm,
  getProfile,
  sleep,
} from '../lib/index.mjs';

const SAMPLES = 5;
const RECOVERY_SAMPLES = 3;
const SHAPE_DELTA_FLOOR_MS = 800;  // anything less = CDP not actually shaping FSM

const log = (...a) => console.log(`[${new Date().toISOString().substring(11, 23)}]`, ...a);

let nonce = 0;
async function measureRtt(cdp) {
  const id = `${Date.now()}-${++nonce}`;
  const expr = `
    (async () => {
      const t0 = performance.now();
      try {
        const opts = "?$select=fullname&$top=1&$filter=fullname ne '${id}'";
        const r = await Xrm.WebApi.online.retrieveMultipleRecords('systemuser', opts);
        return { ok: true, ms: Math.round(performance.now() - t0), n: (r.entities || []).length };
      } catch (e) {
        return { ok: false, ms: Math.round(performance.now() - t0), error: String(e && (e.message || e)).slice(0, 200) };
      }
    })()
  `;
  return evalInFsm(cdp, expr);
}

function p50(arr) {
  const ok = arr.filter(r => r.ok).map(r => r.ms).sort((a, b) => a - b);
  return ok.length ? ok[Math.floor(ok.length / 2)] : null;
}

async function main() {
  const device = new AndroidDeviceAdapter();
  log(`Device: ${device.serial}`);
  const { cdp, page, port } = await attachFsmCdp(device);
  log(`Attached to page "${page.title || page.url.substring(0, 60)}" via :${port}`);

  try {
    log('Warm-up (1 call, discarded)');
    await measureRtt(cdp);

    log('=== Baseline (no shaping) ===');
    const baseline = [];
    for (let i = 0; i < SAMPLES; i++) {
      const r = await measureRtt(cdp);
      baseline.push(r);
      log(`  baseline-${i}: ${r.ok ? 'ok' : 'fail'} ${r.ms}ms`);
    }
    const basePct = p50(baseline);
    log(`baseline p50: ${basePct}ms`);

    const lag1000 = getProfile('lag-1000');
    log(`=== Shaped: ${lag1000.name} (+${lag1000.lagMs}ms) ===`);
    await applyCdpProfile(cdp, lag1000);
    await sleep(500);
    const shaped = [];
    for (let i = 0; i < SAMPLES; i++) {
      const r = await measureRtt(cdp);
      shaped.push(r);
      log(`  shaped-${i}: ${r.ok ? 'ok' : 'fail'} ${r.ms}ms`);
    }
    const shapedPct = p50(shaped);
    log(`shaped p50: ${shapedPct}ms`);

    log('=== Recovery (release shaping) ===');
    await applyCdpProfile(cdp, getProfile('baseline'));
    await sleep(500);
    const recovery = [];
    for (let i = 0; i < RECOVERY_SAMPLES; i++) {
      const r = await measureRtt(cdp);
      recovery.push(r);
      log(`  recovery-${i}: ${r.ok ? 'ok' : 'fail'} ${r.ms}ms`);
    }
    const recPct = p50(recovery);
    log(`recovery p50: ${recPct}ms`);

    const delta = (shapedPct ?? 0) - (basePct ?? 0);
    log('');
    log(`SUMMARY  base=${basePct}ms  shaped=${shapedPct}ms  recovery=${recPct}ms  delta=${delta}ms`);
    if (delta < SHAPE_DELTA_FLOOR_MS) {
      log(`FAIL: shape delta ${delta}ms is below sanity floor ${SHAPE_DELTA_FLOOR_MS}ms`);
      log('CDP throttle may not be reaching FSM — check the field-service-mobile skill for known CDP gotchas');
      process.exitCode = 1;
    } else {
      log('PASS — CDP latency knob is shaping FSM Dataverse calls as expected');
    }
  } finally {
    try { await applyCdpProfile(cdp, getProfile('baseline')); } catch {}
    cdp.close();
  }
}

main().catch(e => { console.error('FATAL:', e.stack || e.message); process.exit(2); });
