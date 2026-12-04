// src/demos/wait-for-sync.mjs
//
// Polls FSM's sync state and exits 0 when sync is fully idle. Useful as
// a precondition for any other demo or script that depends on synced data.
//
// Combined oracle: native SyncDbForegrndSvc notification + WebView overlay.
// See src/lib/sync-trigger.mjs `waitForSyncIdle` for the contract.
//
// Usage: node src/demos/wait-for-sync.mjs
import { AndroidDeviceAdapter, attachFsmCdp, waitForSyncIdle } from '../lib/index.mjs';

const log = (...a) => console.log(`[${new Date().toISOString().substring(11, 19)}]`, ...a);

const device = new AndroidDeviceAdapter();
log(`Device: ${device.serial}`);

let cdp = null;
try {
  ({ cdp } = await attachFsmCdp(device));
  log('CDP attached');
} catch (e) {
  log(`CDP not available (${e.message.slice(0, 80)}) — using native-only signal`);
}

try {
  const result = await waitForSyncIdle(device, {
    cdp,
    timeoutMs: 15 * 60 * 1000,
    pollMs: 2000,
    progressMs: 3000,
    onProgress: ({ percent, text, native }) => {
      const where = native ? 'native' : (text ? 'overlay' : 'idle');
      const pct = percent != null ? `${percent}%` : '';
      log(`  syncing (${where}) ${pct} ${text ? '— ' + text.slice(0, 60) : ''}`);
    },
  });
  log(`✓ sync idle (took ${Math.round(result.elapsedMs / 1000)}s)`);
  process.exit(0);
} catch (e) {
  log(`✗ ${e.message}`);
  process.exit(1);
} finally {
  if (cdp) cdp.close();
}
