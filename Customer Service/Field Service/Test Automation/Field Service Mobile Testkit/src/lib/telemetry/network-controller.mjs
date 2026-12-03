import { getProfile } from '../device/profiles.mjs';

export const CONDITIONS = Object.freeze({
  good: makeCondition('good', 0, true, 'Good (no shaping)'),
  slow: makeCondition('slow', 500, true, 'Slow (CDP +500ms)'),
  'very-slow': makeCondition('very-slow', 3000, true, 'Very slow (CDP +3000ms, below offline cliff)'),
  offline: makeCondition('offline', 0, false, 'No network (radios off)'),
});

export function normalizeNetworkCondition(condition) {
  if (typeof condition === 'string') {
    const preset = CONDITIONS[condition];
    if (!preset) throw new Error(`unknown condition: ${condition}`);
    return { ...preset };
  }
  if (!condition || typeof condition !== 'object') {
    throw new Error('A network condition name or profile object is required.');
  }
  const preset = condition.name && CONDITIONS[condition.name] ? CONDITIONS[condition.name] : null;
  const merged = { ...(preset || {}), ...condition };
  const profile = {
    name: String(merged.name || 'custom'),
    label: String(merged.label || merged.name || 'custom'),
    lagMs: toFiniteNumber(merged.lagMs, 0),
    radios: merged.radios == null ? (merged.offline == null ? true : !merged.offline) : Boolean(merged.radios),
  };
  if (merged.offline != null) profile.offline = Boolean(merged.offline);
  if (merged.description != null) profile.description = String(merged.description);
  if (merged.downloadBps != null) profile.downloadBps = toFiniteNumber(merged.downloadBps, -1);
  if (merged.uploadBps != null) profile.uploadBps = toFiniteNumber(merged.uploadBps, -1);
  if (merged.connectionType != null) profile.connectionType = String(merged.connectionType);
  if (merged.blockedUrls != null) {
    profile.blockedUrls = Array.isArray(merged.blockedUrls) ? [...merged.blockedUrls] : merged.blockedUrls;
  }
  return profile;
}

export function buildNetworkEmulationParams(profile, { offline = profile?.offline ?? false } = {}) {
  const normalized = normalizeNetworkCondition(profile);
  return {
    offline: Boolean(offline),
    latency: normalized.lagMs ?? 0,
    downloadThroughput: normalized.downloadBps ?? -1,
    uploadThroughput: normalized.uploadBps ?? -1,
    connectionType: normalized.connectionType ?? 'none',
  };
}

export function setRadios(device, on) {
  if (!device?.shell) throw new Error('setRadios requires a device with shell(command).');
  const command = on ? 'enable' : 'disable';
  const wifi = `svc wifi ${command}`;
  const data = `svc data ${command}`;
  device.shell(wifi);
  device.shell(data);
  return {
    ok: true,
    radios: { wifi: on, data: on },
    commands: [wifi, data],
  };
}

export function radiosOn(device) {
  return setRadios(device, true);
}

export async function applyCondition(target, device, condition, options = {}) {
  const profile = normalizeNetworkCondition(condition);
  const radios = setRadios(device, profile.radios);
  const command = buildNetworkEmulationParams(profile, { offline: false });
  const outcome = await sendNetworkConditionCommand(target, command, options);
  return {
    ok: true,
    ...profile,
    profile,
    radios,
    command,
    transport: outcome.transport,
    attempts: outcome.attempts,
    evidence: {
      radios,
      command,
      transport: outcome.transport,
      attempts: outcome.attempts,
    },
  };
}

export async function restore(target, device, options = {}) {
  const profile = normalizeNetworkCondition(options.profile ?? CONDITIONS.good);
  const radios = setRadios(device, true);
  const command = buildNetworkEmulationParams(profile, { offline: false });
  try {
    const outcome = await sendNetworkConditionCommand(target, command, options);
    return {
      ok: true,
      restored: true,
      fallback: false,
      ...profile,
      profile,
      radios,
      command,
      transport: outcome.transport,
      attempts: outcome.attempts,
      evidence: {
        radios,
        command,
        transport: outcome.transport,
        attempts: outcome.attempts,
      },
    };
  } catch (error) {
    const attempts = error?.attempts ?? [];
    const message = String(error?.message || error);
    return {
      ok: true,
      restored: false,
      fallback: true,
      reason: 'cdp-unavailable',
      error: message,
      ...profile,
      profile,
      radios,
      command,
      attempts,
      evidence: {
        radios,
        command,
        attempts,
        error: message,
      },
    };
  }
}

export class NetworkController {
  constructor({ android, webview }) {
    if (!android || !webview) {
      throw new Error('NetworkController requires android and webview adapters.');
    }
    this.android = android;
    this.webview = webview;
    this.active = null;
    this.measurements = [];
  }

  bindPage(page) {
    this.webview.bindPage(page);
    return this;
  }

  async rebindPage(page) {
    await this.webview.rebindPage(page);
    return this;
  }

  goOffline() {
    return this.android.goOffline();
  }

  goOnline() {
    return this.android.goOnline();
  }

  async applyProfile(profile) {
    const resolved = typeof profile === 'string' ? getProfile(profile) : profile;
    if (!resolved?.name) throw new Error('A named network profile is required.');
    return this.webview.applyProfile(resolved);
  }

  async restore() {
    const results = await Promise.allSettled([
      Promise.resolve().then(() => this.android.restore()),
      Promise.resolve().then(() => this.webview.restore()),
    ]);
    const errors = results.flatMap((result, index) => result.status === 'rejected'
      ? [new Error(`${index === 0 ? 'android' : 'webview'} restore: ${result.reason?.message || result.reason}`, { cause: result.reason })]
      : []);
    if (errors.length) {
      throw new AggregateError(errors, `Network restoration failed: ${errors.map((error) => error.message).join('; ')}`);
    }
    const [android, webview] = results.map((result) => result.value);
    return { ok: Boolean(android?.ok && webview?.ok), android, webview };
  }

  async start({ label = 'network-measurement' } = {}) {
    if (this.active) throw new Error(`Network measurement "${this.active.label}" is already active.`);
    const startedAt = new Date().toISOString();
    const started = [];
    try {
      const android = await this.android.startMeasurement();
      started.push(this.android);
      const webview = await this.webview.startMeasurement();
      started.push(this.webview);
      this.active = { label, startedAt, markers: [] };
      return { ok: true, label, startedAt, adapters: { android, webview } };
    } catch (error) {
      for (const adapter of started.reverse()) {
        await adapter.stopMeasurement().catch(() => {});
      }
      throw error;
    }
  }

  mark(label, details = {}) {
    if (!this.active) throw new Error('Network measurement is not active.');
    const marker = {
      label: String(label || '').trim(),
      at: new Date().toISOString(),
      details,
    };
    if (!marker.label) throw new Error('Network marker label is required.');
    this.active.markers.push(marker);
    return { ok: true, marker };
  }

  async stop() {
    if (!this.active) throw new Error('Network measurement is not active.');
    const active = this.active;
    this.active = null;
    const results = await Promise.allSettled([
      this.android.stopMeasurement(),
      this.webview.stopMeasurement(),
    ]);
    const failures = results
      .map((result, index) => ({ result, adapter: index === 0 ? 'android' : 'webview' }))
      .filter(({ result }) => result.status === 'rejected');
    if (failures.length) {
      throw new Error(failures.map(({ adapter, result }) =>
        `${adapter}: ${result.reason?.message || result.reason}`
      ).join('; '));
    }
    const android = results[0].value;
    const webview = results[1].value;
    const endedAt = new Date().toISOString();
    const markers = [...active.markers];
    const measurement = {
      ok: true,
      label: active.label,
      startedAt: active.startedAt,
      endedAt,
      durationMs: Math.max(android.durationMs || 0, webview.durationMs || 0),
      markers,
      phases: segmentWebTraffic({
        requests: webview.requests || [],
        startedAt: active.startedAt,
        endedAt,
        markers,
      }),
      adapters: { android, webview },
      summary: {
        totalAppBytes: android.bytes.total,
        appRxBytes: sumDirection(android.bytes.buckets, 'rx'),
        appTxBytes: sumDirection(android.bytes.buckets, 'tx'),
        webRequestCount: webview.requestCount,
        webFailedRequestCount: webview.failedRequestCount,
        webResponseBytes: webview.responseBytes,
        unexpectedExternalHosts: webview.unexpectedExternalHosts,
        wifiLink: android.link,
      },
    };
    this.measurements.push(measurement);
    return measurement;
  }

  async measure(label, action) {
    if (typeof action !== 'function') throw new Error('NetworkController.measure requires an action function.');
    await this.start({ label });
    let actionResult;
    let actionError;
    try {
      actionResult = await action();
    } catch (error) {
      actionError = error;
    }
    let network;
    try {
      network = await this.stop();
    } catch (error) {
      if (actionError) {
        throw new AggregateError([actionError, error], `Action and network measurement both failed: ${label}`);
      }
      throw error;
    }
    if (actionError) {
      actionError.network = network;
      throw actionError;
    }
    return { ok: true, action: actionResult, network };
  }
}

async function sendNetworkConditionCommand(target, command, { retries = 1, retryDelayMs = 250 } = {}) {
  const method = 'Network.emulateNetworkConditions';
  const attempts = [];
  const maxAttempts = Math.max(0, retries) + 1;

  if (isCdpClient(target)) {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await target.send(method, command);
        attempts.push({ attempt, ok: true, transport: 'cdp' });
        return { transport: 'cdp', attempts };
      } catch (error) {
        attempts.push({ attempt, ok: false, transport: 'cdp', error: errorMessage(error) });
        if (attempt >= maxAttempts) {
          const wrapped = new Error(`CDP ${method} failed after ${attempts.length} attempt(s): ${errorMessage(error)}`);
          wrapped.attempts = attempts;
          throw wrapped;
        }
        await delay(retryDelayMs);
      }
    }
  }

  if (!isPlaywrightPage(target)) {
    const error = new Error('Network conditioning target must be a CDP client or Playwright page.');
    error.attempts = attempts;
    throw error;
  }
  if (target.isClosed?.()) {
    const error = new Error('Network conditioning page target is closed.');
    error.attempts = attempts;
    throw error;
  }

  const context = target.context?.();
  if (!context?.newCDPSession) {
    const error = new Error('Network conditioning page target does not support CDP sessions.');
    error.attempts = attempts;
    throw error;
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let session;
    try {
      session = await context.newCDPSession(target);
      await session.send(method, command);
      attempts.push({ attempt, ok: true, transport: 'page' });
      return { transport: 'page', attempts };
    } catch (error) {
      attempts.push({ attempt, ok: false, transport: 'page', error: errorMessage(error) });
      if (attempt >= maxAttempts) {
        const wrapped = new Error(`CDP ${method} failed after ${attempts.length} attempt(s): ${errorMessage(error)}`);
        wrapped.attempts = attempts;
        throw wrapped;
      }
      await delay(retryDelayMs);
    } finally {
      if (session) await session.detach().catch(() => {});
    }
  }

  const error = new Error(`CDP ${method} failed`);
  error.attempts = attempts;
  throw error;
}

function makeCondition(name, lagMs, radios, label) {
  return Object.freeze({ name, lagMs, radios, label });
}

function isCdpClient(target) {
  return Boolean(target) && typeof target.send === 'function' && typeof target.context !== 'function';
}

function isPlaywrightPage(target) {
  return Boolean(target) && typeof target.context === 'function' && typeof target.isClosed === 'function';
}

function toFiniteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error) {
  return String(error?.message || error);
}

function segmentWebTraffic({ requests, startedAt, endedAt, markers }) {
  const boundaries = [
    { label: 'measurement-start', at: startedAt },
    ...markers,
    { label: 'measurement-end', at: endedAt },
  ];
  const phases = [];
  for (let index = 0; index < boundaries.length - 1; index++) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const startMs = Date.parse(start.at);
    const endMs = Date.parse(end.at);
    const matching = requests.filter((request) => {
      const at = Date.parse(request.wallTime || '');
      return Number.isFinite(at) && at >= startMs && at < endMs;
    });
    phases.push({
      label: start.label,
      startedAt: start.at,
      endedAt: end.at,
      durationMs: Math.max(0, endMs - startMs),
      requestCount: matching.length,
      failedRequestCount: matching.filter((request) => request.failed).length,
      responseBytes: matching.reduce((total, request) => total + Number(request.responseBytes || 0), 0),
      requestBodyBytes: matching.reduce((total, request) => total + Number(request.requestBodyBytes || 0), 0),
      byCategory: countBy(matching, (request) => request.category || '(unknown)'),
      byHost: countBy(matching, (request) => request.host || '(unknown)'),
    });
  }
  return phases;
}

function countBy(values, keyOf) {
  const counts = {};
  for (const value of values) {
    const key = keyOf(value);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function sumDirection(buckets, direction) {
  return Object.values(buckets).reduce((total, bucket) => total + bucket[direction], 0);
}
