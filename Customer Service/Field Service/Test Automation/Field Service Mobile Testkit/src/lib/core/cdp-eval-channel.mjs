// Raw-CDP implementation of the shared FSM evaluation-channel contract.

import { evalInFsm } from '../device/cdp.mjs';
import { sleep } from './util.mjs';

export class CdpEvalChannel {
  /** @param {import('../device/cdp.mjs').CdpClient} cdp */
  constructor(cdp) {
    this.cdp = cdp;
  }

  eval(expression, timeoutMs = 15000) {
    return evalInFsm(this.cdp, expression, timeoutMs);
  }

  click(selector) {
    return this.eval(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { ok:false, reason:'not-found' };
        el.scrollIntoView(); el.click();
        return { ok:true };
      })()
    `);
  }

  findByAria(substr) {
    return this.eval(`
      (() => {
        const el = [...document.querySelectorAll('[role="button"][aria-label], [aria-label]')]
          .find(e => (e.getAttribute('aria-label')||'').includes(${JSON.stringify(substr)}));
        if (!el) return { ok:false, reason:'not-found' };
        el.scrollIntoView(); el.click();
        return { ok:true, aria:(el.getAttribute('aria-label')||'').replace(/\\s+/g,' ').slice(0,80) };
      })()
    `);
  }

  aria(selector) {
    return this.eval(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        return el ? (el.getAttribute('aria-label') || null) : null;
      })()
    `);
  }

  async waitFor(expr, { predicate, timeoutMs = 30000, intervalMs = 500 } = {}) {
    const start = Date.now();
    let attempts = 0;
    let value = null;
    while (Date.now() - start < timeoutMs) {
      attempts++;
      value = await this.eval(expr).catch(() => null);
      if (predicate(value)) {
        return { ok: true, value, elapsedMs: Date.now() - start, attempts };
      }
      await sleep(intervalMs);
    }
    return { ok: false, value, elapsedMs: Date.now() - start, attempts };
  }
}
