// capture.mjs — Visual capture primitives for M-Storyboard and forensics bundles.
//
// Two backends, picked by use case:
//   1. WebView.driver.takeScreenshot()  — fast, in-Appium-session, returns
//      base64 PNG. Use during a flow where we already own the driver.
//   2. adb shell screencap / screenrecord — works without Appium, useful for
//      "fire-and-forget" forensics. screenrecord has a 180s ceiling per call
//      (Android limitation) so long sessions chunk into segments.
//
// Every artefact gets a monotonically-increasing index and a millisecond
// timestamp so capture events can be correlated with samples/measurements
// from web-view.mjs and data-transfer.mjs.

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { sleep } from '../core/util.mjs';

/**
 * Capture a full-device PNG screenshot via `adb exec-out screencap -p`.
 * Returns the raw PNG bytes.
 *
 * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @returns {Buffer}
 */
export function captureDeviceScreenshot(device) {
  if (!device?.adb || !device?.serial) {
    throw new Error('captureDeviceScreenshot requires an Android device adapter with adb and serial');
  }
  const res = spawnSync(device.adb, ['-s', device.serial, 'exec-out', 'screencap', '-p'], {
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'buffer',
    windowsHide: true,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0 || !res.stdout || res.stdout.length === 0) {
    throw new Error(`screencap failed: ${res.stderr?.toString() || 'no output'}`);
  }
  return res.stdout;
}

/**
 * A capture session — owns the output directory and the artefact index.
 *
 * Typical M-Storyboard usage:
 *   const cap = new CaptureSession({ outDir: 'storyboard-2026-05-28' });
 *   await cap.screenshot(webView, { label: 'home', note: 'Booking list - 3 items' });
 *   // ... user interaction ...
 *   await cap.screenshot(webView, { label: 'travelling', note: 'Set to Travelling' });
 *   await cap.writeManifest();
 */
export class CaptureSession {
  /**
   * @param {object} options
   * @param {string} options.outDir Absolute or relative directory. Created if missing.
   * @param {string} [options.label] Session label baked into manifest.
   */
  constructor({ outDir, label } = {}) {
    if (!outDir) throw new Error('CaptureSession requires outDir');
    this.outDir = outDir;
    this.label = label ?? null;
    this.startedAt = Date.now();
    /** @type {Array<{idx: number, kind: string, ts: number, deltaMs: number, file: string, note?: string, tapCount?: number, meta?: object}>} */
    this.events = [];
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  }

  /** Internal: next monotonic index, zero-padded for filesystem sort order. */
  _nextIdx() {
    return String(this.events.length + 1).padStart(3, '0');
  }

  /**
   * Take a PNG screenshot via the Appium driver (in whichever context is active).
   * Returns the absolute file path.
   *
   * @param {import('./web-view.mjs').WebView} webView
   * @param {object} [opts]
   * @param {string} [opts.label]  Short slug for the file name (e.g. "travelling").
   * @param {string} [opts.note]   Free-form annotation for the manifest.
   * @param {object} [opts.meta]   Arbitrary extra metadata.
   */
  async screenshot(webView, { label, note, meta } = {}) {
    if (!webView?.driver) throw new Error('screenshot requires a connected WebView');
    const idx = this._nextIdx();
    const slug = (label ?? 'shot').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
    const file = join(this.outDir, `${idx}-${slug}.png`);
    const b64 = await webView.driver.takeScreenshot();
    writeFileSync(file, Buffer.from(b64, 'base64'));
    const ts = Date.now();
    this.events.push({
      idx: parseInt(idx, 10),
      kind: 'screenshot',
      ts,
      deltaMs: ts - this.startedAt,
      file,
      note: note ?? null,
      tapCount: webView.tapCount,
      meta: meta ?? null,
    });
    return file;
  }

  /**
   * Take a screenshot via `adb shell screencap -p` — works without Appium.
   * Slower than the Appium path (~1s for the round-trip pull) but useful when
   * the driver isn't owning the session.
   *
   * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
   */
  async screenshotViaAdb(device, { label, note, meta } = {}) {
    const idx = this._nextIdx();
    const slug = (label ?? 'shot').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
    const remote = `/sdcard/_mobileops_${idx}.png`;
    const file = join(this.outDir, `${idx}-${slug}.png`);
    device.shell(`screencap -p ${remote}`);
    device.adbCmd(['pull', remote, file], { timeoutMs: 120_000 });
    device.shell(`rm -f ${remote}`);
    const ts = Date.now();
    this.events.push({
      idx: parseInt(idx, 10),
      kind: 'screenshot-adb',
      ts,
      deltaMs: ts - this.startedAt,
      file,
      note: note ?? null,
      meta: meta ?? null,
    });
    return file;
  }

  /**
   * Start a screenrecord segment via adb. Android caps screenrecord at 180s
   * per call so longer sessions must chunk. Returns a recorder handle with
   * `stop()` which finalises the segment and pulls it to outDir.
   *
   * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
   * @param {object} [opts]
   * @param {string} [opts.label]
   * @param {number} [opts.timeLimitS=180] Max duration before screenrecord ends itself.
   * @param {number} [opts.bitrateMbps=4]
   */
  startScreenRecord(device, { label, timeLimitS = 180, bitrateMbps = 4 } = {}) {
    const idx = this._nextIdx();
    const slug = (label ?? 'recording').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
    const remote = `/sdcard/_mobileops_${idx}.mp4`;
    const file = join(this.outDir, `${idx}-${slug}.mp4`);
    const startTs = Date.now();
    const cmd = `screenrecord --time-limit ${timeLimitS} --bit-rate ${bitrateMbps * 1_000_000} ${remote}`;

    // Spawn detached so the parent can continue while screenrecord runs.
    const child = spawn(device.adb, ['-s', device.serial, 'shell', cmd], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    return {
      remote,
      file,
      startedAt: startTs,
      /** Stop the recording, wait for the device-side mp4 to flush, pull it. */
      stop: async () => {
        // screenrecord traps SIGINT to flush the mp4 — sending SIGTERM via
        // kill on the spawned process unfortunately kills adb, not the
        // remote screenrecord. The portable trick: signal pkill on device.
        try { device.shell('pkill -SIGINT screenrecord'); } catch { /* ignore */ }
        await new Promise((resolve) => {
          if (child.exitCode != null) return resolve();
          child.once('exit', () => resolve());
          // Hard ceiling: screenrecord's mp4 finalise can take a couple of
          // seconds. If it really doesn't return, force-kill the spawn.
          setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 5_000);
        });
        // Settle, then pull and clean up.
        await sleep(500);
        device.adbCmd(['pull', remote, file]);
        device.shell(`rm -f ${remote}`);
        const ts = Date.now();
        this.events.push({
          idx: parseInt(idx, 10),
          kind: 'screenrecord',
          ts,
          deltaMs: ts - this.startedAt,
          file,
          note: null,
          meta: { durationMs: ts - startTs, bitrateMbps },
        });
        return file;
      },
    };
  }

  /**
   * Record an out-of-band annotation event — useful for marking the start /
   * end of a story scene without producing a visual artefact.
   */
  mark(label, note = null, meta = null) {
    const ts = Date.now();
    const idx = parseInt(this._nextIdx(), 10);
    this.events.push({ idx, kind: 'mark', ts, deltaMs: ts - this.startedAt, file: null, note, meta, label });
    return idx;
  }

  /**
   * Write `manifest.json` to outDir listing every captured event. Call this
   * at the end of the session. Stable JSON shape — consumed by the
   * eventual M-Storyboard HTML renderer.
   */
  async writeManifest() {
    const manifest = {
      label: this.label,
      startedAt: this.startedAt,
      finishedAt: Date.now(),
      events: this.events,
    };
    const file = join(this.outDir, 'manifest.json');
    writeFileSync(file, JSON.stringify(manifest, null, 2));
    return file;
  }
}
