

import { XMLParser } from 'fast-xml-parser';

const PARSER = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

/** Parse `bounds="[x1,y1][x2,y2]"` → {x1,y1,x2,y2,cx,cy}. */
function parseBounds(b) {
  const m = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(b || '');
  if (!m) return null;
  const [x1, y1, x2, y2] = m.slice(1).map(Number);
  return { x1, y1, x2, y2, cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) };
}

/** Recursively flatten uiautomator node tree. */
function flatten(node, out = []) {
  if (!node) return out;
  const arr = Array.isArray(node) ? node : [node];
  for (const n of arr) {
    out.push(n);
    if (n.node) flatten(n.node, out);
  }
  return out;
}

export class FsmNativeControls {
  /**
   * @param {import('../device/android-device-adapter.mjs').AndroidDeviceAdapter} device  for uiautomator + input
   * @param {import('playwright').Page} page                     for CDP tap-to-open + verify
   */
  constructor(device, page) {
    this.device = device;
    this.page = page;
  }

  /** Dump the current OS UI hierarchy and return a flat list of nodes. */
  async _dumpNodes() {
    // -c /dev/tty streams the XML to stdout on modern Android; fall back to file.
    let xml;
    try {
      xml = this.device.shell('uiautomator dump /dev/tty 2>/dev/null');
      if (!xml.includes('<hierarchy')) throw new Error('no hierarchy');
    } catch {
      this.device.shell('uiautomator dump /sdcard/uidump.xml');
      xml = this.device.shell('cat /sdcard/uidump.xml');
    }
    const start = xml.indexOf('<hierarchy');
    if (start >= 0) xml = xml.slice(start);
    const tree = PARSER.parse(xml);
    return flatten(tree.hierarchy?.node || []);
  }

  /** True if a native date/time picker is currently open. */
  async pickerOpen() {
    const nodes = await this._dumpNodes();
    return nodes.some((n) => /DatePicker|TimePicker/.test(n['@_class'] || '') || /android:id\/(datePicker|timePicker)/.test(n['@_resource-id'] || ''));
  }

  /** Tap the OS button (SET/OK/CANCEL/DONE) by text or resource-id. Returns {ok}. */
  async _tapButton(match = /^(SET|OK|DONE)$/i) {
    const nodes = await this._dumpNodes();
    const re = match instanceof RegExp ? match : new RegExp(match, 'i');
    const btn = nodes.find((n) =>
      /Button/.test(n['@_class'] || '') &&
      (re.test(n['@_text'] || '') || re.test((n['@_resource-id'] || '').split('/')[1] || '')));
    if (!btn) return { ok: false, reason: 'button-not-found' };
    const b = parseBounds(btn['@_bounds']);
    this.device.shell(`input tap ${b.cx} ${b.cy}`);
    await this.page.waitForTimeout(600);
    return { ok: true, tapped: btn['@_text'] || btn['@_resource-id'] };
  }

  /**
   * Open a field's native picker by CDP-tapping its visible display element.
   * @param {string} field  attribute logical name (e.g. 'starttime')
   * @param {'date'|'time'} which  which sub-display to tap
   */
  async _openPicker(field, which) {
    const target = await this.page.evaluate(({ f, w }) => {
      const c = document.querySelector(`[data-id="${f}-FieldSectionItemContainer"]`);
      if (!c) return null;
      c.scrollIntoView({ block: 'center' });
      let el = null;
      if (w === 'time') {
        el = c.querySelector('[aria-label^="Time of "]') ||
          [...c.querySelectorAll('*')].find((e) => e.childElementCount === 0 && /\b\d{1,2}:\d{2}\s*(AM|PM)\b/i.test(e.textContent || ''));
      } else {
        // date lives in the visible text input's .value (m/d/yyyy), box is real
        el = c.querySelector('input[data-id$="date-time-input"]') ||
             [...c.querySelectorAll('input[type="text"]')].find((i) => /\d{1,2}\/\d{1,2}\/\d{4}/.test(i.value || ''));
      }
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return null;
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), val: el.value || (el.textContent || '').trim() };
    }, { f: field, w: which });
    if (!target) return { ok: false, reason: 'display-not-found' };
    await this.page.mouse.click(target.cx, target.cy);
    await this.page.waitForTimeout(1200);
    if (!(await this.pickerOpen())) return { ok: false, reason: 'picker-did-not-open', target };
    return { ok: true, target };
  }

  /**
   * Set a NATIVE date field to a specific day. Opens the OS DatePicker, navigates
   * months if needed, taps the day (by content-desc), presses SET, verifies model.
   * @param {string} field
   * @param {Date|string} date  target date (day/month/year used)
   * @returns {Promise<{ok:boolean, model?:string, reason?:string}>}
   */
  async setDate(field, date) {
    const target = new Date(date);
    if (isNaN(target.getTime())) return { ok: false, reason: 'bad-date' };
    const opened = await this._openPicker(field, 'date');
    if (!opened.ok) return opened;

    const wantDesc = `${String(target.getDate()).padStart(2, '0')} ${target.toLocaleString('en-US', { month: 'long' })} ${target.getFullYear()}`;
    // month navigation: tap next/prev until the wanted month-year cells appear (max 24 hops)
    for (let hop = 0; hop < 24; hop++) {
      const nodes = await this._dumpNodes();
      const dayCell = nodes.find((n) => (n['@_content-desc'] || '') === wantDesc);
      if (dayCell) {
        const b = parseBounds(dayCell['@_bounds']);
        this.device.shell(`input tap ${b.cx} ${b.cy}`);
        await this.page.waitForTimeout(500);
        break;
      }
      // decide direction: is any visible cell's year/month after or before target?
      const anyCell = nodes.find((n) => /\d{2} \w+ \d{4}/.test(n['@_content-desc'] || ''));
      const navRe = this._monthDirection(anyCell?.['@_content-desc'], target);
      const navBtn = nodes.find((n) => new RegExp(navRe, 'i').test(n['@_content-desc'] || '') || new RegExp(navRe, 'i').test(n['@_text'] || ''));
      if (!navBtn) return { ok: false, reason: 'cannot-navigate-to-month', want: wantDesc };
      const nb = parseBounds(navBtn['@_bounds']);
      this.device.shell(`input tap ${nb.cx} ${nb.cy}`);
      await this.page.waitForTimeout(500);
    }

    const set = await this._tapButton(/^(SET|OK|DONE)$/i);
    if (!set.ok) return { ok: false, reason: 'set-not-found' };
    const model = await this.page.evaluate((f) => { const v = window.Xrm.Page.getAttribute(f)?.getValue(); return v ? new Date(v).toISOString() : null; }, field);
    const ok = model && new Date(model).getDate() === target.getDate() && new Date(model).getMonth() === target.getMonth();
    return { ok: !!ok, model, want: wantDesc };
  }

  _monthDirection(visibleDesc, target) {
    // returns a regex matching the correct next/prev nav button
    if (!visibleDesc) return 'next|forward';
    const m = /\d{2} (\w+) (\d{4})/.exec(visibleDesc);
    if (!m) return 'next|forward';
    const visible = new Date(`${m[1]} 1, ${m[2]}`);
    const wantM = new Date(target.getFullYear(), target.getMonth(), 1);
    return wantM > visible ? 'next|forward' : 'previous|back';
  }

  /**
   * Set a NATIVE text/number input via the OS keyboard. Taps the field's visible
   * input to focus (invoking the OS keyboard — numeric keyboard for number fields,
   * per the FSM native-input setting), clears it, then `adb input text`, commits,
   * and verifies the model. Caller must ensure the field's TAB is active first.
   * @param {string} field
   * @param {string|number} text
   */
  async setNativeText(field, text) {
    const clearing = text == null || String(text) === '';
    const target = await this.page.evaluate((f) => {
      const c = document.querySelector(`[data-id="${f}-FieldSectionItemContainer"]`);
      if (!c) return null;
      c.scrollIntoView({ block: 'center' });
      // prefer the VISIBLE display input (real box, not a combobox, not date/time)
      const vis = [...c.querySelectorAll('input,textarea')].find((i) => {
        const t = i.getAttribute('type');
        if (t === 'date' || t === 'time') return false;
        if (i.getAttribute('role') === 'combobox') return false;
        const r = i.getBoundingClientRect();
        return r.width > 4 && r.height > 4;
      });
      if (!vis) return null;
      const r = vis.getBoundingClientRect();
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) };
    }, field);
    if (!target) return { ok: false, reason: 'native-input-not-found' };

    await this.page.mouse.click(target.cx, target.cy);
    await this.page.waitForTimeout(400);
    this.device.shell('input keyevent KEYCODE_MOVE_END');
    this.device.shell(`input keyevent ${Array(32).fill(67).join(' ')}`);
    await this.page.waitForTimeout(150);
    if (!clearing) {
      const escaped = String(text).replace(/ /g, '%s'); // adb input text: %s = space
      this.device.shell(`input text ${escaped}`);
    }
    await this.page.waitForTimeout(300);
    this.device.shell('input keyevent 61'); // TAB to blur/commit
    await this.page.waitForTimeout(600);
    const inputMethod = this.device.shell('dumpsys input_method');
    if (/mInputShown=true|mIsInputViewShown=true/.test(inputMethod)) {
      this.device.shell('input keyevent KEYCODE_BACK');
      await this.page.waitForTimeout(500);
    }
    const model = await this.page.evaluate((f) => window.Xrm.Page.getAttribute(f)?.getValue(), field);
    return {
      ok: clearing ? model == null || model === '' : model != null && String(model) !== '',
      model,
      want: text,
    };
  }

  /** Cancel any open OS picker. Falls back to Android Back if no CANCEL button is visible. */
  async cancel() {
    if (!(await this.pickerOpen().catch(() => false))) return { ok: true, skipped: 'no-picker' };
    const tapped = await this._tapButton(/^(CANCEL|Cancel)$/i).catch(() => ({ ok: false }));
    if (tapped.ok) return tapped;
    this.device.shell('input keyevent KEYCODE_BACK');
    await this.page.waitForTimeout(500);
    return { ok: true, fallback: 'back' };
  }

  /** Find the first OS node matching a predicate over its attributes. */
  async _findNode(pred) {
    const nodes = await this._dumpNodes();
    return nodes.find(pred) || null;
  }

  /** Tap an OS node (by predicate) via adb input tap. Returns {ok}. */
  async _tapNode(pred, { settle = 400 } = {}) {
    const n = await this._findNode(pred);
    if (!n) return { ok: false, reason: 'node-not-found' };
    const b = parseBounds(n['@_bounds']);
    if (!b) return { ok: false, reason: 'no-bounds' };
    this.device.shell(`input tap ${b.cx} ${b.cy}`);
    await this.page.waitForTimeout(settle);
    return { ok: true, node: n['@_resource-id'] || n['@_text'] };
  }

  /**
   * Set a NATIVE time field via the Android TimePicker's TEXT-INPUT mode (far more
   * robust than the radial clock). Opens the picker, switches to keyboard entry,
   * sets hour + minute EditTexts via `adb input`, presses SET, verifies the model.
   *
   * @param {string} field
   * @param {number} hours24  0-23 (Android native time picker is 24-hour on this device)
   * @param {number} minutes  0-59
   */
  async setTime(field, hours24, minutes) {
    const opened = await this._openPicker(field, 'time');
    if (!opened.ok) return opened;

    // Switch to text-input mode if we're in clock mode (toggle_mode says "Switch
    // to text input mode..."). If already in text mode it says "Switch to clock".
    const toggle = await this._findNode((n) => (n['@_resource-id'] || '').endsWith('/toggle_mode'));
    if (toggle && /text input/i.test(toggle['@_content-desc'] || '')) {
      const b = parseBounds(toggle['@_bounds']);
      this.device.shell(`input tap ${b.cx} ${b.cy}`);
      await this.page.waitForTimeout(500);
    }

    // Set hour, then minute. Re-dump before each so coordinates are fresh.
    for (const [rid, value] of [['input_hour', hours24], ['input_minute', minutes]]) {
      const node = await this._findNode((n) => (n['@_resource-id'] || '').endsWith('/' + rid));
      if (!node) return { ok: false, reason: `${rid}-not-found` };
      const b = parseBounds(node['@_bounds']);
      this.device.shell(`input tap ${b.cx} ${b.cy}`);
      await this.page.waitForTimeout(250);
      // clear the field: go to end, delete a few chars
      this.device.shell('input keyevent KEYCODE_MOVE_END');
      this.device.shell('input keyevent 67 67 67'); // DEL x3
      await this.page.waitForTimeout(150);
      this.device.shell(`input text ${String(value).padStart(2, '0')}`);
      await this.page.waitForTimeout(250);
    }

    const set = await this._tapButton(/^(SET|OK|DONE)$/i);
    if (!set.ok) return { ok: false, reason: 'set-not-found' };
    await this.page.waitForTimeout(600);
    const model = await this.page.evaluate((f) => { const v = window.Xrm.Page.getAttribute(f)?.getValue(); return v ? new Date(v).toISOString() : null; }, field);
    // The mobile control stores the entered wall-clock value in the model's UTC
    // components even for UserLocal attributes; the rendered input uses the same components.
    const ok = nativeTimeModelMatches(model, hours24, minutes);
    return { ok: !!ok, model, wantHour: hours24, wantMinute: minutes };
  }

  /**
   * Detect whether a field uses NATIVE controls (real input[type=date|time] or a
   * native input) vs STANDARD D365 (combobox/flyout in the DOM). Lets a caller
   * auto-route to this driver vs FsmControls.
   * @param {string} field
   * @returns {Promise<{ native:boolean, hasDate:boolean, hasTime:boolean }>}
   */
  async detectMode(field) {
    return this.page.evaluate((f) => {
      const c = document.querySelector(`[data-id="${f}-FieldSectionItemContainer"]`);
      if (!c) return { native: false, present: false };
      const hasDate = !!c.querySelector('input[type="date"]');
      const hasTime = !!c.querySelector('input[type="time"],[aria-label^="Time of "]');
      const hasNumber = !!c.querySelector('input[type="number"]');
      // a plain text input that is NOT a combobox (e.g. floating-point-text-input)
      // indicates a native text/number field rather than a standard D365 combobox.
      const plainText = [...c.querySelectorAll('input[type="text"]')]
        .some((i) => i.getAttribute('role') !== 'combobox' && /text-input$/.test(i.getAttribute('data-id') || ''));
      const nativeText = hasNumber || plainText;
      return {
        present: true,
        native: hasDate || hasTime || nativeText,
        kind: (hasDate || hasTime) ? 'datetime' : nativeText ? 'text' : 'standard',
        hasDate, hasTime, hasNumber, nativeText,
      };
    }, field);
  }

}

export function nativeTimeModelMatches(model, hours24, minutes) {
  if (!model) return false;
  const date = new Date(model);
  return !Number.isNaN(date.getTime()) &&
    date.getUTCHours() === Number(hours24) &&
    date.getUTCMinutes() === Number(minutes);
}
