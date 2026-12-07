
export function parseCpuTime(str) {
  const s = String(str).trim();
  if (!s || s === '-') return 0;
  const parts = s.split(':').map((p) => p.trim());
  let sec = 0;
  for (const p of parts) sec = sec * 60 + parseFloat(p);
  return Number.isFinite(sec) ? sec : 0;
}

/**
 * Parse `ps -A -o PID,RSS,TIME,ARGS` output.
 * Real Android 15 row: `19073  97100 00:00:03 com.microsoft.scmx`
 * ARGS may contain spaces, so we split off the first three whitespace-delimited columns and keep
 * the remainder verbatim as the command line.
 * @param {string} raw
 * @returns {Proc[]}
 */
export function parsePs(raw) {
  const procs = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    // Skip a header row if `ps` emitted one (older toybox does not).
    if (/^PID\b/i.test(t)) continue;
    const m = t.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S.*)$/);
    if (!m) continue;
    procs.push({
      pid: parseInt(m[1], 10),
      rssKb: parseInt(m[2], 10),
      cpuSec: parseCpuTime(m[3]),
      cmd: m[4].trim(),
    });
  }
  return procs;
}

/**
 * Parse `/proc/meminfo` (all values are in kB).
 * @param {string} raw
 * @returns {MemInfo}
 */
export function parseMeminfo(raw) {
  const grab = (key) => {
    const m = String(raw).match(new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, 'm'));
    return m ? parseInt(m[1], 10) : 0;
  };
  return {
    totalKb: grab('MemTotal'),
    availableKb: grab('MemAvailable'),
    freeKb: grab('MemFree'),
    swapTotalKb: grab('SwapTotal'),
    swapFreeKb: grab('SwapFree'),
  };
}

/**
 * Capture a full device-context snapshot.
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {object} [opts]
 * @param {number} [opts.topN=8] How many processes to keep in the topCpu / topRss lists.
 * @returns {DeviceSnapshot}
 */
export function snapshotDeviceContext(device, opts = {}) {
  const topN = opts.topN ?? 8;
  const psRaw = device.shell('ps -A -o PID,RSS,TIME,ARGS');
  const memRaw = device.shell('cat /proc/meminfo');
  const procs = parsePs(psRaw);
  const byCpu = [...procs].sort((a, b) => b.cpuSec - a.cpuSec);
  const byRss = [...procs].sort((a, b) => b.rssKb - a.rssKb);
  return {
    ts: Date.now(),
    mem: parseMeminfo(memRaw),
    procs,
    topCpu: byCpu.slice(0, topN),
    topRss: byRss.slice(0, topN),
  };
}

/**
 * Diff two snapshots into an attributable contention report.
 *
 * The per-process CPU signal is `after.cpuSec - before.cpuSec` — the CPU-SECONDS a process consumed
 * DURING the window. Divided by the window length that yields per-core utilisation (1.0 = one full
 * core pinned). This is the point-in-time signal `dumpsys cpuinfo` cannot give (its window is stale).
 *
 * @param {DeviceSnapshot} before
 * @param {DeviceSnapshot} after
 * @param {object} [opts]
 * @param {string} [opts.appPkg] Package of the app under test — excluded from the neighbour-pin flag.
 * @param {number} [opts.coreThreshold=0.8]   Per-core utilisation over the window that trips `neighborPinnedCore`.
 * @param {number} [opts.swapFreePctThreshold=0.05] Free-swap fraction below which `swapSaturated` trips.
 * @param {number} [opts.memAvailPctThreshold=0.10] MemAvailable fraction below which `memPressure` trips.
 * @param {number} [opts.newProcRssKbThreshold=51200] RSS (kB) above which a newly-appeared process trips `newHeavyProcess`.
 * @returns {{ windowMs: number, mem: object, cpu: Array, flags: object, notes: string[] }}
 */
export function diffDeviceContext(before, after, opts = {}) {
  const appPkg = opts.appPkg ?? null;
  const coreThreshold = opts.coreThreshold ?? 0.8;
  const swapFreePctThreshold = opts.swapFreePctThreshold ?? 0.05;
  const memAvailPctThreshold = opts.memAvailPctThreshold ?? 0.10;
  const newProcRssKbThreshold = opts.newProcRssKbThreshold ?? 51200;

  const windowMs = after.ts - before.ts;
  const windowSec = Math.max(windowMs / 1000, 0.001);

  // Match processes by pid+cmd (pid reuse across a run is unlikely within one window).
  const beforeByKey = new Map(before.procs.map((p) => [`${p.pid}:${p.cmd}`, p]));
  const cpu = [];
  for (const p of after.procs) {
    const prev = beforeByKey.get(`${p.pid}:${p.cmd}`);
    const cpuSecDelta = prev ? p.cpuSec - prev.cpuSec : p.cpuSec; // new process: all of its time is in-window
    if (cpuSecDelta <= 0) continue;
    cpu.push({
      pid: p.pid,
      cmd: p.cmd,
      cpuSecDelta: Number(cpuSecDelta.toFixed(2)),
      cores: Number((cpuSecDelta / windowSec).toFixed(2)),
      rssKb: p.rssKb,
      isNew: !prev,
      isApp: appPkg != null && p.cmd.startsWith(appPkg),
    });
  }
  cpu.sort((a, b) => b.cpuSecDelta - a.cpuSecDelta);

  const swapFreePctAfter = after.mem.swapTotalKb > 0 ? after.mem.swapFreeKb / after.mem.swapTotalKb : 1;
  const memAvailPctAfter = after.mem.totalKb > 0 ? after.mem.availableKb / after.mem.totalKb : 1;

  const neighbourPin = cpu.find((c) => !c.isApp && c.cores >= coreThreshold) || null;
  const newHeavy = after.procs.find((p) => {
    const key = `${p.pid}:${p.cmd}`;
    return !beforeByKey.has(key) && p.rssKb >= newProcRssKbThreshold;
  }) || null;

  const flags = {
    neighborPinnedCore: Boolean(neighbourPin),
    swapSaturated: after.mem.swapTotalKb > 0 && swapFreePctAfter < swapFreePctThreshold,
    memPressure: memAvailPctAfter < memAvailPctThreshold,
    newHeavyProcess: Boolean(newHeavy),
  };

  const notes = [];
  if (neighbourPin) {
    notes.push(`Neighbour "${neighbourPin.cmd}" consumed ${neighbourPin.cpuSecDelta}s (${neighbourPin.cores} core) during the run — perf results may be contended.`);
  }
  if (flags.swapSaturated) {
    notes.push(`Swap ${(swapFreePctAfter * 100).toFixed(1)}% free at end — device is thrashing; latency/frame results are unreliable.`);
  }
  if (flags.memPressure) {
    notes.push(`MemAvailable ${(memAvailPctAfter * 100).toFixed(1)}% of total at end — low-memory pressure.`);
  }
  if (newHeavy) {
    notes.push(`New heavy process appeared during run: "${newHeavy.cmd}" (${Math.round(newHeavy.rssKb / 1024)} MB RSS).`);
  }

  return {
    windowMs,
    mem: {
      availableDeltaKb: after.mem.availableKb - before.mem.availableKb,
      swapFreeDeltaKb: after.mem.swapFreeKb - before.mem.swapFreeKb,
      availablePctAfter: Number((memAvailPctAfter * 100).toFixed(1)),
      swapFreePctAfter: Number((swapFreePctAfter * 100).toFixed(1)),
    },
    cpu,
    flags,
    notes,
  };
}

/**
 * Render a compact human-readable summary of a device-context diff for logs / bundle manifests.
 * @param {ReturnType<typeof diffDeviceContext>} diff
 * @returns {string}
 */
export function formatDeviceContextDiff(diff) {
  const lines = [];
  lines.push(`Device-context diff over ${(diff.windowMs / 1000).toFixed(1)}s`);
  lines.push(`  MemAvailable end: ${diff.mem.availablePctAfter}%   Swap free end: ${diff.mem.swapFreePctAfter}%`);
  const activeFlags = Object.entries(diff.flags).filter(([, v]) => v).map(([k]) => k);
  lines.push(`  Flags: ${activeFlags.length ? activeFlags.join(', ') : 'none (device healthy)'}`);
  const top = diff.cpu.slice(0, 5);
  if (top.length) {
    lines.push('  Top CPU consumers during window:');
    for (const c of top) {
      const tag = c.isApp ? ' [app-under-test]' : c.isNew ? ' [new]' : '';
      lines.push(`    ${c.cpuSecDelta}s (${c.cores} core)  ${c.cmd}${tag}`);
    }
  }
  for (const n of diff.notes) lines.push(`  ! ${n}`);
  return lines.join('\n');
}
