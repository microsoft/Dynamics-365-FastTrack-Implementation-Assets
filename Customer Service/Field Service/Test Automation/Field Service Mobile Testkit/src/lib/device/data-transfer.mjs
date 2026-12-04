

import { formatBytes } from '../core/util.mjs';

/** @typedef {{ rx: number, tx: number }} ByteCount */
/** @typedef {{ wifi: ByteCount, mobile: ByteCount, other: ByteCount }} Buckets */
/** @typedef {{ uid: number, buckets: Buckets, total: number }} NetstatsSnapshot */

/**
 * Capture a netstats snapshot for one UID.
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {number} [uid] Defaults to FS Mobile's UID on the device.
 * @returns {{ ts: number, uid: number, raw: string, parsed: NetstatsSnapshot }}
 */
export function snapshotNetstats(device, uid) {
  const resolvedUid = uid ?? device.getAppUid();
  // Historical UID buckets can otherwise lag behind a short sync measurement.
  const poll = device.shell('dumpsys netstats --poll');
  if (!/^Forced poll\s*$/m.test(poll)) {
    throw new Error(`Could not refresh Android network counters: ${String(poll).trim()}`);
  }
  const raw = device.shell('dumpsys netstats detail');
  return {
    ts: Date.now(),
    uid: resolvedUid,
    raw,
    parsed: parseNetstats(raw, resolvedUid),
  };
}


export function parseNetstats(raw, uid) {
  const buckets = {
    wifi:   { rx: 0, tx: 0 },
    mobile: { rx: 0, tx: 0 },
    other:  { rx: 0, tx: 0 },
  };
  const typeRe = /ident=\[\{type=(\d+)/;
  const uidRe  = /\buid=(\d+)\b/;
  const dataRe = /\brb=(\d+)\b.*\btb=(\d+)\b/;

  let currentBucket = null;
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    const tMatch = line.match(typeRe);
    if (tMatch) {
      const uMatch = line.match(uidRe);
      const lineType = parseInt(tMatch[1], 10);
      const lineUid = uMatch ? parseInt(uMatch[1], 10) : -1;
      if (lineUid === uid) {
        currentBucket = lineType === 1 ? 'wifi'
                      : (lineType === 0 ? 'mobile' : 'other');
      } else {
        currentBucket = null;
      }
      continue;
    }
    if (!currentBucket) continue;
    const d = line.match(dataRe);
    if (!d) continue;
    buckets[currentBucket].rx += parseInt(d[1], 10);
    buckets[currentBucket].tx += parseInt(d[2], 10);
  }
  return { uid, buckets, total: totalOf(buckets) };
}

function totalOf(b) {
  return b.wifi.rx + b.wifi.tx + b.mobile.rx + b.mobile.tx + b.other.rx + b.other.tx;
}

/**
 * Compute the delta between two snapshots. Returns absolute differences (no
 * negative values — clamps at 0 to be robust against rare counter resets).
 */
export function diffNetstats(pre, post) {
  if (pre.uid !== post.uid) {
    throw new Error(`UID mismatch in diff: ${pre.uid} vs ${post.uid}`);
  }
  const sub = (a, b) => ({
    rx: Math.max(0, b.rx - a.rx),
    tx: Math.max(0, b.tx - a.tx),
  });
  const buckets = {
    wifi:   sub(pre.buckets.wifi,   post.buckets.wifi),
    mobile: sub(pre.buckets.mobile, post.buckets.mobile),
    other:  sub(pre.buckets.other,  post.buckets.other),
  };
  return { uid: pre.uid, buckets, total: totalOf(buckets) };
}

/**
 * Open a measurement bracket. Captures `pre` immediately, then provides
 * `close()` and `split()` for lock-in.
 *
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {number} [uid]
 */
export function startBracket(device, uid) {
  const resolvedUid = uid ?? device.getAppUid();
  const preSnap = snapshotNetstats(device, resolvedUid);
  let active = true;

  return {
    uid: resolvedUid,
    pre: preSnap,

    /** Close the bracket and return the delta. */
    close() {
      if (!active) throw new Error('Bracket already closed.');
      active = false;
      const postSnap = snapshotNetstats(device, resolvedUid);
      return {
        uid: resolvedUid,
        durationMs: postSnap.ts - preSnap.ts,
        diff: diffNetstats(preSnap.parsed, postSnap.parsed),
        pre: preSnap,
        post: postSnap,
      };
    },

    /**
     * Lock in current delta as a sub-segment and immediately open a fresh
     * bracket. The returned `next` bracket has the same API. Total bytes
     * across all segments sum to the same value as a single long bracket.
     */
    split() {
      if (!active) throw new Error('Bracket already closed.');
      const closed = this.close();
      const next = startBracket(device, resolvedUid);
      return { segment: closed, next };
    },
  };
}

/** Format a netstats diff or snapshot for human-readable logs. */
export function formatNetstatsDiff(result) {
  const d = result.diff ?? result;
  const lines = [
    `netstats delta (uid=${result.uid ?? d.uid}, ${result.durationMs != null ? `${(result.durationMs / 1000).toFixed(1)}s` : 'snapshot'}):`,
    `  wifi    rx=${pad(formatBytes(d.buckets.wifi.rx))}  tx=${pad(formatBytes(d.buckets.wifi.tx))}`,
    `  mobile  rx=${pad(formatBytes(d.buckets.mobile.rx))}  tx=${pad(formatBytes(d.buckets.mobile.tx))}`,
    `  other   rx=${pad(formatBytes(d.buckets.other.rx))}  tx=${pad(formatBytes(d.buckets.other.tx))}`,
    `  total:  ${formatBytes(d.total)}`,
  ];
  return lines.join('\n');
}

function pad(s) { return s.padStart(12, ' '); }
