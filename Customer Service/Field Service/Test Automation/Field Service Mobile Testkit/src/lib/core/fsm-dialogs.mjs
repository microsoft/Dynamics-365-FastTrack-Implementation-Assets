

const READ_EXPR = `
  (() => {
    const norm = s => (s||'').replace(/\\s+/g,' ').trim();
    // Match any modal container: role=dialog/alertdialog, or a UCI *dialog data-id,
    // or the progress/status overlay.
    const dl =
      document.querySelector('[role="dialog"],[role="alertdialog"]') ||
      document.querySelector('[data-id$="dialog"],[data-id*="Dialog"]') ||
      document.querySelector('[role="status"][data-id*="progress"],[data-id*="progressIndicator"]');
    if (!dl) return { present:false };

    const id = (dl.getAttribute('data-id') || '');
    const titleEl = dl.querySelector('[data-id*="TitleText"],[data-id*="title"],[role="heading"]');
    const sub = dl.querySelector('[data-id$="_subtitle"],[data-id*="subtitle"],[data-id*="Message"],[data-id*="message"]');
    const title = titleEl ? norm(titleEl.textContent).slice(0,120) : null;
    const message = sub ? norm(sub.textContent).slice(0,400) : norm(dl.textContent).slice(0,400);
    const buttons = [...dl.querySelectorAll('button,[role="button"]')].map(b => ({
      text: norm(b.textContent).slice(0,40),
      dataId: b.getAttribute('data-id'),
      aria: norm(b.getAttribute('aria-label')).slice(0,40),
    })).filter(b => b.text || b.aria || b.dataId);

    // Best-effort classification.
    const hay = (id + ' ' + (title||'') + ' ' + (message||'') + ' ' + buttons.map(b=>b.text+' '+b.dataId).join(' ')).toLowerCase();
    const btnTxt = buttons.map(b => (b.text||b.aria||'').toLowerCase());
    const has = (re) => btnTxt.some(t => re.test(t));
    let kind = 'dialog';
    if (/errordialog|error code|errorokbutton/.test(hay)) kind = 'error';
    else if (/unsaved|discard.*changes|save.*changes/.test(hay) || (has(/^save$/) && has(/discard/))) kind = 'unsaved-changes';
    else if (/duplicate/.test(hay)) kind = 'duplicate-detection';
    else if (/\\bdelete\\b/.test(hay) && has(/delete/)) kind = 'delete-confirm';
    else if (/confirmdialog|confirmbutton/.test(hay) || (has(/^ok$|^yes$/) && has(/^cancel$|^no$/))) kind = 'confirm';
    else if (/alertdialog|okbutton/.test(hay) || (buttons.length === 1 && has(/^ok$/))) kind = 'alert';
    else if (/progress|please wait|loading/.test(hay) || buttons.length === 0) kind = 'progress';
    else if (/lookup|select records|record picker/.test(hay)) kind = 'lookup';
    else if (/custcompage|webresource|custom/.test(hay)) kind = 'custom';

    return { present:true, kind, blocking: kind !== 'progress',
             dataId:id, title, message, buttons };
  })()
`;

export class FsmDialog {
  /**
   * @param {import('playwright').Page} page  for tapping buttons
   * @param {{ eval:(e:string,t?:number)=>Promise<any> }} channel  for reading
   */
  constructor(page, channel) {
    this.page = page;
    this.channel = channel;
  }

  /** Read the current modal dialog (if any). @returns {Promise<DialogInfo>} */
  read() {
    return this.channel.eval(READ_EXPR);
  }

  /** True if a modal dialog is present (optionally matching kind / message). */
  async isOpen({ kind = null, messageMatch = null } = {}) {
    const d = await this.read();
    if (!d.present) return false;
    if (kind && d.kind !== kind) return false;
    if (messageMatch && !new RegExp(messageMatch, 'i').test(d.message || '')) return false;
    return true;
  }

  /** Wait until a modal dialog appears. Returns the DialogInfo (or {present:false} on timeout). */
  async waitForOpen({ timeoutMs = 15000, intervalMs = 400, kind = null } = {}) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const d = await this.read();
      if (d.present && (kind == null || d.kind === kind)) return d;
      await this.page.waitForTimeout(intervalMs);
    }
    return { present: false };
  }

  /** Wait until no modal dialog is present (e.g. after a progress dialog clears). */
  async waitForClose({ timeoutMs = 30000, intervalMs = 400 } = {}) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (!(await this.read()).present) return true;
      await this.page.waitForTimeout(intervalMs);
    }
    return false;
  }

  /**
   * Press a button by matching its text / aria / data-id (coordinate tap — dialog
   * buttons are real, visible boxes). Returns { ok, pressed, stillOpen }.
   */
  async press(match) {
    const btn = await this.page.evaluate((m) => {
      const dl = document.querySelector('[role="dialog"],[role="alertdialog"],[data-id$="dialog"],[data-id*="Dialog"]');
      if (!dl) return null;
      const re = new RegExp(m, 'i');
      const b = [...dl.querySelectorAll('button,[role="button"]')].find((x) =>
        re.test(x.textContent || '') || re.test(x.getAttribute('aria-label') || '') || re.test(x.getAttribute('data-id') || ''));
      if (!b) return null;
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2),
               label: (b.textContent || b.getAttribute('aria-label') || b.getAttribute('data-id') || '').trim().slice(0, 40) };
    }, match instanceof RegExp ? match.source : String(match));
    if (!btn) return { ok: false, reason: 'button-not-found', match: String(match) };
    await this.page.mouse.click(btn.cx, btn.cy);
    await this.page.waitForTimeout(700);
    const still = await this.read();
    return { ok: !still.present, pressed: btn.label, stillOpen: still.present };
  }

  // --- Family helpers (press the conventional button) ----------------------
  /** OK / Yes / Close — the affirmative dismiss. */
  dismiss(match = 'OK') { return this.press(match); }
  /** Confirm dialog affirmative. */
  confirm() { return this.press(/^(ok|yes|confirm)$/); }
  /** Confirm/alert dialog negative. */
  cancel() { return this.press(/^(cancel|no)$/); }
  /** Unsaved-changes: keep edits. */
  save() { return this.press(/^save$/); }
  /** Unsaved-changes: throw away edits. */
  discard() { return this.press(/^discard$/); }
  /** Delete-confirm: confirm deletion. */
  delete() { return this.press(/^delete$/); }

  /**
   * Assert a dialog of the expected kind/message is present, then dismiss it with
   * the given button. Returns { matched, info, dismissed } — `info` is the full
   * captured dialog (attach it to the report as evidence).
   */
  async captureAndDismiss({ kind = null, messageMatch = null, press = 'OK' } = {}) {
    const info = await this.read();
    const matched = info.present
      && (kind == null || info.kind === kind)
      && (messageMatch == null || new RegExp(messageMatch, 'i').test(info.message || ''));
    const dismissed = info.present ? await this.press(press) : { ok: false, reason: 'no-dialog' };
    return { matched, info, dismissed };
  }
}
