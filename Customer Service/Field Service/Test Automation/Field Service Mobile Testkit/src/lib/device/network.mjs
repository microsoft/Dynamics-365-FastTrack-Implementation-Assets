

import { sleep } from '../core/util.mjs';

/**
 * Set radio state via Appium's mobile extension.
 * @param {import('./web-view.mjs').WebView} webView
 * @param {{ wifi: boolean, data: boolean }} state
 */
export async function setConnectivity(webView, { wifi, data }) {
  
  await webView.driver.execute('mobile: setConnectivity', { wifi, data });
}

/** Drop both radios. */
export async function goOffline(webView) {
  await setConnectivity(webView, { wifi: false, data: false });
}

/** Restore both radios. */
export async function goOnline(webView) {
  await setConnectivity(webView, { wifi: true, data: true });
}


export async function runMicroDropPattern(webView, { offMs, onMs, cycles, onIteration }) {
  for (let i = 0; i < cycles; i++) {
    await goOffline(webView);
    await sleep(offMs);
    await goOnline(webView);
    if (onIteration) await onIteration(i);
    if (onMs > 0 && i < cycles - 1) await sleep(onMs);
  }
}

/**
 * Phase C placeholder — host-side bandwidth shaping via clumsy (Windows) or
 * tc (Linux/macOS). Not implemented in this scaffold; left as a known gap.
 *
 * @throws Always — call site should fall through to manual host config.
 */
export async function applyClumsyProfile(/* webView, profile */) {
  throw new Error(
    'applyClumsyProfile is not implemented. Use an approved shaping tool — ' +
    'configure clumsy/tc manually on the host for now, and pair it with the ' +
    'Appium radio toggles via runMicroDropPattern for combined effects.'
  );
}
