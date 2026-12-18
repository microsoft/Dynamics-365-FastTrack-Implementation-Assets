

import { sleep } from './util.mjs';

export class PlaywrightEvalChannel {
  /** @param {import('playwright').Page} page */
  constructor(page) {
    this.page = page;
  }

  /**
   * Evaluate a JS expression (an IIFE string, sync or async) inside the WebView
   * and return its JSON value. A hard timeout guards against a wedged page so
   * waitFor()'s poll loop can recover.
   */
  async eval(expression, timeoutMs = 15000) {
    return Promise.race([
      this.page.evaluate(expression),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`eval timeout after ${timeoutMs}ms`)), timeoutMs)),
    ]);
  }

  /** Click the first element matching a CSS selector. Returns {ok, reason?}. */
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

  /** Click the first element whose aria-label contains `substr`. */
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

  /** Read an element's aria-label. Returns string or null. */
  aria(selector) {
    return this.eval(`
      (() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        return el ? (el.getAttribute('aria-label') || null) : null;
      })()
    `);
  }

  /**
   * Poll `expr` until `predicate(value)` is truthy.
   * Returns { ok, value, elapsedMs, attempts }.
   */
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
