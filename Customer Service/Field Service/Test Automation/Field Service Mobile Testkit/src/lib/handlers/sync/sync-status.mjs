import { isSyncNotificationPresent } from './sync-trigger.mjs';
import { classifyConnectivityStatus } from './connectivity-status.mjs';
import { escapeMarkdownCell } from '../../core/text.mjs';

const SYNC_MESSAGE_REGEX = /downloading|syncing|sync.*progress|preparing|applying/i;

export async function readWebSyncOverlay(page) {
  return page.evaluate((pattern) => {
    const container = document.querySelector('[data-id="global-notification-container"]');
    const message = document.querySelector('[data-id="global-notification-message"]');
    if (!container) return { present: false, text: null, percent: null, busy: false };
    const rect = container.getBoundingClientRect();
    const visible = rect.width > 0 && rect.height > 0;
    const text = message ? (message.textContent || '').trim() : (container.textContent || '').trim();
    const percent = text.match(/(\d+)\s*%/);
    return {
      present: visible,
      text,
      percent: percent ? Number(percent[1]) : null,
      busy: new RegExp(pattern, 'i').test(text),
    };
  }, SYNC_MESSAGE_REGEX.source);
}

export async function readSyncStatus({ device, page }) {
  const nativeSyncNotification = isSyncNotificationPresent(device);
  const webOverlay = await readWebSyncOverlay(page).catch((error) => ({
    present: false,
    text: null,
    percent: null,
    busy: false,
    error: String(error?.message || error),
  }));
  const connectivity = await page.evaluate(() =>
    document.querySelector('[data-id="offlineButton"]')?.getAttribute('aria-label') || null
  ).catch(() => null);
  const connectivityStatus = classifyConnectivityStatus(connectivity);
  const connected = connectivityStatus === 'connected' || connectivityStatus === 'pending-changes';
  const error = connectivityStatus === 'error';
  const refreshing = connectivityStatus === 'refreshing';
  const pendingChanges = connectivityStatus === 'pending-changes';
  const busy = nativeSyncNotification || webOverlay.busy || refreshing || pendingChanges;
  return {
    generatedAt: new Date().toISOString(),
    connectivity,
    connectivityStatus,
    connected,
    error,
    refreshing,
    pendingChanges,
    nativeSyncNotification,
    webOverlay,
    busy,
    ready: connected && !busy && !error,
  };
}

export async function waitForSyncReady({
  device,
  page,
  timeoutMs = 10 * 60 * 1_000,
  pollMs = 2_000,
  stableProbes = 2,
  onProgress = null,
} = {}) {
  const startedAt = Date.now();
  const samples = [];
  let readyStreak = 0;
  while (Date.now() - startedAt < timeoutMs) {
    const status = await readSyncStatus({ device, page });
    samples.push(status);
    onProgress?.(status);
    if (status.ready) {
      readyStreak++;
      if (readyStreak >= stableProbes) {
        return {
          ok: true,
          elapsedMs: Date.now() - startedAt,
          status,
          samples,
        };
      }
    } else {
      readyStreak = 0;
    }
    await page.waitForTimeout(pollMs);
  }
  return {
    ok: false,
    reason: 'sync-ready-timeout',
    elapsedMs: Date.now() - startedAt,
    status: samples.at(-1) || null,
    samples,
  };
}

export function renderSyncStatusMarkdown(status) {
  return [
    '# Field Service Mobile sync status',
    '',
    `Generated: ${status.generatedAt}`,
    '',
    '| Signal | Value |',
    '|---|---|',
    `| offline button | ${status.connectivity || '(missing)'} |`,
    `| ready | ${status.ready} |`,
    `| busy | ${status.busy} |`,
    `| native sync notification | ${status.nativeSyncNotification} |`,
    `| web overlay present | ${status.webOverlay.present} |`,
    `| web overlay busy | ${status.webOverlay.busy} |`,
    `| web overlay text | ${escapeMarkdownCell(status.webOverlay.text)} |`,
    `| web overlay percent | ${status.webOverlay.percent ?? ''} |`,
  ].join('\n');
}
