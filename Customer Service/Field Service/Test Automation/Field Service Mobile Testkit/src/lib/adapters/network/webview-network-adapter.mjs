import { buildNetworkEmulationParams } from '../../telemetry/network-controller.mjs';

const CORRELATION_HEADERS = new Set([
  'traceparent',
  'x-ms-client-request-id',
  'x-ms-client-session-id',
  'x-ms-correlation-id',
  'x-ms-external-correlation-id',
  'x-ms-request-id',
  'x-ms-session-id',
  'x-ms-service-request-id',
]);

export class WebViewNetworkAdapter {
  constructor({ page, maxEntries = 500 } = {}) {
    this.page = page;
    this.maxEntries = maxEntries;
    this.id = 'webview';
    this.session = null;
    this.requests = new Map();
    this.entries = [];
    this.summary = null;
    this.listeners = [];
  }

  bindPage(page) {
    if (this.session) {
      throw new Error('Cannot rebind WebViewNetworkAdapter during an active measurement.');
    }
    this.page = page;
    return this;
  }

  async rebindPage(page) {
    if (!this.session) return this.bindPage(page);
    for (const entry of this.requests.values()) {
      entry.failed = true;
      entry.errorText = 'page-rebound';
      this.summary.failedRequestCount++;
      this.finishEntry(entry);
    }
    const previous = this.session;
    this.removeListeners();
    this.session = null;
    await previous.detach().catch(() => {});
    this.page = page;
    this.session = await this.page.context().newCDPSession(this.page);
    await this.session.send('Network.enable');
    this.listen('Network.requestWillBeSent', (event) => this.onRequest(event));
    this.listen('Network.responseReceived', (event) => this.onResponse(event));
    this.listen('Network.loadingFinished', (event) => this.onFinished(event));
    this.listen('Network.loadingFailed', (event) => this.onFailed(event));
    return this;
  }

  async applyProfile(profile) {
    return this.withSession(async (session) => {
      await session.send('Network.enable');
      await session.send('Network.setBlockedURLs', {
        urls: profile.blockedUrls ?? [],
      });
      await session.send('Network.emulateNetworkConditions', buildNetworkEmulationParams(profile, { offline: false }));
      return {
        ok: true,
        adapter: this.id,
        profile: {
          name: profile.name,
          description: profile.description,
          lagMs: profile.lagMs ?? 0,
          downloadBps: profile.downloadBps ?? -1,
          uploadBps: profile.uploadBps ?? -1,
          connectionType: profile.connectionType ?? null,
          blockedUrls: profile.blockedUrls ?? [],
          cdpUntested: Boolean(profile.cdpUntested),
        },
      };
    });
  }

  async restore() {
    return this.applyProfile({
      name: 'baseline',
      description: 'No shaping',
      lagMs: 0,
      downloadBps: -1,
      uploadBps: -1,
      blockedUrls: [],
    });
  }

  async startMeasurement() {
    if (this.session) throw new Error('WebView network measurement is already active.');
    if (!this.page || this.page.isClosed?.()) {
      throw new Error('WebViewNetworkAdapter requires a live page.');
    }
    this.requests = new Map();
    this.entries = [];
    this.summary = createSummary();
    this.session = await this.page.context().newCDPSession(this.page);
    await this.session.send('Network.enable');
    this.listen('Network.requestWillBeSent', (event) => this.onRequest(event));
    this.listen('Network.responseReceived', (event) => this.onResponse(event));
    this.listen('Network.loadingFinished', (event) => this.onFinished(event));
    this.listen('Network.loadingFailed', (event) => this.onFailed(event));
    return {
      ok: true,
      adapter: this.id,
      startedAt: new Date(this.summary.startedAt).toISOString(),
      maxEntries: this.maxEntries,
    };
  }

  async stopMeasurement() {
    if (!this.session || !this.summary) {
      throw new Error('WebView network measurement is not active.');
    }
    const session = this.session;
    this.removeListeners();
    this.session = null;
    await session.detach().catch(() => {});
    const endedAt = Date.now();
    const result = {
      ok: true,
      adapter: this.id,
      startedAt: new Date(this.summary.startedAt).toISOString(),
      endedAt: new Date(endedAt).toISOString(),
      durationMs: endedAt - this.summary.startedAt,
      requestCount: this.summary.requestCount,
      responseCount: this.summary.responseCount,
      failedRequestCount: this.summary.failedRequestCount,
      responseBytes: this.summary.responseBytes,
      requestBodyBytes: this.summary.requestBodyBytes,
      capturedEntryCount: this.entries.length,
      truncatedEntryCount: Math.max(0, this.summary.requestCount - this.entries.length),
      byHost: sortedObject(this.summary.byHost),
      byCategory: sortedObject(this.summary.byCategory),
      byResourceType: sortedObject(this.summary.byResourceType),
      byStatus: sortedObject(this.summary.byStatus),
      unexpectedExternalHosts: [...this.summary.unexpectedExternalHosts].sort(),
      duration: summarizeDurations(this.summary.durations),
      requests: this.entries,
    };
    this.requests = new Map();
    this.entries = [];
    this.summary = null;
    return result;
  }

  async withSession(action) {
    if (this.session) return action(this.session);
    if (!this.page || this.page.isClosed?.()) {
      throw new Error('WebViewNetworkAdapter requires a live page.');
    }
    const session = await this.page.context().newCDPSession(this.page);
    try {
      return await action(session);
    } finally {
      await session.detach().catch(() => {});
    }
  }

  listen(event, listener) {
    this.session.on(event, listener);
    this.listeners.push([event, listener]);
  }

  removeListeners() {
    for (const [event, listener] of this.listeners) {
      this.session?.off(event, listener);
    }
    this.listeners = [];
  }

  onRequest(event) {
    const url = sanitizeUrl(event.request?.url);
    const host = hostOf(event.request?.url);
    const category = classifyHost(host);
    const entry = {
      requestId: event.requestId,
      method: event.request?.method || null,
      url,
      host,
      category,
      resourceType: event.type || null,
      startedAtMonotonic: event.timestamp ?? null,
      wallTime: event.wallTime ? new Date(event.wallTime * 1000).toISOString() : null,
      requestBodyBytes: Buffer.byteLength(event.request?.postData || '', 'utf8'),
      requestHeaders: pickCorrelationHeaders(event.request?.headers),
      status: null,
      mimeType: null,
      protocol: null,
      responseHeaders: {},
      responseBytes: 0,
      durationMs: null,
      failed: false,
      errorText: null,
    };
    this.requests.set(event.requestId, entry);
    this.summary.requestCount++;
    this.summary.requestBodyBytes += entry.requestBodyBytes;
    increment(this.summary.byHost, host || '(unknown)');
    increment(this.summary.byCategory, category);
    increment(this.summary.byResourceType, entry.resourceType || '(unknown)');
    if (category === 'external') this.summary.unexpectedExternalHosts.add(host);
  }

  onResponse(event) {
    const entry = this.requests.get(event.requestId);
    if (!entry) return;
    entry.status = event.response?.status ?? null;
    entry.mimeType = event.response?.mimeType || null;
    entry.protocol = event.response?.protocol || null;
    entry.responseHeaders = pickCorrelationHeaders(event.response?.headers);
    this.summary.responseCount++;
    increment(this.summary.byStatus, String(entry.status ?? '(unknown)'));
  }

  onFinished(event) {
    const entry = this.requests.get(event.requestId);
    if (!entry) return;
    entry.responseBytes = Math.max(0, Math.round(event.encodedDataLength || 0));
    entry.durationMs = durationMs(entry.startedAtMonotonic, event.timestamp);
    this.summary.responseBytes += entry.responseBytes;
    if (entry.durationMs != null) this.summary.durations.push(entry.durationMs);
    this.finishEntry(entry);
  }

  onFailed(event) {
    const entry = this.requests.get(event.requestId);
    if (!entry) return;
    entry.failed = true;
    entry.errorText = event.errorText || null;
    entry.durationMs = durationMs(entry.startedAtMonotonic, event.timestamp);
    this.summary.failedRequestCount++;
    if (entry.durationMs != null) this.summary.durations.push(entry.durationMs);
    this.finishEntry(entry);
  }

  finishEntry(entry) {
    this.requests.delete(entry.requestId);
    if (this.entries.length < this.maxEntries) this.entries.push(entry);
  }
}

function createSummary() {
  return {
    startedAt: Date.now(),
    requestCount: 0,
    responseCount: 0,
    failedRequestCount: 0,
    responseBytes: 0,
    requestBodyBytes: 0,
    byHost: {},
    byCategory: {},
    byResourceType: {},
    byStatus: {},
    unexpectedExternalHosts: new Set(),
    durations: [],
  };
}

function sanitizeUrl(value) {
  try {
    const url = new URL(value);
    const keys = [...url.searchParams.keys()];
    const query = keys.length
      ? `?${keys.map((key) => `${encodeURIComponent(key)}=<redacted>`).join('&')}`
      : '';
    return `${url.origin}${url.pathname.replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/ig,
      '<guid>'
    )}${query}`;
  } catch {
    return String(value || '').slice(0, 500);
  }
}

function hostOf(value) {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return '';
  }
}

function classifyHost(host) {
  if (!host) return 'unknown';
  if (/\.dynamics\.com$|\.crm\d*\.dynamics\.com$/i.test(host)) return 'dynamics';
  if (/\.microsoft\.com$|\.office\.com$|\.microsoftonline\.com$|\.azureedge\.net$/i.test(host)) {
    return 'microsoft';
  }
  return 'external';
}

function pickCorrelationHeaders(headers = {}) {
  const selected = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (CORRELATION_HEADERS.has(key.toLowerCase())) selected[key.toLowerCase()] = String(value);
  }
  return selected;
}

function durationMs(start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) * 1000));
}

function increment(target, key) {
  target[key] = (target[key] || 0) + 1;
}

function sortedObject(value) {
  return Object.fromEntries(
    Object.entries(value).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  );
}

function summarizeDurations(values) {
  if (!values.length) return { count: 0, minMs: null, p50Ms: null, p95Ms: null, maxMs: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    minMs: sorted[0],
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted.at(-1),
  };
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
}
