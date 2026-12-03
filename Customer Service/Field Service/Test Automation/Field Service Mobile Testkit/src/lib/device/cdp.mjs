

import WebSocket from 'ws';
import http from 'node:http';
import { buildNetworkEmulationParams } from '../telemetry/network-controller.mjs';

const DEFAULT_PORT = 9222;
// With a remote adb server (ADB_SERVER_SOCKET), `adb forward` listens on that host.
export const cdpHost = () => process.env.FSM_CDP_HOST || '127.0.0.1';

function httpGet(port, path, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: cdpHost(), port, path }, res => {
      let body = '';
      res.on('data', c => (body += c));
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`http timeout for ${path}`)));
  });
}

/**
 * Minimal CDP client over a single WebSocket. Pending commands are tracked
 * by id; responses are dispatched by matching `id`. Non-`id` messages
 * (events) are accumulated in `events` for callers that want them.
 */
export class CdpClient {
  /** @param {WebSocket} ws */
  constructor(ws) {
    this.ws = ws;
    this.closed = false;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    ws.on('message', d => {
      let m;
      try { m = JSON.parse(d.toString()); } catch { return; }
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(`CDP ${m.error.code}: ${m.error.message}`));
        else resolve(m.result);
      } else if (m.method) {
        this.events.push(m);
      }
    });
    ws.on('close', () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) reject(new Error('CDP socket closed'));
      this.pending.clear();
    });
  }
  /**
   * Send a CDP command and await its response.
   * @param {string} method
   * @param {object} [params]
   * @param {number} [timeoutMs]
   */
  send(method, params = {}, timeoutMs = 20000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: v => { clearTimeout(t); resolve(v); },
        reject: e => { clearTimeout(t); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

function openWebSocket(wsUrl, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
    const tmo = setTimeout(() => { ws.terminate(); reject(new Error('ws open timeout')); }, timeoutMs);
    ws.once('open', () => { clearTimeout(tmo); resolve(ws); });
    ws.once('error', e => { clearTimeout(tmo); reject(e); });
  });
}

/**
 * Find the FSM WebView's devtools-remote socket name on the device.
 * Returns the suffix (e.g. "14073") that becomes part of
 * `localabstract:webview_devtools_remote_<suffix>`. Throws if FSM is not
 * running or "Enable remote debugging" is not turned on in the app.
 *
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 */
export function findFsmWebViewSocketSuffix(device) {
  const out = device.shell('cat /proc/net/unix');
  const suffixes = out
    .split(/\r?\n/)
    .map((line) => line.match(/@webview_devtools_remote_(\S+)/)?.[1] || null)
    .filter(Boolean);
  if (!suffixes.length) {
    throw new Error(
      'No @webview_devtools_remote_<pid> socket on device. ' +
      'Confirm FSM is open AND "Enable remote debugging for model-driven apps" ' +
      'is toggled ON in the FSM hamburger menu.'
    );
  }
  const packageName = device.pkg || 'com.microsoft.crm.crmphone.fieldServices';
  const packagePids = String(device.shell(`pidof ${packageName}`) || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const active = packagePids.find((pid) => suffixes.includes(pid));
  if (active) return active;
  if (suffixes.length === 1) return suffixes[0];
  throw new Error(
    `Could not identify the active FSM WebView socket. ` +
    `FSM pid(s): ${packagePids.join(', ') || 'none'}; socket suffixes: ${suffixes.join(', ')}.`
  );
}

/**
 * Find the FSM SPA page target via the forwarded CDP /json endpoint.
 * Filters out service workers and other targets — returns only the main
 * SPA page (URL must include both `crm` host hint and `nga/main.htm`).
 *
 * @param {number} port
 */
async function pickFsmPage(port) {
  const body = await httpGet(port, '/json');
  const targets = JSON.parse(body);
  const page = targets.find(t =>
    t.type === 'page' &&
    typeof t.url === 'string' &&
    /crm\d*\.dynamics\.com/.test(t.url) &&
    t.url.includes('nga/main.htm')
  );
  if (!page) {
    const summary = targets.map(t => `${t.type}: ${(t.url || '').substring(0, 60)}`).join('; ');
    throw new Error(`No FSM SPA page found in CDP targets. Got: ${summary || 'no targets'}`);
  }
  return page;
}

/**
 * Attach a CDP client to FSM's WebView SPA page. Sets up the adb forward,
 * picks the FSM page, opens the WebSocket, enables Runtime + Network.
 *
 * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {{ port?: number, preserveAdbForwards?: boolean, enableNetwork?: boolean }} [opts]
 * @returns {Promise<{ cdp: CdpClient, page: { id: string, url: string, title: string }, port: number }>}
 */
export async function attachFsmCdp(device, opts = {}) {
  const port = opts.port || DEFAULT_PORT;
  const suffix = findFsmWebViewSocketSuffix(device);
  if (!opts.preserveAdbForwards) device.adbCmd(['forward', '--remove-all']);
  device.adbCmd(['forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${suffix}`]);
  // Give adb's forwarder a beat to wire up before we hit /json.
  await new Promise(r => setTimeout(r, 250));
  const page = await pickFsmPage(port);
  const ws = await openWebSocket(page.webSocketDebuggerUrl);
  const cdp = new CdpClient(ws);
  await cdp.send('Runtime.enable');
  if (opts.enableNetwork !== false) await cdp.send('Network.enable');
  return { cdp, page: { id: page.id, url: page.url, title: page.title }, port };
}


export async function applyCdpProfile(cdp, profile) {
  await cdp.send('Network.emulateNetworkConditions', buildNetworkEmulationParams(profile));
}

/**
 * Convenience: eval an async JS expression inside the FSM SPA page and
 * return its (JSON-serialisable) value. Throws on uncaught exceptions in
 * the page.
 *
 * @param {CdpClient} cdp
 * @param {string} expression  — an async IIFE that returns a JSON-safe value
 * @param {number} [timeoutMs]
 */
export async function evalInFsm(cdp, expression, timeoutMs = 15000) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    timeout: timeoutMs,
  }, timeoutMs + 2000);
  if (r.exceptionDetails) {
    throw new Error('CDP eval exception: ' + (r.exceptionDetails.text || JSON.stringify(r.exceptionDetails)).slice(0, 300));
  }
  return r.result?.value;
}
