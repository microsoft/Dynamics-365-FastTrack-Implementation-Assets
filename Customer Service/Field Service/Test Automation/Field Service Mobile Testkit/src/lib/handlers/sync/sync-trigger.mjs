

import { AndroidDeviceAdapter } from '../../device/android-device-adapter.mjs';
import { sleep } from '../../core/util.mjs';

/**
 * Launch FS Mobile via deep link with `forceOfflineDataSync=true`, optionally
 * targeting a specific record. Does NOT wait for the sync to complete — the
 * caller is expected to bracket the sync window with `startBracket` (see
 * data-transfer.mjs) and decide on the wait policy.
 *
 * @param {AndroidDeviceAdapter} device
 * @param {object} args
 * @param {string} args.orgUrl
 * @param {string} args.appId
 * @param {string} args.tenantId
 * @param {object} [args.record]
 * @returns {{ url: string, amStartOutput: string }}
 */
export function triggerSyncViaDeepLink(device, args) {
  const url = AndroidDeviceAdapter.buildDeepLink({ ...args, forceOfflineDataSync: true });
  const amStartOutput = device.startDeepLink(url);
  return { url, amStartOutput };
}


export function triggerInitialSync(device, args) {
  device.clearAppData();
  const url = AndroidDeviceAdapter.buildDeepLink({ ...args, forceOfflineDataSync: true, restartApp: true });
  const amStartOutput = device.startDeepLink(url);
  return { url, amStartOutput };
}

/**
 * Force-stop and relaunch the app via deep link without clearing data.
 * Useful for retrying a stalled sync without wiping local state.
 */
export async function relaunchViaDeepLink(device, args, settleMs = 500) {
  device.forceStop();
  await sleep(settleMs);
  return triggerSyncViaDeepLink(device, args);
}

// Notification channel emitted by FSM's sync DB foreground service. Empirically
// observed (2026-06-04) via `dumpsys notification --noredact`: a notification
// with this channel exists for the duration of a sync and disappears when the
// service stops. The notification id varies per run (Android-assigned); the
// channel name is the stable handle.
const SYNC_NOTIFICATION_CHANNEL = 'SyncDbForegrndSvc.model.powerapps.sdk';

// Visible HTML overlay element FSM mounts during sync. data-id observed
// 2026-06-04 mid-initial-sync; the message text follows the pattern
// "Downloading application data… NN%" (unicode ellipsis, NOT three dots).
const WEBVIEW_NOTIFICATION_CONTAINER = 'global-notification-container';
const WEBVIEW_NOTIFICATION_MESSAGE = 'global-notification-message';

// Phrases in the in-WebView overlay that indicate sync is still in progress.
// If the overlay is present but the message says something else (e.g. an info
// banner), we treat sync as idle. The unicode ellipsis is what FSM uses.
const SYNC_MESSAGE_REGEX = /downloading|syncing|sync.*progress|preparing|applying/i;

/**
 * Returns true if the FSM sync foreground service notification is currently
 * present on the device. This is the most reliable native-side signal that
 * sync is running.
 *
 * Detection: `dumpsys notification` contains both
 *   (a) the static `NotificationChannel` registry entry (always present once
 *       FSM has ever started — this is NOT the signal)
 *   (b) a live `NotificationRecord` with `Notification(channel=<our channel>`
 *       (only present while the foreground service is running — THIS is what
 *       we match)
 * The regex anchors on the `Notification(channel=` prefix to avoid the
 * registry false-positive that the substring search version had.
 *
 * @param {import('../../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
 */
export function isSyncNotificationPresent(device) {
  try {
    const out = device.shell('dumpsys notification --noredact');
    // Look for an active record: `Notification(channel=SyncDbForegrndSvc...)`
    return /Notification\(channel=SyncDbForegrndSvc\.model\.powerapps\.sdk/.test(out);
  } catch {
    return false;
  }
}

/**
 * Read the in-WebView sync overlay. Returns `{ present, text, percent }`. If
 * the overlay is gone, returns `{ present: false, text: null, percent: null }`.
 *
 * Requires a connected CDP client. Use without CDP via the device-only
 * `isSyncNotificationPresent` if you can't attach.
 *
 * @param {import('./cdp.mjs').CdpClient} cdp
 */
export async function readSyncOverlay(cdp) {
  const { evalInFsm } = await import('./cdp.mjs');
  const r = await evalInFsm(cdp, `
    (() => {
      const container = document.querySelector('[data-id="${WEBVIEW_NOTIFICATION_CONTAINER}"]');
      const message = document.querySelector('[data-id="${WEBVIEW_NOTIFICATION_MESSAGE}"]');
      if (!container) return { present: false, text: null };
      const rect = container.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0;
      const text = message ? (message.textContent || '').trim() : (container.textContent || '').trim();
      return { present: visible, text, x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) };
    })()
  `);
  if (!r || !r.present) return { present: false, text: null, percent: null };
  const m = (r.text || '').match(/(\\d+)\\s*%/);
  const percent = m ? parseInt(m[1], 10) : null;
  return { present: true, text: r.text, percent };
}

/**
 * Wait for FSM's sync activity to settle.
 *
 * Sync is considered "idle" when ALL of:
 *   - The native SyncDbForegrndSvc notification is absent (canonical signal)
 *   - If a CDP client is provided, the WebView overlay
 *     `[data-id="global-notification-container"]` is absent OR its message
 *     text doesn't match a sync phrase (an info banner doesn't count)
 *
 * The function reports progress at most once per `progressMs` interval via
 * `opts.onProgress({ percent, text, native })` if provided. Throws on
 * timeout — caller decides whether to retry or proceed.
 *
 * @param {import('../../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {object} [opts]
 * @param {import('./cdp.mjs').CdpClient} [opts.cdp]   — optional WebView signal
 * @param {number} [opts.timeoutMs]                     — default 10 min (initial sync can take this long)
 * @param {number} [opts.pollMs]                        — default 2000 ms
 * @param {number} [opts.stableProbes]                  — sync must be idle for N consecutive probes (default 2)
 * @param {number} [opts.progressMs]                    — min ms between progress callbacks (default 3000)
 * @param {(p: {percent: number|null, text: string|null, native: boolean}) => void} [opts.onProgress]
 */
export async function waitForSyncIdle(device, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 10 * 60 * 1000;
  const pollMs = opts.pollMs ?? 2000;
  const stableProbes = opts.stableProbes ?? 2;
  const progressMs = opts.progressMs ?? 3000;
  const onProgress = opts.onProgress;
  const cdp = opts.cdp;

  const start = Date.now();
  let idleStreak = 0;
  let lastReportAt = 0;

  while (Date.now() - start < timeoutMs) {
    const native = isSyncNotificationPresent(device);
    let overlayInProgress = false;
    let overlayText = null;
    let overlayPercent = null;
    if (cdp) {
      try {
        const o = await readSyncOverlay(cdp);
        if (o.present && o.text && SYNC_MESSAGE_REGEX.test(o.text)) {
          overlayInProgress = true;
          overlayText = o.text;
          overlayPercent = o.percent;
        }
      } catch { /* WebView may be reloading; treat as unknown but don't error out */ }
    }

    const busy = native || overlayInProgress;

    if (onProgress && (busy || idleStreak === 0) && Date.now() - lastReportAt >= progressMs) {
      onProgress({ percent: overlayPercent, text: overlayText, native });
      lastReportAt = Date.now();
    }

    if (busy) {
      idleStreak = 0;
    } else {
      idleStreak++;
      if (idleStreak >= stableProbes) return { ok: true, elapsedMs: Date.now() - start };
    }
    await sleep(pollMs);
  }
  throw new Error(`waitForSyncIdle: timed out after ${timeoutMs}ms`);
}
