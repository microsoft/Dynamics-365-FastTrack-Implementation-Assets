

import { chromium } from 'playwright';
import { cdpHost, findFsmWebViewSocketSuffix } from '../device/cdp.mjs';
import { sleep } from './util.mjs';

const DEFAULT_PORT = 9222;
const CDP_PORT_ENV = 'FSM_CDP_PORT';
const PRESERVE_ADB_FORWARDS_ENV = 'FSM_PRESERVE_ADB_FORWARDS';

/**
 * Set up the adb forward to the FSM WebView devtools socket.
 * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {number} port
 * @returns {string} the socket suffix (FSM pid)
 */
export function forwardFsmWebView(device, port = DEFAULT_PORT, { preserveExisting = false } = {}) {
  const suffix = findFsmWebViewSocketSuffix(device); // throws with guidance if FSM/debug not ready
  if (!preserveExisting) device.adbCmd(['forward', '--remove-all']);
  device.adbCmd(['forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${suffix}`]);
  return suffix;
}

/** Pick the FSM SPA page from a connected browser. */
function pickFsmPage(browser) {
  const pages = browser.contexts().flatMap((c) => c.pages());
  const page = pages.find((p) => /nga\/main\.htm/.test(p.url())) || pages[0];
  if (!page) throw new Error('connectOverCDP succeeded but exposed no pages — is FSM on a WebView screen?');
  return page;
}

/**
 * Connect Playwright to the FSM WebView. Returns { browser, context, page, port }.
 * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
 * @param {{ port?: number, preserveAdbForwards?: boolean }} [opts]
 */
export async function connectFsm(device, opts = {}) {
  const port = opts.port ?? Number(process.env[CDP_PORT_ENV] || DEFAULT_PORT);
  const preserveAdbForwards = opts.preserveAdbForwards
    ?? process.env[PRESERVE_ADB_FORWARDS_ENV] === '1';
  try {
    forwardFsmWebView(device, port, { preserveExisting: preserveAdbForwards });
    await sleep(300); // let adb's forwarder wire up before connectOverCDP hits /json
    const browser = await chromium.connectOverCDP(`http://${cdpHost()}:${port}`);
    const page = pickFsmPage(browser);
    const context = page.context();
    return { browser, context, page, port };
  } catch (e) {
    throw new Error(
      `Could not attach Playwright to the Field Service Mobile WebView over CDP: ${e.message || e}\n` +
      'Run `npm run preflight:smoke` for a prerequisite check. Required state: device unlocked, FSM open and signed in, ' +
      '"Enable remote debugging for model-driven apps" ON, and Chrome force-stopped.'
    );
  }
}

/**
 * Cheap check that connectOverCDP works on this device/WebView build, so a
 * fixture can decide direct-drive vs raw-ws fallback. Never throws.
 * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device
 */
export async function probeConnectable(device, port = DEFAULT_PORT) {
  try {
    forwardFsmWebView(device, port);
    await sleep(250);
    const browser = await Promise.race([
      chromium.connectOverCDP(`http://${cdpHost()}:${port}`),
      new Promise((_, rej) => setTimeout(() => rej(new Error('connectOverCDP timeout')), 8000)),
    ]);
    await browser.close().catch(() => {});
    return true;
  } catch {
    return false;
  }
}
