

export class FsmForm {
  /** @param {{ eval: (expr:string, timeoutMs?:number)=>Promise<any> }} channel */
  constructor(channel) {
    this.channel = channel;
  }

  /** Is a form (with an entity) currently loaded? Returns { ok, entity, id } | { ok:false }. */
  async context() {
    return this.channel.eval(`
      (() => {
        try {
          const P = window.Xrm && window.Xrm.Page;
          if (P && P.data && P.data.entity) {
            const currentForm = P.ui?.formSelector?.getCurrentItem?.();
            return { ok:true, entity:P.data.entity.getEntityName(),
                     id:(P.data.entity.getId()||'').replace(/[{}]/g,'').toLowerCase(),
                     formId:(currentForm?.getId?.()||'').replace(/[{}]/g,'').toLowerCase() || null,
                     formLabel:currentForm?.getLabel?.() || null,
                     dirty:P.data.entity.getIsDirty() };
          }
        } catch(e) {}
        return { ok:false };
      })()
    `);
  }

  /** Full structure snapshot: tabs (+sections) and attributes (+types/values). */
  async structure() {
    return this.channel.eval(`
      (() => {
        const P = window.Xrm && window.Xrm.Page;
        if (!P || !P.data || !P.data.entity) return { ok:false };
        const tabs = [];
        P.ui.tabs.forEach(t => {
          const sections = [];
          try { t.sections.forEach(s => sections.push(s.getName())); } catch(e){}
          tabs.push({ name:t.getName(), label:(t.getLabel&&t.getLabel())||null,
                      display:(t.getDisplayState&&t.getDisplayState())||null,
                      visible:(t.getVisible&&t.getVisible())||null, sections });
        });
        const attrs = [];
        P.data.entity.attributes.forEach(a => {
          const controlNames = [];
          try { a.controls.forEach(c => controlNames.push(c.getName && c.getName())); } catch(e) {}
          attrs.push({ name:a.getName(), type:a.getAttributeType(),
                       required:(a.getRequiredLevel&&a.getRequiredLevel())||null,
                       controlCount:(a.controls&&a.controls.getLength&&a.controls.getLength())||0,
                       controlNames: controlNames.filter(Boolean) });
        });
        const controls = [];
        try {
          P.ui.controls.forEach(c => {
            const name = c.getName && c.getName();
            let type = null, label = null;
            try { type = c.getControlType && c.getControlType(); } catch(e) {}
            try { label = c.getLabel && c.getLabel(); } catch(e) {}
            controls.push({ name, type, label });
          });
        } catch(e) {}
        return { ok:true, entity:P.data.entity.getEntityName(), tabs, attrs, controls };
      })()
    `);
  }

  /**
   * Detect the Field Service Mobile / UCI "Record is unavailable" state.
   *
   * This can be an expected negative scenario (record not in offline profile,
   * deleted/stale reference, unavailable related record) or an unexpected
   * navigation failure. Tests should call this after record navigation and fail
   * fast unless they are explicitly validating the unavailable-record case.
   *
   * @returns {Promise<{present:boolean, message?:string, title?:string, dataIds?:string[]}>}
   */
  async unavailableRecord() {
    return this.channel.eval(`
      (() => {
        const norm = s => (s||'').replace(/\\s+/g,' ').trim();
        const body = norm(document.body && document.body.textContent).slice(0, 4000);
        const title = document.title || '';
        const dataIds = [...document.querySelectorAll('[data-id]')]
          .map(e => e.getAttribute('data-id'))
          .filter(Boolean)
          .slice(0, 200);
        const unavailable = /record is unavailable|record unavailable|this record.*unavailable|record could not be found|does not exist|no longer exists/i;
        const hit = unavailable.test(body) || unavailable.test(title) || dataIds.some(id => unavailable.test(id));
        if (!hit) return { present:false, title, dataIds };
        const sentence = body.match(/[^.\\n]*(record is unavailable|record unavailable|record could not be found|does not exist|no longer exists)[^.\\n]*/i);
        return { present:true, title, message: sentence ? norm(sentence[0]) : body.slice(0, 500), dataIds };
      })()
    `);
  }

  /** Throw when the current page is the unavailable-record state. */
  async assertRecordAvailable() {
    const unavailable = await this.unavailableRecord();
    if (unavailable.present) {
      throw new Error(`Record is unavailable: ${unavailable.message || unavailable.title || 'unavailable record screen detected'}`);
    }
    return { ok: true };
  }

  /** Read one attribute: { ok, type, value, formatted } | { ok:false, reason }. */
  async getAttribute(name) {
    return this.channel.eval(`
      (() => {
        const a = window.Xrm && window.Xrm.Page && window.Xrm.Page.getAttribute(${JSON.stringify(name)});
        if (!a) return { ok:false, reason:'no-attribute' };
        let value = null, formatted = null;
        try {
          value = a.getValue();
          const c = a.controls && a.controls.get && a.controls.get(0);
          // Optionset text if available
          if (a.getAttributeType() === 'optionset' && value != null && a.getText) formatted = a.getText();
        } catch(e) {}
        return { ok:true, name:${JSON.stringify(name)}, type:a.getAttributeType(),
                 required:(a.getRequiredLevel&&a.getRequiredLevel())||null,
                 value, formatted };
      })()
    `);
  }

  /**
   * Set one attribute, type-aware. Fires onchange so dependent logic runs.
   * @param {string} name
   * @param {*} value  see the value contract in the file header
   * @returns {Promise<{ok:boolean, type?:string, dirty?:boolean, value?:*, reason?:string}>}
   */
  async setAttribute(name, value) {
    return this.channel.eval(`
      (() => {
        const P = window.Xrm && window.Xrm.Page;
        const a = P && P.getAttribute(${JSON.stringify(name)});
        if (!a) return { ok:false, reason:'no-attribute', name:${JSON.stringify(name)} };
        const type = a.getAttributeType();
        const raw = ${JSON.stringify(value)};
        try {
          let coerced = raw;
          if (type === 'datetime') {
            coerced = (raw === null) ? null : new Date(raw);
            if (coerced !== null && isNaN(coerced.getTime())) return { ok:false, reason:'bad-date', name:${JSON.stringify(name)} };
          } else if (type === 'optionset' || type === 'integer') {
            coerced = (raw === null) ? null : Number(raw);
          } else if (type === 'double' || type === 'decimal' || type === 'money') {
            coerced = (raw === null) ? null : Number(raw);
          } else if (type === 'boolean') {
            coerced = (raw === null) ? null : Boolean(raw);
          } else if (type === 'lookup') {
            const norm = (o) => ({ entityType:o.entityType||o.entitytype, id:('{'+String(o.id).replace(/[{}]/g,'').toUpperCase()+'}'), name:o.name });
            coerced = (raw === null) ? null : (Array.isArray(raw) ? raw.map(norm) : [norm(raw)]);
          } // string/memo pass through
          a.setValue(coerced);
          if (a.fireOnChange) a.fireOnChange();
          return { ok:true, name:${JSON.stringify(name)}, type, dirty:P.data.entity.getIsDirty(), value:a.getValue() };
        } catch(e) {
          return { ok:false, reason:String(e && e.message || e), name:${JSON.stringify(name)}, type };
        }
      })()
    `);
  }

  /** Set several attributes in order. Returns per-attribute results. */
  async setAttributes(map) {
    const results = {};
    for (const [name, value] of Object.entries(map)) {
      results[name] = await this.setAttribute(name, value);
    }
    return results;
  }

  /** Open (focus + expand) a tab by name or label. Returns { ok, name } | { ok:false }. */
  async openTab(nameOrLabel) {
    return this.channel.eval(`
      (async () => {
        const key = ${JSON.stringify(String(nameOrLabel).toLowerCase())};
        const deadline = Date.now() + 10000;
        let foundName = null;
        while (Date.now() < deadline) {
          const P = window.Xrm && window.Xrm.Page;
          const tabs = P?.ui?.tabs;
          let hit = null;
          if (tabs) {
            const eachTab = (cb) => {
              if (typeof tabs.forEach === 'function') return tabs.forEach(cb);
              if (typeof tabs.getLength === 'function' && typeof tabs.get === 'function') {
                for (let i = 0; i < tabs.getLength(); i++) cb(tabs.get(i), i);
              }
            };
            eachTab(t => {
              if (hit) return;
              const n = (t.getName()||'').toLowerCase();
              const l = ((t.getLabel&&t.getLabel())||'').toLowerCase();
              if (n === key || l === key) hit = t;
            });
          }
          if (hit) {
            try { hit.setDisplayState && hit.setDisplayState('expanded'); } catch(e){}
            const name = hit.getName();
            foundName = name;
            const header = document.querySelector('[data-id="tablist-' + CSS.escape(name) + '"]');
            if (header) {
              if (header.getAttribute('aria-selected') !== 'true') header.click();
              if (header.getAttribute('aria-selected') === 'true') {
                return { ok:true, name, label:(hit.getLabel&&hit.getLabel())||null,
                         display:(hit.getDisplayState&&hit.getDisplayState())||null };
              }
            }
          }
          const domTab = [...document.querySelectorAll('[role="tab"],[data-id^="tablist-"]')]
            .find((element) => {
              const dataId = (element.getAttribute('data-id') || '').toLowerCase();
              const label = (element.getAttribute('aria-label') || element.textContent || '').trim().toLowerCase();
              return dataId === 'tablist-' + key || label === key;
            });
          if (domTab) {
            foundName = (domTab.getAttribute('data-id') || '').replace(/^tablist-/i, '') || key;
            domTab.scrollIntoView({ block:'nearest', inline:'center' });
            if (domTab.getAttribute('aria-selected') !== 'true') domTab.click();
            await new Promise(resolve => setTimeout(resolve, 200));
            if (domTab.getAttribute('aria-selected') === 'true') {
              return { ok:true, name:foundName, label:(domTab.getAttribute('aria-label') || domTab.textContent || '').trim() || null,
                       display:'expanded', route:'dom-tab-fallback' };
            }
          }
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        return {
          ok:false,
          reason:foundName ? 'tab-selection-timeout' : 'tab-not-found',
          asked:${JSON.stringify(nameOrLabel)},
          name:foundName
        };
      })()
    `);
  }

  /** Save the form. Returns { ok, ms, error? } (ms measured in-page). */
  async save(timeoutMs = 60000) {
    return this.channel.eval(`
      (async () => {
        const t0 = performance.now();
        try {
          await window.Xrm.Page.data.save();
          return { ok:true, ms: Math.round(performance.now() - t0) };
        } catch(e) {
          return { ok:false, ms: Math.round(performance.now() - t0), error:String(e && e.message || e) };
        }
      })()
    `, timeoutMs);
  }

  /**
   * Read Dynamics 365 form notifications straight from the DOM — the UI-first
   * oracle for business-rule / validation failures (what the engineer actually
   * sees). `Xrm.ui.getFormNotifications` is NOT available in the FSM WebView, so
   * the DOM is the canonical source, not a fallback.
   *
   * Returns:
   *   {
   *     form:   [{ level:'error'|'warning'|'info'|'success', message }],
   *     fields: { <attributeName>: [message, ...] }
   *   }
   *
   * Severity comes from the notification element's data-id suffix
   * (`warningNotification` / `errorNotification` / …). Field attribution comes
   * from the per-field `<field>-notificationAlertContainer` data-id.
   */
  async notifications() {
    return this.channel.eval(`
      (async () => {
        const norm = s => (s||'').replace(/\\s+/g,' ').trim();
        const wait = ms => new Promise(r => setTimeout(r, ms));

        // When there are 2+ form notifications, D365 COLLAPSES them behind a
        // wrapper ("You have N notifications. Select to view.", aria-expanded=false)
        // and hides the individual messages until expanded. Expand it first.
        const wrap = document.querySelector('[data-id="notificationWrapper"]');
        if (wrap && wrap.getAttribute('aria-expanded') === 'false') {
          try { wrap.click(); } catch (e) {}
          await wait(450);
        }

        const norml = s => (s||'').replace(/\\s+/g,' ').trim();
        // FORM-LEVEL notifications (single inline, or the expanded list items).
        const form = [];
        const seen = new Set();
        document.querySelectorAll('[data-id$="Notification"]').forEach(el => {
          const id = el.getAttribute('data-id') || '';
          const m = id.match(/(error|warning|info|success)Notification$/i);
          if (!m) return;
          const message = norm(el.textContent);
          if (!message) return;
          const level = m[1].toLowerCase();
          const key = level + '|' + message;
          if (seen.has(key)) return;
          seen.add(key);
          form.push({ level, message });
        });

        // Count reported by the collapsed wrapper's aria-label (sanity check).
        let reportedCount = form.length;
        const wl = wrap && (wrap.getAttribute('aria-label') || '');
        const cm = wl && wl.match(/have (\\d+) notification/i);
        if (cm) reportedCount = parseInt(cm[1], 10);

        // FIELD-LEVEL notifications.
        const fields = {};
        document.querySelectorAll('[data-id*="-notificationAlertContainer"]').forEach(el => {
          const message = norm(el.textContent);
          if (!message) return;
          const field = (el.getAttribute('data-id') || '').split('-notificationAlertContainer')[0];
          if (!field) return;
          (fields[field] = fields[field] || []).push(message);
        });
        return { form, fields, reportedCount };
      })()
    `);
  }

  /** Convenience: true if any form/field notification of the given level is present. */
  async hasNotification({ level = null, messageMatch = null } = {}) {
    const n = await this.notifications();
    const all = [
      ...n.form,
      ...Object.entries(n.fields).flatMap(([field, msgs]) => msgs.map(message => ({ level: 'field', field, message }))),
    ];
    return all.some((x) =>
      (level == null || x.level === level) &&
      (messageMatch == null || new RegExp(messageMatch, 'i').test(x.message))
    );
  }
}
