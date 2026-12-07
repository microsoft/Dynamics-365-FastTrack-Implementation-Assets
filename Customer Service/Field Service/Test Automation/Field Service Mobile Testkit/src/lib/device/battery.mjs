

import { spawnSync } from 'node:child_process';

/**
 * One-shot battery read via `dumpsys battery`.
 *
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @returns {{
 *   ts: number, level_pct: number, voltage_mV: number, temperature_C: number,
 *   status: number, onCharger: boolean,
 * }}
 */
export function readBattery(device) {
  const out = device.shell('dumpsys battery');
  const get = (re) => { const m = out.match(re); return m ? m[1].trim() : null; };
  const level = parseInt(get(/^\s*level:\s*(\d+)/m) ?? '0', 10);
  const scale = parseInt(get(/^\s*scale:\s*(\d+)/m) ?? '100', 10);
  const voltage_mV = parseInt(get(/^\s*voltage:\s*(\d+)/m) ?? '0', 10);
  // dumpsys reports temperature in tenths of °C
  const temperature_C = parseFloat(get(/^\s*temperature:\s*(-?\d+)/m) ?? '0') / 10.0;
  // status: 2=charging, 3=discharging, 4=not_charging, 5=full
  const status = parseInt(get(/^\s*status:\s*(\d+)/m) ?? '0', 10);
  const onCharger = /AC powered:\s*true/.test(out)
                 || /USB powered:\s*true/.test(out)
                 || /Wireless powered:\s*true/.test(out);
  return {
    ts: Date.now(),
    level_pct: scale === 100 ? level : Math.round(level * 100 / scale),
    voltage_mV, temperature_C, status, onCharger,
  };
}

/**
 * Read the instantaneous coulomb counter from `/sys/class/power_supply/battery/current_now`.
 * Returns µA (signed; sign convention varies by SoC — sign-correct via
 * helpers below or just take abs() if you only care about magnitude).
 *
 * @returns {number | null} null if the path isn't readable on this device.
 */
export function readCurrentNow(device) {
  // Use spawnSync directly so a non-zero exit (path unreadable) returns null
  // instead of throwing — some devices restrict access without root.
  const r = spawnSync(
    device.adb,
    ['-s', device.serial, 'shell', 'cat /sys/class/power_supply/battery/current_now'],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) return null;
  const v = parseInt(r.stdout.trim(), 10);
  return Number.isFinite(v) ? v : null;
}

/**
 * Summarise a series of µA readings. Always returns absolute (magnitude)
 * values in mA, so callers don't have to worry about device sign convention.
 */
export function summariseSeries(samples_uA) {
  const xs = samples_uA.filter(x => Number.isFinite(x)).map(Math.abs).sort((a, b) => a - b);
  if (!xs.length) return null;
  const p = (q) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];
  return {
    n: xs.length,
    mean_mA: (xs.reduce((a, b) => a + b, 0) / xs.length) / 1000.0,
    p50_mA: p(0.5) / 1000.0,
    p95_mA: p(0.95) / 1000.0,
    max_mA: xs[xs.length - 1] / 1000.0,
  };
}

/** Wipe batterystats. Run AFTER softUnplug, BEFORE the workload. */
export function resetBatterystats(device) {
  device.shell('dumpsys batterystats --reset');
}

/**
 * Tell the OS to report the device as unplugged WITHOUT physically removing
 * the cable. Critical for measurement — battery-stats refuses to attribute
 * drain to apps while the device is on charger.
 *
 * STICKY across reboots — callers MUST pair with `restoreBattery()` in teardown.
 */
export function softUnplug(device) {
  device.shell('dumpsys battery unplug');
}

/** Reverse softUnplug. Always call this in teardown / finally blocks. */
export function restoreBattery(device) {
  device.shell('dumpsys battery reset');
}

/**
 * Pull `dumpsys batterystats <pkg>` for the FS Mobile package (or another
 * package via override). Heavy command (~1-3 s) — call sparingly.
 *
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {string} [pkg] Defaults to device.pkg.
 */
export function dumpBatterystatsForApp(device, pkg) {
  const target = pkg ?? device.pkg;
  const summary = device.shell(`dumpsys batterystats ${target}`);
  const checkin = device.shell(`dumpsys batterystats --checkin ${target}`);
  return { summary, checkin };
}


export function extractAppMah(device, summary) {
  let totalMah = null;
  for (const line of summary.split('\n')) {
    const capacity = line.indexOf('Capacity:');
    if (capacity < 0) continue;
    const totalMatch = [...line.slice(capacity + 'Capacity:'.length)
      .matchAll(/Computed drain:\s*([\d.]+)/g)].at(-1);
    if (totalMatch) {
      totalMah = parseFloat(totalMatch[1]);
      break;
    }
  }

  let appMah = null;
  let appUidStr = null;
  try {
    const uid = device.getAppUid();
    if (uid >= 10000) {
      const appOffset = uid - 10000;
      appUidStr = `u0a${appOffset}`;
      const re = new RegExp(`^\\s*UID\\s+${appUidStr}:\\s*([\\d.]+)`, 'm');
      const m = summary.match(re);
      if (m) appMah = parseFloat(m[1]);
    }
  } catch { /* leave appMah null */ }

  const share = (appMah != null && totalMah && totalMah > 0)
    ? (appMah / totalMah) * 100
    : null;
  return { app_mAh: appMah, total_mAh: totalMah, app_uid_str: appUidStr, app_share_pct: share };
}

/**
 * Start a 1-Hz battery sampler. Polls `dumpsys battery` + `current_now` at
 * `intervalMs`. Returns a handle with `.samples` (live array) and `.stop()`.
 *
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {number} [intervalMs=1000]
 */
export function startBatterySampler(device, intervalMs = 1000) {
  const samples = [];
  let stopped = false;
  const tick = async () => {
    while (!stopped) {
      const t0 = Date.now();
      try {
        const bat = readBattery(device);
        const cn = readCurrentNow(device);
        samples.push({
          ts: bat.ts,
          level: bat.level_pct,
          voltage_mV: bat.voltage_mV,
          temp_C: bat.temperature_C,
          current_uA: cn,
        });
      } catch (e) {
        samples.push({ ts: Date.now(), error: (e.message || '').slice(0, 120) });
      }
      const elapsed = Date.now() - t0;
      await new Promise(r => setTimeout(r, Math.max(0, intervalMs - elapsed)));
    }
  };
  const promise = tick();
  return {
    samples,
    async stop() { stopped = true; await promise; return samples; },
  };
}

/**
 * Hygiene gate. Throws if the device is not in a measurable state.
 * Call at the start of each battery run.
 *
 * Defaults are conservative; pass `options` to relax in dev:
 *   - levelMin (30) — below this, conservative current limits skew readings
 *   - levelMax (98) — above this, trickle nonlinearity dominates
 *   - tempMaxC (35) — above this, throttling and skin-temperature limits engage
 *   - allowOnCharger (false) — softUnplug() should clear this; if it doesn't,
 *     `dumpsys battery` has a stuck state and the device may need a reset
 */
export function assertMeasurable(device, options = {}) {
  const opts = { levelMin: 30, levelMax: 98, tempMaxC: 35, allowOnCharger: false, ...options };
  const b = readBattery(device);
  const issues = [];
  if (b.level_pct < opts.levelMin) issues.push(`battery too low (${b.level_pct}%) — charge to ≥${opts.levelMin}%`);
  if (b.level_pct > opts.levelMax) issues.push(`battery too high (${b.level_pct}%) — discharge to ≤${opts.levelMax}% to avoid trickle nonlinearity`);
  if (b.temperature_C > opts.tempMaxC) issues.push(`device too warm (${b.temperature_C}°C) — let it cool to ≤${opts.tempMaxC}°C`);
  if (b.onCharger && !opts.allowOnCharger) issues.push('device shows as on charger — softUnplug() should fix this; if not, check `dumpsys battery` for stuck state');
  if (issues.length) {
    const err = new Error('Battery hygiene failed:\n  - ' + issues.join('\n  - '));
    err.battery = b;
    throw err;
  }
  return b;
}
