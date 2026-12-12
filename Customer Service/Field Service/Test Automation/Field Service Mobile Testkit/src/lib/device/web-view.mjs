

import { remote } from 'webdriverio';
import { existsSync } from 'node:fs';
import { sleep } from '../core/util.mjs';

const FSM_WEBVIEW_PREFIX = 'WEBVIEW_com.microsoft.crm.crmphone';

/**
 * Resolve the chromedriver binary used by Appium for WebView context attach.
 * Priority: CHROMEDRIVER env → undefined (Appium will use its bundled driver / autodownload).
 *
 * Customers on self-hosted runners can set CHROMEDRIVER to point at any
 * version-matched chromedriver.exe / chromedriver. If unset, we omit the cap
 * entirely and let Appium handle it — that path works on most fresh installs.
 */
function resolveChromeDriver() {
  const fromEnv = process.env.CHROMEDRIVER;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return null;
}

/**
 * Build the standard Appium capabilities for FS Mobile.
 * Override any field by passing `extraCaps`.
 */
export function buildCaps(device, extraCaps = {}) {
  const caps = {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:udid': device.serial,
    'appium:appPackage': device.pkg,
    'appium:appActivity': 'com.microsoft.msapps.SplashActivity',
    'appium:noReset': true,
    'appium:fullReset': false,
    'appium:autoGrantPermissions': true,
    'appium:newCommandTimeout': 600,
    'appium:appWaitDuration': 30000,
    
    'appium:ensureWebviewsHavePages': false,
    // Auto-download a chromedriver matching the device's Chrome version.
    // Required on Android 16 where Chrome 148+ outpaces Appium's bundled
    // chromedriver. May require Appium server flag:
    //   appium --allow-insecure chromedriver_autodownload
    'appium:chromedriverAutodownload': true,
    ...extraCaps,
  };
  const cd = resolveChromeDriver();
  if (cd) caps['appium:chromedriverExecutable'] = cd;
  return caps;
}

/**
 * Appium session + FS Mobile WebView context wrapper. Owns the webdriverio
 * driver, the WebView context attach, and provides high-level probes.
 *
 * Lifecycle:
 *   const wv = new WebView(device);
 *   await wv.connect();
 *   const state = await wv.probeState();
 *   await wv.disconnect();
 */
export class WebView {
  /**
   * @param {import('./android-device-adapter.mjs').AndroidDeviceAdapter} device
   * @param {object} [options]
   * @param {string} [options.appiumUrl='http://127.0.0.1:4723']
   * @param {object} [options.extraCaps]
   * @param {('error'|'warn'|'info'|'debug'|'trace')} [options.logLevel='warn']
   */
  constructor(device, options = {}) {
    this.device = device;
    this.appiumUrl = options.appiumUrl ?? process.env.APPIUM_URL ?? 'http://127.0.0.1:4723';
    this.extraCaps = options.extraCaps ?? {};
    this.logLevel = options.logLevel ?? 'warn';
    /** @type {import('webdriverio').Browser | null} */
    this.driver = null;
    this.tapCount = 0;
  }

  /** Open the Appium session and attach to the FS Mobile WebView context. */
  async connect() {
    const u = new URL(this.appiumUrl);
    this.driver = await remote({
      hostname: u.hostname,
      port: parseInt(u.port || '4723', 10),
      path: u.pathname === '/' ? '/' : u.pathname,
      protocol: u.protocol.replace(':', ''),
      capabilities: {
        alwaysMatch: buildCaps(this.device, this.extraCaps),
        firstMatch: [{}],
      },
      logLevel: this.logLevel,
    });
    await this.attachWebView();
    return this;
  }

  /**
   * Wait for and switch into the FS Mobile WebView context.
   * Retries for up to `timeoutMs` because the WebView page can take several
   * seconds to register after launch.
   */
  async attachWebView(timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ctxs = await this.driver.getContexts();
      const wv = ctxs.find(c => typeof c === 'string' && c.startsWith(FSM_WEBVIEW_PREFIX));
      if (wv) {
        await this.driver.switchContext(wv);
        return wv;
      }
      await sleep(1000);
    }
    throw new Error(
      `No FS Mobile WebView context after ${timeoutMs}ms. ` +
      `Confirm "Enable remote debugging for model-driven apps" is ON in the FSM hamburger menu, ` +
      `and that Chrome is force-stopped (it competes for @chrome_devtools_remote socket).`
    );
  }

  /** Close the Appium session. Safe to call when already closed. */
  async disconnect() {
    if (this.driver) {
      try { await this.driver.deleteSession(); } catch { /* ignore */ }
      this.driver = null;
    }
  }

  // ---------- Probes ----------

  /**
   * One-shot DOM + Xrm state snapshot. Local + cheap (~50ms even under bad
   * network — does NOT call out, only reads window/document state).
   *
   * @returns {Promise<{
   *   ts: number, onLine: boolean, isOffline: boolean,
   *   clientState: string|null, ariaLabel: string|null, ariaText: string|null
   * }>}
   */
  async probeState() {
    return this.driver.executeScript(`
      const gc = window.Xrm && window.Xrm.Utility && window.Xrm.Utility.getGlobalContext && window.Xrm.Utility.getGlobalContext();
      const c = gc && gc.client;
      const btn = document.querySelector('[data-id="offlineButton"]');
      return {
        ts: Date.now(),
        onLine: navigator.onLine,
        isOffline: c && c.isOffline && c.isOffline(),
        clientState: c && c.getClientState && c.getClientState(),
        ariaLabel: btn && btn.getAttribute('aria-label'),
        ariaText: btn && (btn.textContent || '').trim().slice(0, 40),
      };
    `, []);
  }

  
  async startRtt(label) {
    return this.driver.executeScript(`
      const lbl = arguments[0];
      window.__mobileops_rtt = window.__mobileops_rtt || {};
      window.__mobileops_rtt[lbl] = { status: 'pending', start: Date.now() };
      try {
        Xrm.WebApi.online.retrieveMultipleRecords('systemuser', '?$select=fullname&$top=1')
          .then(r => { window.__mobileops_rtt[lbl] = { status: 'ok', start: window.__mobileops_rtt[lbl].start, end: Date.now(), count: (r.entities||[]).length }; })
          .catch(e => { window.__mobileops_rtt[lbl] = { status: 'fail', start: window.__mobileops_rtt[lbl].start, end: Date.now(), error: (e && (e.message||e.toString()||'')).slice(0,200) }; });
      } catch (e) {
        window.__mobileops_rtt[lbl] = { status: 'fail', start: window.__mobileops_rtt[lbl].start, end: Date.now(), error: 'throw: ' + (e && e.message) };
      }
      return window.__mobileops_rtt[lbl].start;
    `, [label]);
  }

  /**
   * Poll for a previously-started RTT measurement.
   * Tolerates transient transport failures (each poll is short-lived).
   *
   * @returns {Promise<{status:'ok'|'fail'|'timeout', elapsedMs:number, [k:string]: any}>}
   */
  async pollRtt(label, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const r = await this.driver.executeScript(
          `return window.__mobileops_rtt && window.__mobileops_rtt[arguments[0]];`,
          [label],
        );
        if (r && r.status !== 'pending') {
          return { ...r, elapsedMs: r.end - r.start };
        }
      } catch { /* transport hiccup — retry */ }
      await sleep(250);
    }
    return { status: 'timeout', elapsedMs: timeoutMs };
  }

  /** Convenience: start + poll one RTT measurement. */
  async measureRtt(label, timeoutMs = 30_000) {
    await this.startRtt(label);
    return this.pollRtt(label, timeoutMs);
  }

  /**
   * Start a concurrent state sampler. Calls probeState every `intervalMs`,
   * pushes results into a returned array. Stop by calling the returned
   * `stop()` function.
   *
   * @returns {{ samples: Array, stop: () => Promise<Array> }}
   */
  startSampler(intervalMs = 1000) {
    const samples = [];
    let stopped = false;
    const promise = (async () => {
      while (!stopped) {
        try { samples.push(await this.probeState()); }
        catch (e) { samples.push({ ts: Date.now(), error: (e.message || '').slice(0, 120) }); }
        await sleep(intervalMs);
      }
    })();
    return {
      samples,
      async stop() { stopped = true; await promise; return samples; },
    };
  }

  // ---------- Tap-counted interaction (M-Storyboard groundwork) ----------

  /**
   * Find an element by `[data-id]`. Throws after timeoutMs if not found.
   * @returns {Promise<import('webdriverio').Element>}
   */
  async findByDataId(dataId, timeoutMs = 10_000) {
    const sel = `[data-id="${dataId}"]`;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const el = await this.driver.$(sel);
      if (await el.isExisting()) return el;
      await sleep(200);
    }
    throw new Error(`Element with data-id="${dataId}" not found within ${timeoutMs}ms`);
  }

  /**
   * Click an element and increment tap counter. The counter is what powers
   * M-Storyboard's "X clicks to complete a booking" narrative.
   */
  async click(elementOrDataId) {
    const el = typeof elementOrDataId === 'string'
      ? await this.findByDataId(elementOrDataId)
      : elementOrDataId;
    await el.click();
    this.tapCount++;
    return this.tapCount;
  }

  /**
   * Poll the DOM for a CSS selector to satisfy a predicate. Returns the
   * first matching state. Useful as a "wait for the page to be ready"
   * primitive — e.g. wait for a known data-id, or wait for a spinner
   * count to drop to 0.
   *
   * @param {object} args
   * @param {string} args.selector CSS selector to count on each tick.
   * @param {(count:number)=>boolean} args.predicate Resolves when this returns true.
   * @param {number} [args.timeoutMs=30000]
   * @param {number} [args.intervalMs=500]
   * @param {string} [args.label] Optional log label.
   * @returns {Promise<{ok:boolean, count:number, elapsedMs:number}>}
   */
  async waitForSelectorCount({ selector, predicate, timeoutMs = 30_000, intervalMs = 500, label }) {
    const t0 = Date.now();
    let lastCount = -1;
    while (Date.now() - t0 < timeoutMs) {
      const count = await this.driver.execute((sel) => document.querySelectorAll(sel).length, selector);
      if (count !== lastCount && label) {
        // No-op log hook — caller can read elapsedMs from the return
        lastCount = count;
      } else {
        lastCount = count;
      }
      if (predicate(count)) return { ok: true, count, elapsedMs: Date.now() - t0 };
      await sleep(intervalMs);
    }
    return { ok: false, count: lastCount, elapsedMs: Date.now() - t0 };
  }

  
  async waitForFormReady(timeoutMs = 45_000) {
    const t0 = Date.now();
    const spinnerGone = await this.waitForSelectorCount({
      selector: '.loadingContainer, [role="progressbar"], .spinner',
      predicate: (n) => n === 0,
      timeoutMs,
      intervalMs: 500,
    });
    const formPresent = await this.waitForSelectorCount({
      selector: '[data-id="editFormRoot"]',
      predicate: (n) => n > 0,
      timeoutMs: Math.max(1000, timeoutMs - (Date.now() - t0)),
      intervalMs: 250,
    });
    return {
      ok: spinnerGone.ok && formPresent.ok,
      spinnerGone, formPresent,
      elapsedMs: Date.now() - t0,
    };
  }

  /** Reset the tap counter (e.g. between storyboard scenes). */
  resetTapCount() { const n = this.tapCount; this.tapCount = 0; return n; }

  /**
   * Snapshot every `[data-id]` visible in the FSM SPA, with text content,
   * aria-label, tag, role and bounding rect. This is the M-Storyboard
   * discovery primitive: drop it into the manifest per scene and read it
   * back to identify which selectors to wire for subsequent runs.
   *
   * Capped at `limit` elements to keep manifests sane on busy pages.
   * @returns {Promise<{count:number, items:Array<{dataId:string,tag:string,role:string|null,ariaLabel:string|null,text:string,rect:{x:number,y:number,w:number,h:number}|null,visible:boolean}>}>}
   */
  async dumpDataIds(limit = 200) {
    return this.driver.execute((cap) => {
      const all = Array.from(document.querySelectorAll('[data-id]'));
      const out = [];
      for (const el of all) {
        if (out.length >= cap) break;
        const r = el.getBoundingClientRect();
        const visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0;
        const text = (el.innerText || el.textContent || '').trim().slice(0, 120);
        out.push({
          dataId: el.getAttribute('data-id'),
          tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role'),
          ariaLabel: el.getAttribute('aria-label'),
          text,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          visible,
        });
      }
      return { count: all.length, items: out };
    }, limit);
  }

  /**
   * Broader DOM probe — useful when `[data-id]` doesn't cover the elements
   * you need to interact with (e.g. virtualised grid rows in FSM). Captures
   * every element matching the given roles (defaults cover most touch
   * targets: row, button, link, listitem, menuitem, tab, gridcell, treeitem).
   * Returns the same shape as dumpDataIds plus the `selector` field showing
   * which role bucket matched.
   */
  async dumpInteractiveElements({ roles, limit = 300, minSize = 20 } = {}) {
    const rolesList = roles ?? ['row', 'button', 'link', 'listitem', 'menuitem', 'tab', 'gridcell', 'treeitem', 'option', 'checkbox'];
    return this.driver.execute((rolesIn, cap, minSz) => {
      const sel = rolesIn.map(r => `[role="${r}"]`).join(',');
      const all = Array.from(document.querySelectorAll(sel));
      const out = [];
      for (const el of all) {
        if (out.length >= cap) break;
        const r = el.getBoundingClientRect();
        if (r.width < minSz || r.height < minSz) continue;
        const visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0;
        const text = (el.innerText || el.textContent || '').trim().slice(0, 120);
        out.push({
          role: el.getAttribute('role'),
          tag: el.tagName.toLowerCase(),
          dataId: el.getAttribute('data-id') || null,
          ariaLabel: el.getAttribute('aria-label'),
          text,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          visible,
        });
      }
      return { count: all.length, items: out };
    }, rolesList, limit, minSize);
  }

  // ---------- M2: Model-driven form primitives (Xrm.Page-backed) ----------

  /**
   * Run a snippet inside the WebView with Xrm.Page in scope. The snippet must
   * be a synchronous function body returning a JSON-serialisable value (or
   * `undefined`). `body` is interpolated into a wrapper that resolves Xrm.Page
   * and exposes it as `xrm`. On any throw, returns `{ ok:false, reason, error }`.
   */
  async _xrmEval(body, vars = {}) {
    const declVars = Object.entries(vars)
      .map(([k, v]) => `var ${k} = ${JSON.stringify(v)};`)
      .join('\n');
    const script = `
      ${declVars}
      try {
        var xrm = (window.Xrm && Xrm.Page) ? Xrm.Page : null;
        if (!xrm || !xrm.getAttribute) return { ok:false, reason:'no-xrm-page', hasXrm:!!window.Xrm };
        ${body}
      } catch (e) {
        return { ok:false, reason:'exception', error: String(e && e.message ? e.message : e) };
      }
    `;
    return await this.driver.executeScript(script, []);
  }

  /**
   * Stronger form-ready check than `waitForFormReady`. Polls Xrm.Page until:
   *   - getFormType() returns a real form (>0 means Create/Update/ReadOnly/...)
   *   - getEntityName() returns the expected entity (if `expectedEntity` provided)
   *   - attributes.get().length is stable across `stableProbes` consecutive polls
   *   - then waits `settleMs` for any post-mount onload handlers to run
   *
   * This is the right thing to wait for before issuing setAttribute/click on
   * controls — Microsoft's own onChange/onSave handlers (e.g.
   * FS.BookableResourceBooking.Library.js) throw "Cannot read properties of
   * null (reading 'ui')" if you trigger field events before the form has
   * fully mounted.
   */
  async waitForFormFullyReady({
    expectedEntity = null,
    timeoutMs = 30_000,
    intervalMs = 400,
    stableProbes = 3,
    settleMs = 1500,
    label = 'form-fully-ready',
  } = {}) {
    const started = Date.now();
    let lastCount = -1;
    let stable = 0;
    let lastProbe = null;
    while (Date.now() - started < timeoutMs) {
      lastProbe = await this._xrmEval(`
        var data = xrm.data || (xrm.getData && xrm.getData());
        var entity = data && data.entity;
        var attrs = entity && entity.attributes && entity.attributes.get ? entity.attributes.get() : [];
        var ui = xrm.ui || (xrm.getUi && xrm.getUi());
        var ft = ui && ui.getFormType ? ui.getFormType() : 0;
        var name = entity && entity.getEntityName ? entity.getEntityName() : null;
        return { ok:true, formType: ft, entityName: name, attrCount: attrs.length };
      `).catch(e => ({ ok: false, reason: 'eval-failed', error: String(e.message || e).slice(0, 120) }));
      if (lastProbe && lastProbe.ok && lastProbe.formType > 0 &&
          (!expectedEntity || lastProbe.entityName === expectedEntity)) {
        if (lastProbe.attrCount === lastCount && lastProbe.attrCount > 0) {
          stable++;
          if (stable >= stableProbes) {
            await new Promise(r => setTimeout(r, settleMs));
            return { ok: true, label, elapsedMs: Date.now() - started, ...lastProbe, settleMs };
          }
        } else {
          stable = 0;
        }
        lastCount = lastProbe.attrCount;
      }
      await new Promise(r => setTimeout(r, intervalMs));
    }
    return { ok: false, label, elapsedMs: Date.now() - started, lastProbe };
  }

  /**
   * Dismiss any Dynamics "Script Error" / generic error dialogs that may be
   * blocking interaction. Clicks [data-id="errorOkButton"] in a loop until
   * none remain. Returns the number of dialogs dismissed and the last error
   * details captured (for diagnostics).
   */
  async dismissErrorDialogs(maxAttempts = 5) {
    const dismissed = [];
    for (let i = 0; i < maxAttempts; i++) {
      const detail = await this.driver.executeScript(`
        var dlg = document.querySelector('[data-id="errorDialogdialog"], [data-id="errorDialog"]');
        if (!dlg) return null;
        var details = {};
        for (var k = 0; k < 8; k++) {
          var el = document.querySelector('[data-id="errorDetail_' + k + '"]');
          if (el) details['detail_' + k] = (el.textContent || '').trim().slice(0, 240);
        }
        var sub = document.querySelector('[data-id="errorDialog_subtitle"]');
        if (sub) details.subtitle = (sub.textContent || '').trim().slice(0, 240);
        return details;
      `, []);
      if (!detail) break;
      dismissed.push(detail);
      try {
        const ok = await this.driver.$('[data-id="errorOkButton"]');
        if (await ok.isExisting()) {
          await ok.click();
          this.tapCount++;
          await new Promise(r => setTimeout(r, 400));
        } else {
          const close = await this.driver.$('[data-id="dialogCloseIconButton"]');
          if (await close.isExisting()) { await close.click(); this.tapCount++; await new Promise(r => setTimeout(r, 400)); }
          else break;
        }
      } catch {
        break;
      }
    }
    return { count: dismissed.length, dismissed };
  }

  /**
   * Set a scalar value on a form attribute via Xrm.Page.
   *
   * Handles:
   *   - string, number, boolean → setValue passes through
   *   - Date → must be a Date instance; we serialise to ISO and rehydrate inside the WebView
   *   - null → setValue(null) (clears the field)
   *
   * For lookups use setLookupValue(); for option sets pick a label with
   * setOptionSet(). This function deliberately rejects {entityType,id,name}
   * shapes so callers don't accidentally use it for lookups.
   *
   * @returns {{ ok, reason?, previous?, current?, dirty? }}
   */
  async setAttribute(logicalName, value, { fireOnChange = true } = {}) {
    let kind = typeof value;
    let payload = value;
    if (value === null || value === undefined) {
      kind = 'null';
    } else if (value instanceof Date) {
      kind = 'date';
      payload = value.toISOString();
    } else if (Array.isArray(value) || (kind === 'object')) {
      return { ok: false, reason: 'use-setLookup-or-setOptionSet', value };
    }
    return await this._xrmEval(`
      var attr = xrm.getAttribute(logicalName);
      if (!attr) return { ok:false, reason:'attr-missing', logicalName: logicalName };
      var previous = attr.getValue();
      var next = payload;
      if (kind === 'date') next = new Date(payload);
      if (kind === 'null') next = null;
      attr.setValue(next);
      if (fireOnChange) attr.fireOnChange();
      return {
        ok: true,
        logicalName: logicalName,
        previous: previous && previous.toISOString ? previous.toISOString() : previous,
        current: next && next.toISOString ? next.toISOString() : next,
        dirty: !!(attr.getIsDirty && attr.getIsDirty()),
      };
    `, { logicalName, payload, kind, fireOnChange });
  }

  /**
   * Read a scalar value from a form attribute. Dates come back as ISO strings.
   * Lookups come back as the raw lookup array (id, name, entityType per item).
   */
  async getAttribute(logicalName) {
    return await this._xrmEval(`
      var attr = xrm.getAttribute(logicalName);
      if (!attr) return { ok:false, reason:'attr-missing', logicalName: logicalName };
      var v = attr.getValue();
      var serialised = v;
      if (v instanceof Date) serialised = v.toISOString();
      return {
        ok: true,
        logicalName: logicalName,
        value: serialised,
        dirty: !!(attr.getIsDirty && attr.getIsDirty()),
        required: attr.getRequiredLevel ? attr.getRequiredLevel() : null,
        type: attr.getAttributeType ? attr.getAttributeType() : null,
      };
    `, { logicalName });
  }

  /**
   * Pick an option from an option-set/multi-select-option-set by label or
   * numeric value. Use this for fields like `bookingstatus`, `prioritycode`,
   * etc. Label match is case-insensitive trim. Pass `value` (number) to skip
   * label matching.
   */
  async setOptionSet(logicalName, { label, value } = {}) {
    return await this._xrmEval(`
      var attr = xrm.getAttribute(logicalName);
      if (!attr) return { ok:false, reason:'attr-missing', logicalName: logicalName };
      var ctrls = attr.controls && attr.controls.get && attr.controls.get();
      var opts = (ctrls && ctrls[0] && ctrls[0].getOptions) ? ctrls[0].getOptions() : (attr.getOptions ? attr.getOptions() : []);
      var picked = null;
      if (value !== null && value !== undefined) {
        for (var i = 0; i < opts.length; i++) if (opts[i].value === value) { picked = opts[i]; break; }
      } else if (label) {
        var target = String(label).trim().toLowerCase();
        for (var j = 0; j < opts.length; j++) if (String(opts[j].text || '').trim().toLowerCase() === target) { picked = opts[j]; break; }
      }
      if (!picked) return { ok:false, reason:'option-missing', label: label, value: value, options: opts.map(function(o){return {value:o.value,text:o.text};}) };
      attr.setValue(picked.value);
      attr.fireOnChange();
      return { ok:true, logicalName: logicalName, value: picked.value, text: picked.text, dirty: !!(attr.getIsDirty && attr.getIsDirty()) };
    `, { logicalName, label, value });
  }

  /**
   * Set a lookup attribute. Pass the target record info — we don't perform a
   * search; this expects the caller already knows the GUID (likely from a
   * fixture or a prior pac org fetch).
   *
   * @param logicalName e.g. "msdyn_workorder"
   * @param target {id, name, entityType}  — entityType is the LOGICAL name
   */
  async setLookup(logicalName, { id, name, entityType }) {
    if (!id || !name || !entityType) {
      return { ok: false, reason: 'missing-target-fields', got: { id, name, entityType } };
    }
    return await this._xrmEval(`
      var attr = xrm.getAttribute(logicalName);
      if (!attr) return { ok:false, reason:'attr-missing', logicalName: logicalName };
      var bracketed = id.charAt(0) === '{' ? id : ('{' + id + '}');
      attr.setValue([{ id: bracketed, name: name, entityType: entityType }]);
      attr.fireOnChange();
      return { ok:true, logicalName: logicalName, value: attr.getValue(), dirty: !!(attr.getIsDirty && attr.getIsDirty()) };
    `, { logicalName, id, name, entityType });
  }

  /**
   * Snapshot the form's overall state — useful for assertions before/after a
   * save: which attrs are dirty, which controls are required, what's the
   * form's id, etc.
   */
  async getFormState() {
    return await this._xrmEval(`
      var data = xrm.data || (xrm.getData && xrm.getData());
      var entity = (data && data.entity) || xrm;
      var attrs = entity.attributes && entity.attributes.get ? entity.attributes.get() : [];
      var dirty = [];
      var required = [];
      for (var i = 0; i < attrs.length; i++) {
        var a = attrs[i];
        var name = a.getName ? a.getName() : null;
        if (!name) continue;
        if (a.getIsDirty && a.getIsDirty()) dirty.push(name);
        var lvl = a.getRequiredLevel ? a.getRequiredLevel() : null;
        if (lvl === 'required') required.push(name);
      }
      return {
        ok: true,
        isDirty: !!(entity.getIsDirty && entity.getIsDirty()),
        entityName: entity.getEntityName ? entity.getEntityName() : null,
        id: entity.getId ? entity.getId() : null,
        dirty: dirty,
        required: required,
        attrCount: attrs.length,
      };
    `);
  }

  /**
   * Click the form Save button (data-id="quickCreateSave") and wait for the
   * form to settle. Settle = the form goes from dirty → clean OR an error
   * notification appears. Returns the post-save form state.
   *
   * @param timeoutMs how long to wait for clean (default 8s)
   */
  async saveForm(timeoutMs = 8000) {
    const before = await this.getFormState();
    const sel = '[data-id="quickCreateSave"]';
    const btn = await this.driver.$(sel);
    if (!(await btn.isExisting())) {
      return { ok: false, reason: 'save-button-missing', before };
    }
    try {
      await btn.click();
    } catch (e) {
      return { ok: false, reason: 'save-click-failed', error: (e.message || '').slice(0, 200), before };
    }
    this.tapCount++;

    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 400));
      last = await this.getFormState();
      if (last && last.ok && last.isDirty === false) {
        return { ok: true, settled: 'clean', elapsedMs: timeoutMs - (deadline - Date.now()), before, after: last };
      }
    }
    return { ok: false, reason: 'save-not-settled', timeoutMs, before, after: last };
  }

  /**
   * Discovery primitive: dump any visible validation error notifications on
   * the form (banners, field-level errors). Use after a failed save to see
   * what FSM rejected.
   */
  async dumpValidationErrors() {
    return await this.driver.executeScript(`
      var out = [];
      // Form notifications surface as global-notification-* or .form-notification
      document.querySelectorAll('[data-id*="notification"], [class*="notification"]').forEach(function(el){
        var t = (el.textContent || '').trim();
        if (!t || t.length < 4) return;
        out.push({
          dataId: el.getAttribute('data-id'),
          cls: el.className,
          text: t.slice(0, 240),
        });
      });
      // Field-level errors often appear as [data-id$="-error"] or [aria-invalid="true"]
      document.querySelectorAll('[aria-invalid="true"], [data-id$="-error-message"]').forEach(function(el){
        out.push({
          dataId: el.getAttribute('data-id'),
          cls: el.className,
          text: (el.textContent || '').trim().slice(0, 240),
        });
      });
      return { count: out.length, items: out };
    `, []);
  }
}

// ---------- Static helpers (no driver needed) ----------

/**
 * Compute min/p50/p95/max from a list of RTT results.
 * Returns nulls when no successful samples exist.
 */
export function summariseRtts(rtts) {
  const ok = rtts.filter(r => r.status === 'ok').map(r => r.elapsedMs).sort((a, b) => a - b);
  const failed = rtts.filter(r => r.status !== 'ok').length;
  const p = (q) => ok.length ? ok[Math.min(ok.length - 1, Math.floor(q * ok.length))] : null;
  return {
    n: rtts.length, ok: ok.length, failed,
    min: ok[0] ?? null, p50: p(0.5), p95: p(0.95), max: ok[ok.length - 1] ?? null,
  };
}

/**
 * Detect ARIA-label transitions in a sample series. Returns array of
 * {at, from, to}. Useful for asserting the offline-state machine edges.
 */
export function detectAriaTransitions(samples) {
  const transitions = [];
  let prev = null;
  for (const s of samples) {
    if (!s) continue;
    const v = s.ariaLabel;
    if (v != null && v !== prev) {
      transitions.push({ at: s.ts, from: prev, to: v });
      prev = v;
    }
  }
  return transitions;
}
