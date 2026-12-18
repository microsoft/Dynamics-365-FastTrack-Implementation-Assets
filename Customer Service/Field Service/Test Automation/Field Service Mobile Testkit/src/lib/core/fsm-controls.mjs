

import { humanThinkMs, waitForHumanThinkTime } from './human-interaction.mjs';

const CONTAINER = (field) => `[data-id="${field}-FieldSectionItemContainer"]`;
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const createNewRecordRegex = (entityLabel) => entityLabel
  ? new RegExp(`^create new ${escapeRegex(entityLabel)}$`, 'i')
  : /^create new (?!record$).+/i;

export class FsmControls {
  /**
   * @param {import('playwright').Page} page  the CDP-connected FSM page
   * @param {{ eval:(e:string,t?:number)=>Promise<any> }} channel  oracle reads (PlaywrightEvalChannel)
   */
  constructor(page, channel, { thinkMs = humanThinkMs() } = {}) {
    this.page = page;
    this.channel = channel;
    this.thinkMs = thinkMs;
    this._cdp = null;
  }

  /** Lazily create a CDP session for real touch dispatch. */
  async _ensureCdp() {
    if (!this._cdp) this._cdp = await this.page.context().newCDPSession(this.page);
    return this._cdp;
  }

  
  async _touch(x, y) {
    await waitForHumanThinkTime(this.page, this.thinkMs);
    const cdp = await this._ensureCdp();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async tapCoordinates(x, y) {
    return this._touch(x, y);
  }

  async _longTouch(x, y, durationMs = 900) {
    await waitForHumanThinkTime(this.page, this.thinkMs);
    const cdp = await this._ensureCdp();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await this.page.waitForTimeout(durationMs);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async _buttonCentre(selector) {
    return this.page.evaluate((sel) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        return r.width > 2 && r.height > 2 && cx >= 0 && cy >= 0 && cx < window.innerWidth && cy < window.innerHeight;
      };
      const el = [...document.querySelectorAll(sel)].find(visible);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        ok: true,
        selector: sel,
        x: Math.round(r.x + r.width / 2),
        y: Math.round(r.y + r.height / 2),
        label: el.getAttribute('aria-label') || el.getAttribute('data-id') || el.textContent || '',
      };
    }, selector);
  }

  /** Tap the top-left mobile Back button. */
  async tapBackButton() {
    const target = await this._buttonCentre('[aria-label="Back"]');
    if (!target) return { ok: false, reason: 'back-button-not-visible' };
    await this._touch(target.x, target.y);
    await this.page.waitForTimeout(900);
    return { ok: true, target };
  }

  /** Tap a visible in-viewport command by selector, avoiding stale duplicate top bars. */
  async tapVisibleButton(selector) {
    const target = await this._buttonCentre(selector);
    if (!target) return { ok: false, reason: 'button-not-visible', selector };
    await this._touch(target.x, target.y);
    await this.page.waitForTimeout(900);
    return { ok: true, target };
  }

  /** Long-press the top-left mobile Back button, used by FSM to jump back toward home. */
  async longPressBackButton(durationMs = 1000) {
    const target = await this._buttonCentre('[aria-label="Back"]');
    if (!target) return { ok: false, reason: 'back-button-not-visible' };
    await this._longTouch(target.x, target.y, durationMs);
    await this.page.waitForTimeout(1200);
    return { ok: true, target, durationMs };
  }

  /**
   * Scroll a field's container into view and return its centre coordinates,
   * or null if the field isn't rendered (wrong tab, or virtualized off-screen
   * with no box yet). Callers should tab-nav / scroll first for those.
   * @param {string} field attribute logical name
   */
  async _containerCentre(field) {
    return this.page.evaluate((sel) => {
      const c = document.querySelector(sel);
      if (!c) return null;
      c.scrollIntoView({ block: 'center', behavior: 'instant' });
      // Prefer the VISIBLE editable input's centre (combobox or native text/number
      // display) — touching the container centre can land on the label. Fall back
      // to the container centre when no visible input is present.
      const vis = [...c.querySelectorAll('input,textarea')].find((i) => {
        const t = i.getAttribute('type');
        if (t === 'date' || t === 'time') return false; // those are native pickers
        const r = i.getBoundingClientRect();
        return r.width > 4 && r.height > 4;
      });
      const box = (vis || c).getBoundingClientRect();
      if (box.width < 4 || box.height < 4) return null;
      return { cx: Math.round(box.x + box.width / 2), cy: Math.round(box.y + box.height / 2), w: Math.round(box.width), h: Math.round(box.height) };
    }, CONTAINER(field));
  }

  async hydrateField(field, { timeoutMs = 10_000 } = {}) {
    const started = Date.now();
    const ratios = [0, 0.15, 0.3, 0.5, 0.7, 0.9, 1];
    let last = null;
    while (Date.now() - started < timeoutMs) {
      for (const ratio of ratios) {
        last = await this.page.evaluate(({ fieldName, scrollRatio }) => {
          const target = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) ||
            document.querySelector(`[data-id="${fieldName}"]`);
          if (target) {
            target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            const rect = target.getBoundingClientRect();
            return {
              ok: true,
              field: fieldName,
              ratio: scrollRatio,
              rect: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                w: Math.round(rect.width),
                h: Math.round(rect.height),
              },
            };
          }

          const scrollers = [
            document.querySelector('[data-id="editFormRoot"]'),
            document.querySelector('[data-id^="tablist-"]')?.parentElement,
            document.scrollingElement,
            document.body,
          ].filter(Boolean);
          const moved = scrollers.map((element) => {
            const max = Math.max(
              0,
              (element.scrollHeight || 0) - (element.clientHeight || window.innerHeight)
            );
            const before = element.scrollTop || 0;
            if (max > 0) element.scrollTop = Math.round(max * scrollRatio);
            return {
              dataId: element.getAttribute?.('data-id') || element.tagName,
              before,
              after: element.scrollTop || 0,
              max,
            };
          });
          window.scrollTo?.(0, Math.round((document.body.scrollHeight || 0) * scrollRatio));
          return { ok: false, field: fieldName, ratio: scrollRatio, moved };
        }, { fieldName: field, scrollRatio: ratio });
        if (last.ok) return { ...last, elapsedMs: Date.now() - started };
        await this.page.waitForTimeout(300);
      }
    }
    return {
      ok: false,
      reason: 'field-not-rendered-after-scroll',
      field,
      last,
      elapsedMs: Date.now() - started,
    };
  }

  /**
   * Tap a field's container to focus it. Returns { ok, focusedDataId } — the
   * data-id of the element that received focus (lets callers confirm the right
   * control focused).
   * @param {string} field
   */
  async focusField(field) {
    const blurredPrevious = await this.page.evaluate((fieldName) => {
      const active = document.activeElement;
      if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return false;
      if (String(active.getAttribute('data-id') || '').includes(fieldName)) return false;
      active.blur();
      return true;
    }, field);
    if (blurredPrevious) await this.page.waitForTimeout(500);

    let box = await this._containerCentre(field);
    if (!box) return { ok: false, reason: 'not-rendered', field };
    await this.page.waitForTimeout(300);
    box = await this._containerCentre(field);
    if (!box) return { ok: false, reason: 'not-rendered-after-scroll', field };
    await this._touch(box.cx, box.cy); // real touch focuses the input (not a wrapper DIV)
    await this.page.waitForTimeout(500);
    const focusedDataId = await this.page.evaluate(() => document.activeElement?.getAttribute?.('data-id') ?? null);
    return { ok: true, field, focusedDataId, box };
  }

  /**
   * ✅ TEXT / NUMERIC / DURATION driver — focus the field, clear, type, commit.
   * The value must be in the control's on-screen format (e.g. duration: "3 hours",
   * money: "1234.50", plain text: the string). Verify with an oracle afterwards.
   * @param {string} field
   * @param {string} text the value AS TYPED in the UI
   * @param {{ commit?: 'enter'|'tab'|'none' }} [opts]
   * @returns {Promise<{ok:boolean, focusedDataId?:string, reason?:string}>}
   */
  async typeText(field, text, opts = {}) {
    const commit = opts.commit ?? 'enter';
    const f = await this.focusField(field);
    if (!f.ok) return f;
    if (!String(f.focusedDataId || '').includes(field)) {
      return {
        ok: false,
        reason: 'focus-mismatch',
        field,
        focusedDataId: f.focusedDataId,
      };
    }
    await this._clearFocusedEditable();
    await this.page.keyboard.type(String(text), { delay: 60 });
    if (commit === 'enter') await this.page.keyboard.press('Enter');
    else if (commit === 'tab') await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(700);
    return { ok: true, field, focusedDataId: f.focusedDataId };
  }

  /**
   * ✅ OPTIONSET / lookup / duration-picker driver — open the control's flyout and
   * tap a visible [role="option"] whose label matches. Works for controls that
   * render a dropdown on focus/tap.
   * @param {string} field
   * @param {string|RegExp} optionMatch text to match against option labels
   */
  async pickOption(field, optionMatch) {
    const f = await this.focusField(field);
    if (!f.ok) return f;
    const matchSource = optionMatch instanceof RegExp ? optionMatch.source : String(optionMatch);
    let opt = null;
    for (const key of [null, 'Alt+ArrowDown', 'Enter', 'Space']) {
      if (key) await this.page.keyboard.press(key).catch(() => {});
      await this.page.waitForTimeout(500);
      opt = await this.page.evaluate(({ match, fieldName }) => {
        const re = new RegExp(match, 'i');
        const visible = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 2 && rect.height > 2 &&
            rect.right > 0 && rect.bottom > 0 &&
            rect.left < window.innerWidth && rect.top < window.innerHeight;
        };
        const options = [...document.querySelectorAll(
          '[role="option"],[role="menuitem"],[role="menuitemradio"],[role="radio"],button'
        )].filter(visible).filter((element) => {
          if (element.getAttribute('role')) return true;
          const dataId = element.getAttribute('data-id') || '';
          return /option|dropdown|flyout/i.test(dataId) ||
            Boolean(element.closest('[role="listbox"],[role="menu"],[role="dialog"],[data-id*="dropdown" i],[data-id*="flyout" i]'));
        });
        const o = options.find((x) => re.test((x.getAttribute('aria-label') || x.textContent || '').trim()));
        if (!o) return null;
        o.scrollIntoView({ block: 'center' });
        const r = o.getBoundingClientRect();
        return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), label: (o.getAttribute('aria-label') || o.textContent || '').trim().slice(0, 40) };
      }, { match: matchSource, fieldName: field });
      if (opt) break;
    }
    if (!opt) return { ok: false, reason: 'option-not-found', field, optionMatch: String(optionMatch) };
    await this._touch(opt.cx, opt.cy);
    await this.page.waitForTimeout(600);
    return { ok: true, field, picked: opt.label };
  }

  /**
   * Read the currently rendered lookup surface without mutating the value.
   * This distinguishes the mobile variants we need to route:
   * - standard popup/search icon
   * - inline/docked LookupResultsDropdown surface
   * - value tap that does or does not click through to the referenced record
   * @param {string} field
   */
  async inspectLookup(field) {
    return this.page.evaluate((fieldName) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
      root?.scrollIntoView({ block: 'center', inline: 'nearest' });
      const scoped = root ? [root, ...root.querySelectorAll('*')] : [];
      const all = [...document.querySelectorAll(`[data-id*="LookupResultsDropdown_${fieldName}"],[data-id*="LookupResultsPopup_${fieldName}"],[aria-label*="Search records for" i]`)];
      const elements = [...new Set([...scoped, ...all])].filter(visible);
      const ids = elements.map((e) => e.getAttribute('data-id') || '').filter(Boolean);
      const searchTargets = elements.filter((e) =>
        (e.getAttribute('data-id') || '').includes(`LookupResultsDropdown_${fieldName}_search`) ||
        /search records for/i.test(e.getAttribute('aria-label') || ''));
      const dropdownTargets = elements.filter((e) => (e.getAttribute('data-id') || '').includes(`LookupResultsDropdown_${fieldName}`));
      const popupTargets = elements.filter((e) => (e.getAttribute('data-id') || '').includes(`LookupResultsPopup_${fieldName}`));
      const valueTargets = elements.filter((e) =>
        !/search records for/i.test(e.getAttribute('aria-label') || '') &&
        !/(LookupResultsDropdown|LookupResultsPopup).*(search|button|cancel|save)/i.test(e.getAttribute('data-id') || '') &&
        /(selected|tag|lookup|fieldControl|input|combobox|textbox)/i.test(`${e.getAttribute('data-id') || ''} ${e.getAttribute('role') || ''}`) &&
        norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`).length > 0);
      const firstValue = valueTargets[0] || null;
      const valueRect = firstValue?.getBoundingClientRect?.();
      return {
        ok: !!root,
        field: fieldName,
        rootDataId: root?.getAttribute('data-id') || null,
        hasSearchIcon: searchTargets.length > 0,
        hasDockedDropdown: dropdownTargets.length > 0,
        hasPopupMounted: popupTargets.length > 0,
        visibleDataIds: ids.slice(0, 40),
        valueText: firstValue ? norm(firstValue.getAttribute('aria-label') || firstValue.textContent).slice(0, 160) : null,
        valueRole: firstValue?.getAttribute?.('role') || null,
        valueDataId: firstValue?.getAttribute?.('data-id') || null,
        valueTapPoint: valueRect ? { x: Math.round(valueRect.x + valueRect.width / 2), y: Math.round(valueRect.y + valueRect.height / 2) } : null,
      };
    }, field);
  }

  /**
   * Detect the configured lookup control implementation before choosing a
   * specialized driver. Client API reports all lookup field controls as
   * getControlType() === "lookup"; the maker-selected mobile implementation is
   * stored in systemform.formxml controlDescriptions.
   * @param {string} field
   */
  async detectLookupControlType(field) {
    return this.channel.eval(`
      (async () => {
        const P = window.Xrm?.Page;
        if (!P?.data?.entity) return { ok:false, reason:'no-form', field:${JSON.stringify(field)} };
        const attr = P.getAttribute?.(${JSON.stringify(field)});
        if (!attr) return { ok:false, reason:'no-attribute', field:${JSON.stringify(field)} };
        const value = attr.getValue?.();
        const clientControls = [];
        try {
          attr.controls?.forEach?.(c => clientControls.push({
            name: c.getName?.() || null,
            type: c.getControlType?.() || null,
            label: c.getLabel?.() || null,
          }));
        } catch(e) {}

        const formId = P.ui?.formSelector?.getCurrentItem?.()?.getId?.()?.replace(/[{}]/g, '').toLowerCase();
        if (!formId) {
          return { ok:true, field:${JSON.stringify(field)}, entity:P.data.entity.getEntityName?.(), formId:null, clientControls, value, configured:null, family:'client-api-lookup' };
        }

        let form = null;
        try {
          form = await window.Xrm.WebApi.retrieveRecord('systemform', formId, '?$select=formxml,name,objecttypecode');
        } catch(e) {
          return { ok:false, reason:'systemform-read-failed', field:${JSON.stringify(field)}, formId, clientControls, error:String(e?.message || e) };
        }

        const xml = new DOMParser().parseFromString(form.formxml || '', 'text/xml');
        const controls = [...xml.querySelectorAll('control')];
        const baseControl = controls.find(c => c.getAttribute('datafieldname') === ${JSON.stringify(field)} || c.getAttribute('id') === ${JSON.stringify(field)});
        const base = baseControl ? attrs(baseControl) : null;
        const controlKeys = [base?.uniqueid, base?.id].filter(Boolean).map(k => k.replace(/[{}]/g, '').toLowerCase());
        const descriptions = [...xml.querySelectorAll('controlDescription')].filter(d => {
          const key = (d.getAttribute('forControl') || '').replace(/[{}]/g, '').toLowerCase();
          return controlKeys.includes(key);
        });
        const customControls = descriptions.flatMap(d => [...d.querySelectorAll('customControl')].map(cc => {
          const parameters = {};
          cc.querySelectorAll(':scope > parameters > *').forEach(p => {
            parameters[p.tagName] = {
              text: (p.textContent || '').trim(),
              type: p.getAttribute('type') || null,
              static: p.getAttribute('static') || null,
            };
          });
          return {
            name: cc.getAttribute('name') || null,
            id: cc.getAttribute('id') || null,
            formFactor: cc.getAttribute('formFactor') || null,
            parameters,
          };
        }));
        const phone = customControls.find(c => c.formFactor === '0') || customControls[0] || null;
        const implementationName = phone?.name || phone?.id || base?.classid || null;
        const family = classify(implementationName, base, phone);
        const configured = {
          formName: form.name || null,
          objecttypecode: form.objecttypecode || null,
          base,
          customControls,
          selectedCustomControl: phone,
          implementationName,
          family,
          disableLookupClickthrough: parseBoolEnum(phone?.parameters?.disableLookupClickthrough?.text),
        };
        return {
          ok:true,
          field:${JSON.stringify(field)},
          entity:P.data.entity.getEntityName?.(),
          formId,
          clientControls,
          value,
          configured,
          family,
        };

        function attrs(el) {
          const out = {};
          for (const a of el.getAttributeNames()) out[a] = el.getAttribute(a);
          return out;
        }
        function parseBoolEnum(text) {
          if (text == null || text === '') return null;
          if (/^(true|yes)$/i.test(text)) return true;
          if (/^(false|no)$/i.test(text)) return false;
          if (/^1$/.test(text)) return true;
          if (/^0$/.test(text)) return false;
          return text;
        }
        function classify(name, baseControlAttrs, selected) {
          const text = String(name || '');
          if (/DrawerLookupControl/i.test(text)) return 'DrawerLookupControl';
          if (/SimpleLookupControl|LookupControl/i.test(text)) return 'LookupControl';
          if ((baseControlAttrs?.classid || '').toLowerCase() === '{270bd3db-d9af-4782-9025-509e298dec0a}'.toLowerCase()) return 'OobLookupControl';
          if (clientControls.some(c => c.type === 'lookup')) return 'client-api-lookup';
          return 'unknown';
        }
      })()
    `, 30_000);
  }

  /**
   * Detect a lookup control configured inside a model form component on the
   * current form. This preserves the routing rule for nested controls: detect
   * the active form-component quick form first, then classify the nested field's
   * maker-selected control implementation from that quick form's form XML.
   * @param {{ formComponentName?: string, field: string, quickFormNameMatch?: string, sourceLookupField?: string }} opts
   */
  async detectFormComponentLookupControlType(opts) {
    const {
      formComponentName = null,
      field,
      quickFormNameMatch = null,
      sourceLookupField = null,
    } = opts || {};
    return this.channel.eval(`
      (async () => {
        const P = window.Xrm?.Page;
        const fieldName = ${JSON.stringify(field)};
        const componentName = ${JSON.stringify(formComponentName)};
        const quickFormNameSource = ${JSON.stringify(quickFormNameMatch)};
        const sourceLookup = ${JSON.stringify(sourceLookupField)};
        if (!P?.data?.entity) return { ok:false, reason:'no-form', field:fieldName, formComponentName:componentName };

        const formId = P.ui?.formSelector?.getCurrentItem?.()?.getId?.()?.replace(/[{}]/g, '').toLowerCase();
        if (!formId) return { ok:false, reason:'no-parent-form-id', field:fieldName, formComponentName:componentName };

        let parentForm = null;
        try {
          parentForm = await window.Xrm.WebApi.retrieveRecord('systemform', formId, '?$select=formxml,name,objecttypecode');
        } catch(e) {
          return { ok:false, reason:'parent-systemform-read-failed', field:fieldName, formId, error:String(e?.message || e) };
        }

        const parentXml = new DOMParser().parseFromString(parentForm.formxml || '', 'text/xml');
        const parentDescriptions = readControlDescriptions(parentXml);
        const runtimePlacement = readRuntimePlacement(componentName);
        const componentCandidates = parentDescriptions
          .filter(d => d.customControls.some(c => /ModelFormControl/i.test(c.name || '')))
          .map(d => {
            const formControls = d.customControls.filter(c => /ModelFormControl/i.test(c.name || ''));
            const quickForms = formControls.flatMap(c => parseQuickForms(c.parameters?.QuickForms?.text));
            return { ...d, formControls, quickForms };
          })
          .filter(d =>
            !componentName ||
            d.base?.id === componentName ||
            d.base?.datafieldname === componentName ||
            (
              runtimePlacement &&
              d.placement?.section === runtimePlacement.section &&
              d.placement?.tab === runtimePlacement.tab
            )
          );
        if (!componentCandidates.length) {
          return { ok:false, reason:'form-component-not-found', field:fieldName, formComponentName:componentName, runtimePlacement, parentForm: summary(parentForm), components: parentDescriptions.map(d => ({ ...d.base, placement:d.placement })).filter(Boolean) };
        }

        const quickNameRe = quickFormNameSource ? new RegExp(quickFormNameSource, 'i') : null;
        const componentResults = [];
        for (const component of componentCandidates) {
          for (const q of component.quickForms) {
            let nestedForm = null;
            try {
              nestedForm = await window.Xrm.WebApi.retrieveRecord('systemform', q.formId, '?$select=formxml,name,objecttypecode');
            } catch(e) {
              componentResults.push({ component: sanitizeComponent(component), quickForm: q, error:String(e?.message || e) });
              continue;
            }
            if (quickNameRe && !quickNameRe.test(nestedForm.name || '')) {
              componentResults.push({ component: sanitizeComponent(component), quickForm: q, nestedForm: summary(nestedForm), skipped:'quick-form-name-mismatch' });
              continue;
            }
            const detection = detectLookupInForm(nestedForm, fieldName);
            componentResults.push({ component: sanitizeComponent(component), quickForm: q, nestedForm: summary(nestedForm), detection });
            if (detection.ok) {
              const rendered = readRenderedNestedEvidence(component.base?.id, fieldName);
              const value = await readNestedLookupValue(sourceLookup, fieldName);
              return {
                ok:true,
                field:fieldName,
                entity:P.data.entity.getEntityName?.(),
                parentForm: summary(parentForm),
                formComponent: sanitizeComponent(component),
                runtimePlacement,
                quickForm: q,
                nestedForm: summary(nestedForm),
                ...detection,
                rendered,
                value,
              };
            }
          }
        }
        return { ok:false, reason:'nested-lookup-control-not-found', field:fieldName, formComponentName:componentName, componentResults };

        function readControlDescriptions(xml) {
          const controlsByKey = new Map();
          [...xml.querySelectorAll('control')].forEach(c => {
            const value = {
              base: attrs(c),
              placement: {
                tab: c.closest('tab')?.getAttribute('name') || null,
                section: c.closest('section')?.getAttribute('name') || null,
              },
            };
            for (const key of [value.base.uniqueid, value.base.id]) {
              if (key) controlsByKey.set(String(key).replace(/[{}]/g, '').toLowerCase(), value);
            }
          });
          return [...xml.querySelectorAll('controlDescription')].map(d => {
            const key = (d.getAttribute('forControl') || '').replace(/[{}]/g, '').toLowerCase();
            const customControls = [...d.querySelectorAll('customControl')].map(readCustomControl);
            const control = controlsByKey.get(key) || null;
            return {
              forControl:d.getAttribute('forControl'),
              base:control?.base || null,
              placement:control?.placement || null,
              customControls,
            };
          });
        }
        function readRuntimePlacement(name) {
          if (!name) return null;
          try {
            const control = P.getControl?.(name);
            const section = control?.getParent?.();
            const tab = section?.getParent?.();
            return {
              name,
              section: section?.getName?.() || null,
              tab: tab?.getName?.() || null,
            };
          } catch {
            return null;
          }
        }
        function detectLookupInForm(form, logicalName) {
          const xml = new DOMParser().parseFromString(form.formxml || '', 'text/xml');
          const descriptions = readControlDescriptions(xml);
          const directControl = [...xml.querySelectorAll('control')]
            .map(attrs)
            .find(c => c.datafieldname === logicalName || c.id === logicalName);
          const hit = descriptions.find(d => d.base?.datafieldname === logicalName || d.base?.id === logicalName);
          const customControls = hit?.customControls || [];
          const phone = customControls.find(c => c.formFactor === '0') || customControls[0] || null;
          const base = hit?.base || directControl || null;
          const implementationName = phone?.name || phone?.id || base?.classid || null;
          const family = classify(implementationName, base);
          if (!base && !phone) return { ok:false, reason:'nested-field-control-not-found', configured:null, family:'unknown' };
          const configured = {
            formName: form.name || null,
            objecttypecode: form.objecttypecode || null,
            base,
            customControls,
            selectedCustomControl: phone,
            implementationName,
            family,
            disableLookupClickthrough: parseBoolEnum(phone?.parameters?.disableLookupClickthrough?.text),
          };
          return { ok:true, configured, family };
        }
        async function readNestedLookupValue(sourceLookupName, logicalName) {
          if (!sourceLookupName) return { ok:false, skipped:'no-source-lookup-field' };
          const sourceValue = P.getAttribute?.(sourceLookupName)?.getValue?.();
          const source = Array.isArray(sourceValue) ? sourceValue[0] : null;
          if (!source?.id || !source.entityType) return { ok:false, reason:'source-lookup-empty', sourceLookupName, sourceValue };
          const id = String(source.id).replace(/[{}]/g, '').toLowerCase();
          const selectName = '_' + logicalName + '_value';
          try {
            const row = await window.Xrm.WebApi.retrieveRecord(source.entityType, id, '?$select=' + selectName);
            const valueId = row[selectName] || null;
            return {
              ok: !!valueId,
              sourceLookupName,
              source,
              field: logicalName,
              entityType: source.entityType,
              id: valueId,
              name: row[selectName + '@OData.Community.Display.V1.FormattedValue'] || null,
              raw: row,
            };
          } catch(e) {
            return { ok:false, reason:'nested-value-read-failed', sourceLookupName, source, field:logicalName, error:String(e?.message || e) };
          }
        }
        function readRenderedNestedEvidence(componentId, logicalName) {
          const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
          const visible = e => {
            const r = e.getBoundingClientRect();
            return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
          };
          const componentRoot = componentId ? document.querySelector('[data-id="' + componentId + '"], [data-id="' + componentId + '_container"]') : null;
          const fieldHits = [...document.querySelectorAll('[data-id*="' + logicalName + '"], [aria-label*="Customer Asset" i]')]
            .map(e => ({
              dataId:e.getAttribute('data-id'),
              role:e.getAttribute('role'),
              aria:e.getAttribute('aria-label'),
              text:norm(e.textContent).slice(0, 120),
              visible:visible(e),
            }))
            .slice(0, 40);
          return {
            formComponentVisible: !!componentRoot && visible(componentRoot),
            formComponentText: componentRoot ? norm(componentRoot.textContent).slice(0, 300) : null,
            fieldVisible: fieldHits.some(h => h.visible),
            fieldHits,
          };
        }
        function readCustomControl(cc) {
          const parameters = {};
          cc.querySelectorAll(':scope > parameters > *').forEach(p => {
            parameters[p.tagName] = { text:(p.textContent || '').trim(), type:p.getAttribute('type') || null, static:p.getAttribute('static') || null };
          });
          return { name:cc.getAttribute('name') || null, id:cc.getAttribute('id') || null, formFactor:cc.getAttribute('formFactor') || null, parameters };
        }
        function parseQuickForms(text) {
          if (!text) return [];
          const xml = new DOMParser().parseFromString(text, 'text/xml');
          return [...xml.querySelectorAll('QuickFormId')].map(e => ({ entityName:e.getAttribute('entityname'), formId:(e.textContent || '').trim().replace(/[{}]/g, '').toLowerCase() })).filter(q => q.formId);
        }
        function sanitizeComponent(component) {
          return {
            forControl: component.forControl,
            base: component.base,
            quickForms: component.quickForms,
            formControlNames: component.formControls?.map(c => c.name || c.id || null).filter(Boolean),
          };
        }
        function summary(form) {
          return { id:(form.systemformid || '').replace(/[{}]/g, '').toLowerCase() || null, name:form.name || null, objecttypecode:form.objecttypecode || null, formxmlLength:(form.formxml || '').length };
        }
        function attrs(el) {
          const out = {};
          for (const a of el.getAttributeNames()) out[a] = el.getAttribute(a);
          return out;
        }
        function parseBoolEnum(text) {
          if (text == null || text === '') return null;
          if (/^(true|yes)$/i.test(text)) return true;
          if (/^(false|no)$/i.test(text)) return false;
          if (/^1$/.test(text)) return true;
          if (/^0$/.test(text)) return false;
          return text;
        }
        function classify(name, baseControlAttrs) {
          const text = String(name || '');
          if (/DrawerLookupControl/i.test(text)) return 'DrawerLookupControl';
          if (/SimpleLookupControl|LookupControl/i.test(text)) return 'LookupControl';
          if ((baseControlAttrs?.classid || '').toLowerCase() === '{270bd3db-d9af-4782-9025-509e298dec0a}'.toLowerCase()) return 'OobLookupControl';
          return 'unknown';
        }
      })()
    `, 45_000);
  }

  /**
   * Open and inspect the DrawerLookupControl surface for a rendered lookup.
   * This intentionally targets the right-edge lookup button; tapping the value
   * text may navigate through when disableLookupClickthrough is false.
   * @param {string} field
   * @param {{ searchText?: string, entityLabel?: string }} [opts]
   */
  async probeDrawerLookupFeatures(field, opts = {}) {
    await this.handleUnsavedChanges('discard');
    const opened = await this.openDrawerLookup(field, opts);
    if (!opened.ok) return opened;
    const initial = await this.inspectDrawerLookupSurface(field, opts);

    const recent = initial.capabilities?.recent
      ? await this._clickDrawerLookupButton(/view recent records/i)
      : { ok: false, skipped: 'recent-button-not-found' };
    if (recent.ok) await this.page.waitForTimeout(900);
    const afterRecent = recent.ok ? await this.inspectDrawerLookupSurface(field, opts) : null;

    let search = { ok: false, skipped: 'search-input-not-found' };
    if (initial.capabilities?.search && opts.searchText) {
      const input = this.page.locator('input[aria-label="Search records"], input[placeholder="Search"], [role="searchbox"]').first();
      await input.click({ force: true, timeout: 3000 });
      await this._fillLocator(input, opts.searchText);
      await this.page.waitForTimeout(1200);
      const searched = await this.inspectDrawerLookupSurface(field, opts);
      search = {
        ok: searched.results.some((r) => r.text.toLowerCase().includes(String(opts.searchText).toLowerCase())),
        query: opts.searchText,
        surface: searched,
      };
    }

    const newRecord = initial.capabilities?.newRecord
      ? await this._probeDrawerLookupNewRecord(opts.entityLabel)
      : { ok: false, skipped: 'new-record-button-not-found' };

    const unselect = initial.capabilities?.unselect
      ? { ok: true, skipped: 'non-destructive-capability-only' }
      : { ok: false, reason: 'unselect-button-not-found' };
    const closed = await this.closeDrawerLookupSurface();

    return {
      ok: initial.ok && initial.capabilities.newRecord && search.ok && recent.ok && unselect.ok && closed.ok,
      field,
      opened,
      initial,
      search,
      recent,
      afterRecent,
      newRecord,
      unselect,
      closed,
    };
  }

  async openDrawerLookup(field, opts = {}) {
    await this.closeLookupPopups();
    const rendered = await this._ensureLookupFieldRendered(field, opts);
    const target = await this.page.evaluate(({ fieldName, entityLabel }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        return r.width > 2 && r.height > 2 && cx >= 0 && cy >= 0 && cx < window.innerWidth && cy < window.innerHeight;
      };
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
      if (!root) return { ok: false, reason: 'drawer-field-not-rendered', field: fieldName };
      root.scrollIntoView({ block: 'center', inline: 'nearest' });
      const label = entityLabel ? String(entityLabel).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '.*';
      const re = new RegExp(`^Open ${label} lookup$`, 'i');
      const button = [...root.querySelectorAll('button,[role="button"]')]
        .find((e) => re.test(e.getAttribute('aria-label') || '') && visible(e));
      if (!button) {
        const candidates = [...root.querySelectorAll('button,[role="button"]')].map((e) => {
          const r = e.getBoundingClientRect();
          return {
            aria: e.getAttribute('aria-label'),
            role: e.getAttribute('role'),
            dataId: e.getAttribute('data-id'),
            text: (e.textContent || '').replace(/\s+/g, ' ').trim(),
            rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
            visible: visible(e),
          };
        });
        return { ok: false, reason: 'drawer-open-button-not-visible', field: fieldName, candidates };
      }
      const r = button.getBoundingClientRect();
      return {
        ok: true,
        field: fieldName,
        x: Math.round(r.x + r.width / 2),
        y: Math.round(r.y + r.height / 2),
        label: button.getAttribute('aria-label'),
      };
    }, { fieldName: field, entityLabel: opts.entityLabel || null });
    if (!target.ok) return { ...target, rendered };
    await this._touch(target.x, target.y);
    await this.page.waitForTimeout(1500);
    const surface = await this.inspectDrawerLookupSurface(field, opts);
    return { ok: surface.ok, field, target, surface };
  }

  async _ensureLookupFieldRendered(field, opts = {}) {
    return this.page.evaluate(async ({ fieldName, tabName }) => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const findRoot = () => document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
      let root = findRoot();
      if (!root && tabName && window.Xrm?.Page?.ui?.tabs) {
        const key = String(tabName).toLowerCase();
        let tab = null;
        window.Xrm.Page.ui.tabs.forEach((t) => {
          if (tab) return;
          const name = String(t.getName?.() || '').toLowerCase();
          const label = String(t.getLabel?.() || '').toLowerCase();
          if (name === key || label === key || name.includes(key) || label.includes(key)) tab = t;
        });
        try { tab?.setDisplayState?.('expanded'); } catch {}
        try { tab?.setFocus?.(); } catch {}
        await sleep(900);
        root = findRoot();
      }
      if (!root && tabName) {
        const key = String(tabName).toLowerCase();
        const visible = (e) => {
          const r = e.getBoundingClientRect();
          return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        };
        const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const tab = [...document.querySelectorAll('[role="tab"],[data-id^="tablist-"]')]
          .filter(visible)
          .find((e) => norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''} ${e.getAttribute('data-id') || ''}`).includes(key));
        if (tab) {
          tab.scrollIntoView({ block: 'nearest', inline: 'center' });
          tab.click();
          await sleep(1200);
          root = findRoot();
        }
      }
      if (root) {
        root.scrollIntoView({ block: 'center', inline: 'nearest' });
        await sleep(700);
      }
      const r = root?.getBoundingClientRect?.();
      return {
        ok: !!root,
        field: fieldName,
        tabName,
        rootDataId: root?.getAttribute?.('data-id') || null,
        rect: r ? { x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height) } : null,
      };
    }, { fieldName: field, tabName: opts.tabName || null });
  }

  async inspectDrawerLookupSurface(field, opts = {}) {
    return this.page.evaluate(({ fieldName, entityLabel }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const all = [...document.querySelectorAll('button,[role="button"],input,[role="searchbox"],ul,[role="listbox"],[aria-label]')]
        .filter(visible)
        .map((e) => ({
          tag: e.tagName,
          role: e.getAttribute('role'),
          dataId: e.getAttribute('data-id'),
          aria: e.getAttribute('aria-label'),
          placeholder: e.getAttribute('placeholder'),
          text: norm(e.textContent).slice(0, 180),
        }));
      const label = entityLabel ? String(entityLabel) : '';
      const resultList = all.find((e) => new RegExp(`${label || '.+'} results`, 'i').test(e.aria || ''));
      const results = all
        .filter((e) => e.tag === 'BUTTON' && /Customer Asset|Asset|Unselect|Selected/i.test(`${e.aria || ''} ${e.text || ''}`))
        .map((e) => ({ aria: e.aria, text: e.text, dataId: e.dataId }));
      const capabilities = {
        newRecord: all.some((e) => /^Create new /i.test(e.aria || '')),
        search: all.some((e) => /Search records/i.test(`${e.aria || ''} ${e.placeholder || ''}`) && e.tag === 'INPUT'),
        recent: all.some((e) => /View recent records/i.test(`${e.aria || ''} ${e.text || ''}`)),
        unselect: all.some((e) => /^Unselect$/i.test(e.text || '') || /Unselect/i.test(e.aria || '')),
      };
      return {
        ok: !!resultList && capabilities.search,
        field: fieldName,
        resultList,
        capabilities,
        results,
        evidence: all.filter((e) => /Create new|Search records|View recent records|Unselect|results|Customer Asset|Asset/i.test(`${e.aria || ''} ${e.placeholder || ''} ${e.text || ''}`)).slice(0, 40),
      };
    }, { fieldName: field, entityLabel: opts.entityLabel || null });
  }

  async closeDrawerLookupSurface() {
    const before = await this._drawerLookupSurfaceState();
    if (!before.open) return { ok: true, skipped: 'drawer-not-open', before };
    await this.page.keyboard.press('Escape').catch(() => {});
    await this.page.waitForTimeout(500);
    let after = await this._drawerLookupSurfaceState();
    let back = { ok: true, skipped: 'escape-closed-or-not-needed' };
    if (after.open) {
      const target = await this._buttonCentre('[aria-label="Back"]');
      if (target) {
        await this._touch(target.x, target.y);
        back = { ok: true, target };
        await this.page.waitForTimeout(900);
        after = await this._drawerLookupSurfaceState();
      } else {
        back = { ok: false, reason: 'back-button-not-visible' };
      }
    }
    return { ok: !after.open, before, back, after };
  }

  async _drawerLookupSurfaceState() {
    return this.page.evaluate(() => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const surface = [...document.querySelectorAll('ul,[role="listbox"],[aria-label]')]
        .filter(visible)
        .find((e) => /results/i.test(e.getAttribute('aria-label') || '') && /Selected|Unselect|Customer Asset|Asset/i.test(norm(e.textContent)));
      return {
        open: !!surface,
        aria: surface?.getAttribute('aria-label') || null,
        text: surface ? norm(surface.textContent).slice(0, 220) : null,
      };
    });
  }

  async _clickDrawerLookupButton(match) {
    return this.page.evaluate((matchSource) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const re = new RegExp(matchSource, 'i');
      const button = [...document.querySelectorAll('button,[role="button"]')]
        .filter(visible)
        .find((e) => re.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      if (!button) return { ok: false, reason: 'drawer-button-not-found', match: matchSource };
      button.click();
      return { ok: true, clicked: norm(button.getAttribute('aria-label') || button.textContent) };
    }, match instanceof RegExp ? match.source : String(match));
  }

  async _probeDrawerLookupNewRecord(entityLabel = null) {
    const before = await this._readNavigationState();
    const clicked = await this._clickDrawerLookupButton(createNewRecordRegex(entityLabel));
    if (!clicked.ok) return clicked;
    const createSurface = await this._waitForLookupCreateSurface(before, 12_000);
    const closed = createSurface.ok
      ? await this._closeCreateSurface(before)
      : { ok: false, skipped: 'create-surface-not-opened' };
    return { ok: createSurface.ok && closed.ok, clicked, createSurface, closed };
  }

  /**
   * Create a new record from a DrawerLookupControl, select it in the drawer,
   * then restore the original selected lookup value by selecting the original
   * result again. The created record is deliberately prefixed so it can be
   * identified/cleaned up later without guessing user data.
   * @param {string} field
   * @param {{
   *   entityLabel?: string,
   *   entityName?: string,
   *   namePrefix?: string,
   *   sourceLookupField?: string,
   *   original?: { id?: string, name?: string, entityType?: string },
   * }} [opts]
   */
  async createAndSelectDrawerLookupRecord(field, opts = {}) {
    const entityLabel = opts.entityLabel || 'record';
    const entityName = opts.entityName || null;
    const name = `${opts.namePrefix || 'FSM-DRAWER-ASSET'}-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`;
    await this.handleUnsavedChanges('discard');
    await this.closeDrawerLookupSurface();
    const before = await this._readNavigationState();
    const source = await this._readDrawerLookupSourceContext(opts.sourceLookupField, field);

    const opened = await this.openDrawerLookup(field, { entityLabel });
    if (!opened.ok) return { ok: false, field, name, before, source, opened };
    const clickedNew = await this._clickDrawerLookupButton(createNewRecordRegex(entityLabel));
    if (!clickedNew.ok) return { ok: false, field, name, before, source, opened, clickedNew };
    const createSurface = await this._waitForLookupCreateSurface(before, 12_000);
    if (!createSurface.ok) return { ok: false, field, name, before, source, opened, clickedNew, createSurface };

    const populated = await this._populateCurrentCreateFormForDrawerLookup({
      expectedEntity: entityName,
      name,
      source,
    });
    if (!populated.ok) return { ok: false, field, name, before, source, opened, clickedNew, createSurface, populated };

    const saved = await this._saveCurrentFormAndReadState();
    const returned = await this._returnToNavigationState(before, { allowDiscard: false });
    const created = {
      id: saved.after?.id || saved.before?.id || null,
      entityName: saved.after?.entity || entityName,
      name,
    };

    const selectedNew = await this.selectDrawerLookupResult(field, name, { entityLabel, tabName: opts.tabName || 'Service' });
    const afterSelectNew = await this.inspectRenderedLookupValue(field);
    const restored = opts.original?.name
      ? await this.selectDrawerLookupResult(field, opts.original.name, { entityLabel, tabName: opts.tabName || 'Service' })
      : { ok: true, skipped: 'no-original-name' };
    const afterRestore = await this.inspectRenderedLookupValue(field);
    const closed = await this.closeDrawerLookupSurface();
    const dirtyCleanup = await this.settleDirtyForm({ action: 'discard', reason: `after drawer lookup create/select ${field}` });

    return {
      ok: populated.ok && saved.ok && returned.ok && selectedNew.ok && afterSelectNew.valueText?.toLowerCase().includes(name.toLowerCase()) && restored.ok && closed.ok,
      field,
      name,
      before,
      source,
      opened,
      clickedNew,
      createSurface,
      populated,
      saved,
      returned,
      created,
      selectedNew,
      afterSelectNew,
      restored,
      afterRestore,
      closed,
      dirtyCleanup,
    };
  }

  async selectDrawerLookupResult(field, resultMatch, opts = {}) {
    await this.closeDrawerLookupSurface();
    const opened = await this.openDrawerLookup(field, opts);
    if (!opened.ok) return opened;
    let pickedTarget = await this._findVisibleDrawerResultByMatch(resultMatch);
    if (!pickedTarget.ok) {
      const input = this.page.locator('input[aria-label="Search records"], input[placeholder="Search"], [role="searchbox"]').first();
      await input.click({ force: true, timeout: 3000 });
      await this._fillLocator(input, resultMatch);
      await this.page.waitForTimeout(1500);
      pickedTarget = await this._findVisibleDrawerResultByMatch(resultMatch);
    }
    if (pickedTarget.ok) await this._touch(pickedTarget.point.x, pickedTarget.point.y);
    await this.page.waitForTimeout(1800);
    const after = await this.inspectRenderedLookupValue(field);
    return { ok: pickedTarget.ok && after.valueText?.toLowerCase().includes(String(resultMatch).toLowerCase()), field, resultMatch, opened, picked: pickedTarget, after };
  }

  async _findVisibleDrawerResultByMatch(resultMatch) {
    return this.page.evaluate((matchText) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const re = new RegExp(String(matchText).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const row = [...document.querySelectorAll('button,[role="button"],li,[role="option"]')]
        .filter(visible)
        .find((e) => re.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)) && !/^Unselect$/i.test(norm(e.textContent)));
      if (!row) {
        const candidates = [...document.querySelectorAll('button,[role="button"],li,[role="option"]')]
          .filter(visible)
          .map((e) => ({ aria:e.getAttribute('aria-label'), text:norm(e.textContent).slice(0, 160), role:e.getAttribute('role'), dataId:e.getAttribute('data-id') }))
          .slice(0, 40);
        return { ok: false, reason: 'drawer-result-not-found', match: matchText, candidates };
      }
      const r = row.getBoundingClientRect();
      return {
        ok: true,
        picked: norm(row.getAttribute('aria-label') || row.textContent).slice(0, 180),
        point: { x:Math.round(r.x + r.width / 2), y:Math.round(r.y + r.height / 2) },
      };
    }, resultMatch);
  }

  /**
   * Exercise DrawerLookupControl's virtual/infinite result list by scrolling
   * until a deep item is reachable, selecting it, then restoring the original
   * value by name when provided.
   * @param {string} field
   * @param {{ entityLabel?: string, tabName?: string, targetIndex?: number, original?: { name?: string } }} [opts]
   */
  async selectDeepDrawerLookupResult(field, opts = {}) {
    const targetIndex = Math.max(1, Number(opts.targetIndex || 100));
    await this.handleUnsavedChanges('discard');
    await this.closeDrawerLookupSurface();
    const opened = await this.openDrawerLookup(field, opts);
    if (!opened.ok) return { ok: false, field, targetIndex, opened };
    const scroll = await this._scrollDrawerLookupToIndex(targetIndex);
    if (!scroll.ok) return { ok: false, field, targetIndex, opened, scroll };

    const selected = await this._tapDrawerResultByText(scroll.target?.text || '', { excludeSelected: false });
    await this.page.waitForTimeout(1200);
    const afterSelect = await this.inspectRenderedLookupValue(field);
    const restored = opts.original?.name
      ? await this.selectDrawerLookupResult(field, opts.original.name, opts)
      : { ok: true, skipped: 'no-original-name' };
    const afterRestore = await this.inspectRenderedLookupValue(field);
    const closed = await this.closeDrawerLookupSurface();
    const dirtyCleanup = await this.settleDirtyForm({ action: 'discard', reason: `after drawer infinite-scroll ${field}` });
    return {
      ok: opened.ok && scroll.ok && selected.ok && restored.ok && closed.ok,
      field,
      targetIndex,
      opened,
      scroll,
      selected,
      afterSelect,
      restored,
      afterRestore,
      closed,
      dirtyCleanup,
    };
  }

  async _scrollDrawerLookupToIndex(targetIndex) {
    const result = await this.page.evaluate(async (wanted) => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const isResultButton = (e) => {
        const text = norm(e.textContent);
        const label = norm(e.getAttribute('aria-label') || '');
        if (!text && !label) return false;
        if (/^Unselect$/i.test(text) || /^View recent records$/i.test(text)) return false;
        if (/Create new|Search records|Open .* lookup/i.test(`${label} ${text}`)) return false;
        return /Customer Asset|Asset/i.test(`${label} ${text}`);
      };
      const list = [...document.querySelectorAll('ul,[role="listbox"],[aria-label*="results" i]')]
        .filter(visible)
        .find((e) => /results/i.test(e.getAttribute('aria-label') || '') || [...e.querySelectorAll('button,[role="button"],li')].some(isResultButton));
      if (!list) return { ok:false, reason:'drawer-results-list-not-found' };
      const scrollHost = findScrollHost(list);
      const snapshots = [];
      let loadingObserved = false;
      let rows = [];
      for (let i = 0; i < 80; i++) {
        rows = readRows();
        const loaders = [...document.querySelectorAll('[role="progressbar"],.spinner,.loadingContainer,[aria-label*="loading" i],[aria-label*="Loading" i]')].filter(visible);
        loadingObserved = loadingObserved || loaders.length > 0;
        snapshots.push({
          round:i,
          rowCount:rows.length,
          visibleRows:rows.filter((r) => r.visible).length,
          loading:loaders.length > 0,
          scrollTop:scrollHost.scrollTop,
          scrollHeight:scrollHost.scrollHeight,
          clientHeight:scrollHost.clientHeight,
        });
        if (rows.length >= wanted) break;
        const beforeTop = scrollHost.scrollTop;
        scrollHost.scrollTop = Math.min(scrollHost.scrollHeight, scrollHost.scrollTop + Math.max(300, scrollHost.clientHeight * 0.85));
        scrollHost.dispatchEvent(new Event('scroll', { bubbles:true }));
        if (scrollHost.scrollTop === beforeTop && scrollHost.scrollTop + scrollHost.clientHeight >= scrollHost.scrollHeight - 4) {
          break;
        }
        await sleep(loaders.length ? 1600 : 900);
      }
      rows = readRows();
      const target = rows[wanted - 1] || null;
      if (target) {
        scrollHost.scrollTop = Math.max(0, target.topInHost - Math.round(scrollHost.clientHeight / 2));
        scrollHost.dispatchEvent(new Event('scroll', { bubbles:true }));
        await sleep(1000);
      }
      rows = readRows();
      const visibleTarget = target ? rows.find((r) => r.text === target.text && r.visible) || null : null;
      return {
        ok: !!target && !!visibleTarget,
        requestedIndex: wanted,
        reachedIndex: rows.length,
        target: visibleTarget || target,
        loadingObserved,
        exhaustedBeforeTarget: rows.length < wanted,
        snapshots: snapshots.slice(-20),
      };

      function readRows() {
        const raw = [...list.querySelectorAll('button,[role="button"],li,[role="option"]')]
          .filter(isResultButton)
          .map((e) => {
            const r = e.getBoundingClientRect();
            const hostRect = scrollHost.getBoundingClientRect();
            return {
              text:norm(e.getAttribute('aria-label') || e.textContent),
              visible:visible(e),
              topInHost:Math.round(scrollHost.scrollTop + r.top - hostRect.top),
              rect:{ x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height) },
            };
          });
        const unique = [];
        for (const row of raw) {
          if (!unique.some((u) => u.text === row.text && Math.abs(u.topInHost - row.topInHost) < 3)) unique.push(row);
        }
        return unique;
      }

      function findScrollHost(node) {
        let current = node.parentElement;
        while (current && current !== document.body) {
          const style = getComputedStyle(current);
          if (/(auto|scroll)/i.test(style.overflowY || '') && current.scrollHeight > current.clientHeight + 8) return current;
          current = current.parentElement;
        }
        return document.scrollingElement || document.documentElement;
      }
    }, targetIndex);
    return result;
  }

  async _tapDrawerResultByText(text, { excludeSelected = false } = {}) {
    const target = await this.page.evaluate(({ matchText, excludeSelectedValue }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const wanted = norm(matchText);
      const row = [...document.querySelectorAll('button,[role="button"],li,[role="option"]')]
        .filter(visible)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return {
            el:e,
            text:norm(e.getAttribute('aria-label') || e.textContent),
            point:{ x:Math.round(r.x + r.width / 2), y:Math.round(r.y + r.height / 2) },
          };
        })
        .find((r) => r.text === wanted && (!excludeSelectedValue || !/^Selected/i.test(r.text)));
      if (!row) return { ok:false, reason:'drawer-result-not-visible-for-tap', match:wanted };
      return { ok:true, text:row.text, point:row.point };
    }, { matchText: text, excludeSelectedValue: excludeSelected });
    if (!target.ok) return target;
    await this._touch(target.point.x, target.point.y);
    return target;
  }

  async inspectRenderedLookupValue(field) {
    return this.page.evaluate((fieldName) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
      root?.scrollIntoView({ block: 'center', inline: 'nearest' });
      const value = root
        ? [...root.querySelectorAll('[aria-label],button,[role="button"],span,div')]
          .filter(visible)
          .map((e) => norm(e.getAttribute('aria-label') || e.textContent))
          .find((t) => t && !/^Open .* lookup$/i.test(t) && !/lookup$/i.test(t))
        : null;
      return { ok: !!root, field: fieldName, valueText: value || norm(root?.textContent).slice(0, 180) || null };
    }, field);
  }

  async _readDrawerLookupSourceContext(sourceLookupField, targetField) {
    return this.channel.eval(`
      (async () => {
        const P = window.Xrm?.Page;
        const sourceLookupName = ${JSON.stringify(sourceLookupField || null)};
        const targetFieldName = ${JSON.stringify(targetField)};
        const sourceValue = sourceLookupName ? P?.getAttribute?.(sourceLookupName)?.getValue?.() : null;
        const source = Array.isArray(sourceValue) ? sourceValue[0] : null;
        const result = {
          ok: true,
          sourceLookupField: sourceLookupName,
          source,
          targetField: targetFieldName,
          related: {},
        };
        if (source?.id && source?.entityType) {
          const id = String(source.id).replace(/[{}]/g, '').toLowerCase();
          try {
            const row = await window.Xrm.WebApi.retrieveRecord(source.entityType, id, '?$select=_msdyn_serviceaccount_value,_msdyn_account_value,_customerid_value');
            for (const key of ['_msdyn_serviceaccount_value', '_msdyn_account_value', '_customerid_value']) {
              if (row[key]) {
                result.related.account = {
                  entityType: 'account',
                  id: row[key],
                  name: row[key + '@OData.Community.Display.V1.FormattedValue'] || null,
                  sourceField: key,
                };
                break;
              }
            }
            result.sourceRecord = row;
          } catch(e) {
            result.relatedReadError = String(e?.message || e);
          }
        }
        return result;
      })()
    `, 30_000);
  }

  async _populateCurrentCreateFormForDrawerLookup({ expectedEntity = null, name, source } = {}) {
    return this.channel.eval(`
      (async () => {
        const P = window.Xrm?.Page;
        if (!P?.data?.entity) return { ok:false, reason:'no-create-form' };
        const entity = P.data.entity.getEntityName?.();
        if (${JSON.stringify(expectedEntity)} && entity !== ${JSON.stringify(expectedEntity)}) {
          return { ok:false, reason:'unexpected-create-entity', expected:${JSON.stringify(expectedEntity)}, entity };
        }
        const targetName = ${JSON.stringify(name)};
        const sourceContext = ${JSON.stringify(source || {})};
        const setResults = [];
        const required = [];
        const attrs = [];
        P.data.entity.attributes.forEach(a => attrs.push(a));
        for (const a of attrs) {
          const name = a.getName?.();
          const type = a.getAttributeType?.();
          const requiredLevel = a.getRequiredLevel?.();
          const value = a.getValue?.();
          const isRequired = requiredLevel === 'required';
          if (isRequired) required.push({ name, type, value });
          if (!isRequired && !/^msdyn_name$|^name$/i.test(name || '')) continue;
          if (hasValue(value)) continue;
          try {
            const applied = await valueForAttribute(a, targetName, sourceContext);
            if (applied.skip) {
              setResults.push({ name, type, skipped: applied.skip });
              continue;
            }
            a.setValue(applied.value);
            a.fireOnChange?.();
            setResults.push({ name, type, ok:true, route:applied.route, label:applied.label || null });
          } catch(e) {
            setResults.push({ name, type, ok:false, error:String(e?.message || e) });
          }
        }
        const after = attrs.map(a => ({ name:a.getName?.(), type:a.getAttributeType?.(), required:a.getRequiredLevel?.(), value:a.getValue?.() }))
          .filter(a => a.required === 'required' || /^msdyn_name$|^name$/i.test(a.name || ''));
        const missing = after.filter(a => a.required === 'required' && !hasValue(a.value));
        return { ok: missing.length === 0, entity, required, setResults, after, missing };

        function hasValue(v) {
          if (v == null) return false;
          if (Array.isArray(v)) return v.length > 0;
          if (typeof v === 'string') return v.trim().length > 0;
          return true;
        }
        async function valueForAttribute(a, testName, ctx) {
          const n = a.getName?.() || '';
          const t = a.getAttributeType?.();
          if (t === 'string' || t === 'memo') return { value:testName, route:'test-name' };
          if (t === 'boolean') return { value:false, route:'default-boolean' };
          if (t === 'integer' || t === 'double' || t === 'decimal' || t === 'money') return { value:1, route:'default-number' };
          if (t === 'datetime') return { value:new Date(), route:'default-date' };
          if (t === 'optionset') {
            const opt = a.getOptions?.().find(o => o.value != null && o.value !== -1);
            if (!opt) return { skip:'no-optionset-options' };
            return { value:Number(opt.value), route:'first-optionset', label:opt.text };
          }
          if (t === 'lookup') {
            if (/account|customer|serviceaccount/i.test(n) && ctx?.related?.account?.id) {
              return { value:[{ entityType:'account', id:'{' + String(ctx.related.account.id).replace(/[{}]/g, '').toUpperCase() + '}', name:ctx.related.account.name || 'Account' }], route:'source-workorder-account' };
            }
            const lookupTypes = a.getLookupTypes?.() || [];
            const preferred = lookupTypes.find(x => /account/i.test(x)) || lookupTypes[0];
            if (!preferred) return { skip:'lookup-target-unknown' };
            const sample = await sampleLookup(preferred);
            if (!sample?.id) return { skip:'no-sample-lookup-record', target:preferred };
            return { value:[sample], route:'sample-lookup-record', label:sample.name || null };
          }
          return { skip:'unsupported-attribute-type-' + t };
        }
        async function sampleLookup(entityName) {
          const idField = entityName + 'id';
          const nameFields = ['name', 'msdyn_name', 'fullname', 'subject'];
          for (const nf of nameFields) {
            try {
              const rows = await window.Xrm.WebApi.retrieveMultipleRecords(entityName, '?$select=' + idField + ',' + nf + '&$top=1');
              const row = rows.entities?.[0];
              if (row?.[idField]) return { entityType:entityName, id:'{' + String(row[idField]).replace(/[{}]/g, '').toUpperCase() + '}', name:row[nf] || entityName };
            } catch(e) {}
          }
          try {
            const rows = await window.Xrm.WebApi.retrieveMultipleRecords(entityName, '?$select=' + idField + '&$top=1');
            const row = rows.entities?.[0];
            if (row?.[idField]) return { entityType:entityName, id:'{' + String(row[idField]).replace(/[{}]/g, '').toUpperCase() + '}', name:entityName };
          } catch(e) {}
          return null;
        }
      })()
    `, 45_000);
  }

  async _saveCurrentFormAndReadState() {
    const before = await this._readNavigationState();
    const save = await this.channel.eval(`
      (async () => {
        const t0 = performance.now();
        try {
          await window.Xrm.Page.data.save();
          return { ok:true, ms:Math.round(performance.now() - t0) };
        } catch(e) {
          return { ok:false, ms:Math.round(performance.now() - t0), error:String(e?.message || e) };
        }
      })()
    `, 60_000);
    await this.page.waitForTimeout(1500);
    const after = await this._readNavigationState();
    return { ok: save.ok && !!after.id, before, save, after };
  }

  async _returnToNavigationState(before, { allowDiscard = true } = {}) {
    let current = await this._readNavigationState();
    let back = { ok: true, skipped: 'already-there' };
    let reopen = { ok: true, skipped: 'not-needed' };
    if (current.entity !== before.entity || current.id !== before.id) {
      const target = await this._buttonCentre('[aria-label="Back"]');
      if (!target) return { ok: false, reason: 'back-button-not-visible', before, current };
      await this._touch(target.x, target.y);
      await this.page.waitForTimeout(900);
      if (allowDiscard) await this.handleUnsavedChanges('discard');
      back = { ok: true, target };
    }
    let restored = await this._waitForOriginalState(before, 12_000);
    if (!restored.ok && before.entity && before.id) {
      reopen = await this.page.evaluate(async ({ entityName, id }) => {
        try {
          await window.Xrm.Navigation.openForm({ entityName, entityId: id });
          return { ok: true, entityName, id };
        } catch (e) {
          return { ok: false, entityName, id, error: String(e?.message || e) };
        }
      }, { entityName: before.entity, id: before.id });
      if (reopen.ok) restored = await this._waitForOriginalState(before, 20_000);
    }
    return { ok: restored.ok, before, back, reopen, restored };
  }

  /**
   * Open a lookup's popup/search dialog using the field-specific search icon
   * when present, falling back to the field root. Returns route evidence only;
   * callers can close it with closeLookupPopups().
   * @param {string} field
   */
  async openLookupPopup(field) {
    let last = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      let target = await this._visibleLookupTarget(field, attempt === 2 ? 'root' : 'search');
      let clicked = attempt === 2 ? 'field-root' : 'search-icon';
      if (!target.ok || attempt === 3) {
        const root = await this._visibleLookupTarget(field, 'root');
        if (!root.ok) return root;
        await this._touch(root.x, root.y);
        await this.page.waitForTimeout(500);
        const focusedSearch = await this._visibleLookupTarget(field, 'search');
        if (focusedSearch.ok) {
          target = focusedSearch;
          clicked = 'focused-search-icon';
          await this._touch(focusedSearch.x, focusedSearch.y);
        } else {
          target = root;
          clicked = 'field-root';
        }
        await this.page.keyboard.press('Alt+ArrowDown').catch(() => {});
      } else {
        await this._touch(target.x, target.y);
      }
      await this.page.locator(`[data-id*="LookupResultsDropdown_${field}_search"]`).first().click({ force: true, timeout: 1000 }).catch(() => {});
      const popup = this.page.locator(`[data-id*="LookupResultsPopup_${field}"]`).first();
      await popup.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      const surface = await this._lookupPopupSurface(field);
      const usable = surface.ok && (surface.searchBoxCount > 0 || surface.commandCount > 0);
      last = { ok: usable, field, clicked, target, attempt, surface, reason: usable ? undefined : 'lookup-popup-not-usable' };
      if (usable) return last;
      await this.closeLookupPopups();
      await this.page.waitForTimeout(500);
    }
    return last;
  }

  async _lookupPopupSurface(field) {
    return this.page.evaluate((fieldName) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const popupSelector = `[data-id*="LookupResultsPopup_${fieldName}"]`;
      const popup = [...document.querySelectorAll(popupSelector)].find(visible);
      if (!popup) return { ok: false, reason: 'lookup-popup-not-visible', field: fieldName };
      const searchBoxes = [...popup.querySelectorAll('[role="searchbox"],input,[contenteditable="true"],[data-id*="textInputBox"]')].filter(visible);
      const commands = [...popup.querySelectorAll('button,[role="button"],[data-id],span,div')]
        .filter(visible)
        .filter((e) => /new|change\s*view|changeview|save|cancel|done|apply|tick/i.test(norm(`${e.getAttribute('data-id') || ''} ${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      return {
        ok: true,
        field: fieldName,
        popupDataId: popup.getAttribute('data-id'),
        searchBoxCount: searchBoxes.length,
        commandCount: commands.length,
        commands: commands.slice(0, 20).map((e) => ({
          dataId: e.getAttribute('data-id'),
          aria: e.getAttribute('aria-label'),
          role: e.getAttribute('role'),
          text: norm(e.textContent).slice(0, 120),
        })),
      };
    }, field);
  }

  /**
   * Open an inline/docked lookup dropdown surface. This path covers lookup
   * controls that do not route through the full LookupResultsPopup dialog.
   * @param {string} field
   */
  async openLookupDropdown(field) {
    const root = await this._visibleLookupTarget(field, 'root');
    if (!root.ok) return root;
    await this._touch(root.x, root.y);
    await this.page.keyboard.press('Alt+ArrowDown').catch(() => {});
    await this.page.waitForTimeout(700);
    const dropdown = await this.page.evaluate((fieldName) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const roots = [...document.querySelectorAll(`[data-id*="LookupResultsDropdown_${fieldName}"]`)].filter(visible);
      const options = roots.flatMap((r) => [...r.querySelectorAll('[role="option"],[role="treeitem"],button,[role="button"]')])
        .filter(visible)
        .map((e) => ({ role: e.getAttribute('role'), dataId: e.getAttribute('data-id'), aria: e.getAttribute('aria-label'), text: norm(e.textContent).slice(0, 120) }))
        .slice(0, 20);
      return { ok: roots.length > 0, field: fieldName, rootCount: roots.length, options };
    }, field);
    return { ...dropdown, clicked: 'field-root', target: root, reason: dropdown.ok ? undefined : 'lookup-dropdown-not-visible' };
  }

  /**
   * Select and commit a lookup value by searching. This is the generic version
   * of the create-form lookup flow and validates against the Client API value.
   * @param {string} field
   * @param {string} searchText
   * @param {{ resultMatch?: string, commit?: boolean }} [opts]
   */
  async setLookupBySearch(field, searchText, opts = {}) {
    const resultMatch = opts.resultMatch ?? searchText;
    const commit = opts.commit ?? true;
    await this.closeLookupPopups();
    const opened = await this.openLookupPopup(field);
    let inlineOpened = null;
    if (!opened.ok) {
      inlineOpened = await this._typeInlineLookupSearch(field, searchText);
      if (!inlineOpened.ok) return { ...opened, inlineOpened };
    }

    const searchBox = this.page.locator(`[data-id*="LookupResultsPopup_${field}_textInputBox"], [data-id*="LookupResultsPopup_${field}"][role="searchbox"]`).first();
    if (await searchBox.isVisible({ timeout: 1000 }).catch(() => false)) {
      await searchBox.click({ force: true });
      await this._fillLocator(searchBox, searchText);
      await this.page.keyboard.press('Enter').catch(() => {});
      await this.page.locator(`[data-id*="LookupResultsPopup_${field}_search"]`).first().click({ force: true, timeout: 1000 }).catch(() => {});
      await this.page.waitForTimeout(2000);
    } else {
      await this.page.waitForTimeout(1500);
    }

    const currentBeforePick = await this.channel.eval(`
      (() => {
        const a = window.Xrm?.Page?.getAttribute(${JSON.stringify(field)});
        const value = a?.getValue?.();
        const first = Array.isArray(value) ? value[0] : null;
        return { ok: !!first, value, first };
      })()
    `).catch((e) => ({ ok: false, error: String(e?.message || e) }));

    let selected = currentBeforePick?.first?.name && String(currentBeforePick.first.name).toLowerCase().includes(String(resultMatch).toLowerCase())
      ? { ok: true, field, picked: currentBeforePick.first.name, alreadySelectedFromModel: true }
      : await this.page.evaluate(({ fieldName, matchText }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const popupSelector = `[data-id*="LookupResultsPopup_${fieldName}"]`;
      const selectedTag = [...document.querySelectorAll(`${popupSelector}[data-id*="_selected_tag"],${popupSelector} [data-id*="_selected_tag"]`)]
        .filter(visible)
        .find((e) => norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`).toLowerCase().includes(String(matchText).toLowerCase()));
      if (selectedTag) {
        return {
          ok: true,
          field: fieldName,
          picked: norm(selectedTag.getAttribute('aria-label') || selectedTag.textContent).slice(0, 160),
          alreadySelected: true,
        };
      }
      const anySelectedTag = [...document.querySelectorAll(`${popupSelector}[data-id*="_selected_tag"],${popupSelector} [data-id*="_selected_tag"]`)]
        .filter(visible)
        .find((e) => !/_selected_tag_delete/i.test(e.getAttribute('data-id') || ''));
      if (anySelectedTag) {
        return {
          ok: true,
          field: fieldName,
          picked: norm(anySelectedTag.getAttribute('aria-label') || anySelectedTag.textContent).slice(0, 160),
          alreadySelected: true,
          matchText,
          note: 'selected-tag-did-not-match-requested-text',
        };
      }
      const result = [...document.querySelectorAll(`${popupSelector}[role="treeitem"],${popupSelector} [role="treeitem"],${popupSelector}[role="option"],${popupSelector} [role="option"],${popupSelector}[data-id*="resultsContainer"],${popupSelector} [data-id*="resultsContainer"]`)]
        .filter(visible)
        .find((e) => norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`).toLowerCase().includes(String(matchText).toLowerCase()));
      if (!result) {
        return {
          ok: false,
          reason: 'lookup-result-not-found',
          field: fieldName,
          matchText,
          visibleResults: [...document.querySelectorAll(`${popupSelector}[role="treeitem"],${popupSelector} [role="treeitem"],${popupSelector}[role="option"],${popupSelector} [role="option"],${popupSelector}`)]
            .filter(visible)
            .map((e) => ({ role: e.getAttribute('role'), dataId: e.getAttribute('data-id'), aria: e.getAttribute('aria-label'), text: norm(e.textContent).slice(0, 120) }))
            .slice(0, 20),
        };
      }
      result.scrollIntoView({ block: 'center', inline: 'nearest' });
      result.click();
      return { ok: true, field: fieldName, picked: norm(result.getAttribute('aria-label') || result.textContent).slice(0, 160) };
    }, { fieldName: field, matchText: resultMatch });
    if (!selected.ok) {
      const current = await this.channel.eval(`
        (() => {
          const a = window.Xrm?.Page?.getAttribute(${JSON.stringify(field)});
          const value = a?.getValue?.();
          const first = Array.isArray(value) ? value[0] : null;
          return { ok: !!first, value, first };
        })()
      `).catch((e) => ({ ok: false, error: String(e?.message || e) }));
      if (current?.first?.name && String(current.first.name).toLowerCase().includes(String(resultMatch).toLowerCase())) {
        selected = { ok: true, field, picked: current.first.name, alreadySelectedFromModel: true, previousFailure: selected };
      } else {
        return { ok: false, field, opened, inlineOpened, selected, current };
      }
    }

    let popupSave = { ok: true, skipped: 'commit-disabled' };
    if (commit) {
      popupSave = await this.page.evaluate((fieldName) => {
        const visible = (e) => {
          const r = e.getBoundingClientRect();
          return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        };
        const save = [...document.querySelectorAll('button,[role="button"]')]
          .filter(visible)
          .find((e) => /save/i.test(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`) && (e.getAttribute('data-id') || '').includes(`LookupResultsPopup_${fieldName}`));
        if (!save) return { ok: false, reason: 'lookup-popup-save-not-found', field: fieldName };
        save.click();
        return { ok: true, clicked: save.getAttribute('aria-label') || save.getAttribute('data-id') || save.textContent };
      }, field);
      await this.page.waitForTimeout(900);
    }

    const after = await this.channel.eval(`
      (() => {
        const a = window.Xrm?.Page?.getAttribute(${JSON.stringify(field)});
        if (!a) return { ok:false, reason:'no-attribute', field:${JSON.stringify(field)} };
        return { ok:true, field:${JSON.stringify(field)}, type:a.getAttributeType?.(), value:a.getValue?.() };
      })()
    `);
    const dirtyCleanup = await this.settleDirtyForm({ action: 'discard', reason: `after lookup commit ${field}` });
    return {
      ok: selected.ok && popupSave.ok && after?.value != null && !(Array.isArray(after.value) && after.value.length === 0),
      field,
      searchText,
      resultMatch,
      opened,
      inlineOpened,
      selected,
      popupSave,
      after,
      dirtyCleanup,
    };
  }

  /**
   * Probe whether tapping the visible lookup value navigates through to the
   * referenced record. If it does, this method returns to the starting record.
   * @param {string} field
   */
  async probeLookupClickThrough(field) {
    await this.settleDirtyForm({ action: 'discard', reason: `before lookup click-through ${field}` });
    const before = await this.channel.eval(`
      (() => ({
        title: document.title,
        entity: window.Xrm?.Page?.data?.entity?.getEntityName?.() || null,
        id: (window.Xrm?.Page?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
      }))()
    `);
    const inspection = await this.inspectLookup(field);
    if (!inspection.valueTapPoint) return { ok: false, field, reason: 'lookup-value-target-not-found', inspection, before };
    await this._touch(inspection.valueTapPoint.x, inspection.valueTapPoint.y);
    await this.page.waitForTimeout(1800);
    const after = await this.channel.eval(`
      (() => ({
        title: document.title,
        entity: window.Xrm?.Page?.data?.entity?.getEntityName?.() || null,
        id: (window.Xrm?.Page?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
      }))()
    `);
    const navigated = Boolean(after.entity && before.entity && (after.entity !== before.entity || after.id !== before.id));
    let restored = { ok: true, skipped: 'no-navigation' };
    if (navigated) {
      await this.page.locator('[aria-label="Back"]').first().click({ force: true, timeout: 5000 }).catch(() => {});
      await this.handleUnsavedChanges('discard');
      const started = Date.now();
      let current = after;
      while (Date.now() - started < 15_000) {
        current = await this.channel.eval(`
          (() => ({
            title: document.title,
            entity: window.Xrm?.Page?.data?.entity?.getEntityName?.() || null,
            id: (window.Xrm?.Page?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
          }))()
        `);
        if (current.entity === before.entity && current.id === before.id) {
          restored = { ok: true, current };
          break;
        }
        await this.page.waitForTimeout(500);
      }
      if (!restored.current) restored = { ok: false, current };
    }
    const dirtyCleanup = await this.settleDirtyForm({ action: 'discard', reason: `after lookup click-through ${field}` });
    return { ok: true, field, before, after, navigated, clickThroughDisabled: !navigated, restored, inspection, dirtyCleanup };
  }

  /**
   * Clear an existing lookup value by clicking the selected tag's cancel/delete
   * icon, then optionally committing the popup. Required lookups may surface a
   * validation notification after this; callers decide whether blank is allowed.
   * @param {string} field
   * @param {{ commit?: boolean, settleDirty?: boolean }} [opts]
   */
  async clearLookupValue(field, opts = {}) {
    const commit = opts.commit ?? true;
    const settleDirty = opts.settleDirty ?? true;
    await this.handleUnsavedChanges('discard');
    await this.closeLookupPopups();
    let opened = { ok: true, skipped: 'inline-selected-tag' };
    let cleared = await this._clickLookupSelectedTagDelete(field, { surface: 'inline' });
    if (!cleared.ok) {
      opened = await this.openLookupPopup(field);
      if (!opened.ok) return opened;
      cleared = await this._clickLookupSelectedTagDelete(field, { surface: 'popup' });
    }
    let finalizer = { ok: true, skipped: 'inline-clear-or-commit-disabled' };
    if (cleared.ok && commit && opened.ok && !opened.skipped) finalizer = await this._finalizeLookupPopup(field, 'apply');
    await this.page.waitForTimeout(700);
    const after = await this.channel.eval(`
      (() => {
        const a = window.Xrm?.Page?.getAttribute(${JSON.stringify(field)});
        if (!a) return { ok:false, reason:'no-attribute', field:${JSON.stringify(field)} };
        return { ok:true, field:${JSON.stringify(field)}, type:a.getAttributeType?.(), value:a.getValue?.() };
      })()
    `).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    const dirtyCleanup = settleDirty
      ? await this.settleDirtyForm({ action: 'discard', reason: `after lookup clear ${field}` })
      : { ok: true, skipped: 'settleDirty-disabled' };
    const isBlank = after?.value == null || (Array.isArray(after.value) && after.value.length === 0);
    return { ok: cleared.ok && finalizer.ok && isBlank, field, opened, cleared, finalizer, after, dirtyCleanup };
  }

  async _clickLookupSelectedTagDelete(field, { surface = 'inline' } = {}) {
    return this.page.evaluate(({ fieldName, surfaceName }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`);
      root?.scrollIntoView({ block: 'center', inline: 'nearest' });
      const scope = surfaceName === 'popup'
        ? document.querySelector(`[data-id*="LookupResultsPopup_${fieldName}"]`) || document
        : root || document;
      const del = [...scope.querySelectorAll(`[data-id*="_selected_tag_delete"],button,[role="button"]`)]
        .filter(visible)
        .find((e) => /delete|remove|clear|cancel/i.test(`${e.getAttribute('data-id') || ''} ${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`));
      if (!del) return { ok: false, reason: 'selected-tag-delete-not-found', field: fieldName, surface: surfaceName };
      del.scrollIntoView({ block: 'center', inline: 'nearest' });
      del.click();
      return { ok: true, surface: surfaceName, clicked: del.getAttribute('aria-label') || del.getAttribute('data-id') || del.textContent };
    }, { fieldName: field, surfaceName: surface });
  }

  /**
   * Exercise the lookup popup's New command and then close/discard the create
   * surface. This validates the route without committing any record.
   * @param {string} field
   */
  async openLookupNewRecord(field) {
    await this.closeLookupPopups();
    const opened = await this.openLookupPopup(field);
    if (!opened.ok) return opened;
    const before = await this._readNavigationState();
    let clicked = await this._clickLookupPopupButton(field, /new|add\s*new|addnew/i);
    let reveal = null;
    if (!clicked.ok) {
      reveal = await this._revealLookupPopupCommandPanel(field);
      clicked = await this._clickLookupPopupButton(field, /new|add\s*new|addnew/i);
    }
    if (!clicked.ok) return { ok: false, field, opened, clicked };
    const createSurface = await this._waitForLookupCreateSurface(before, 12_000);
    const closed = await this._closeCreateSurface(before);
    return { ok: createSurface.ok && closed.ok, field, opened, reveal, clicked, createSurface, closed };
  }

  /**
   * Exercise the lookup popup's Change View command. If a view menu opens,
   * select the first visible view option (or one matching viewMatch).
   * @param {string} field
   * @param {string|RegExp|null} [viewMatch]
   * @param {{ recordFilterMatch?: string|RegExp|null, action?: 'apply'|'cancel' }} [opts]
   */
  async changeLookupView(field, viewMatch = null, opts = {}) {
    const action = opts.action ?? 'apply';
    await this.handleUnsavedChanges('discard');
    await this.closeLookupPopups();
    const opened = await this.openLookupPopup(field);
    if (!opened.ok) return opened;
    let selectedFilter = { ok: true, skipped: 'no-record-filter-requested' };
    if (opts.recordFilterMatch) {
      const scopeMenu = await this._openLookupRecordScopeMenu();
      await this.page.waitForTimeout(600);
      selectedFilter = await this._selectLookupViewMenuItem(opts.recordFilterMatch, { kind: 'record-filter' });
      selectedFilter.scopeMenu = scopeMenu;
    }
    let clicked = await this._clickLookupPopupButton(field, /change\s*view|changeview/i);
    let reveal = null;
    if (!clicked.ok) {
      reveal = await this._revealLookupPopupCommandPanel(field);
      clicked = await this._clickLookupPopupButton(field, /change\s*view|changeview/i);
    }
    if (!clicked.ok) return { ok: false, field, opened, reveal, clicked };
    await this.page.waitForTimeout(800);
    const selected = await this._selectLookupViewMenuItem(viewMatch, { kind: 'view' });
    await this.page.waitForTimeout(1200);
    const finalizer = await this._finalizeLookupPopup(field, action);
    await this.page.waitForTimeout(700);
    const after = await this.inspectLookup(field).catch((e) => ({ ok: false, error: String(e?.message || e) }));
    if (!finalizer.ok) await this.closeLookupPopups();
    const dirtyCleanup = await this.settleDirtyForm({ action: 'discard', reason: `after lookup view ${field}` });
    const filterOk = selectedFilter.ok || selectedFilter.scopeMenu?.reason === 'record-scope-toggle-not-found';
    return { ok: selected.ok && filterOk && finalizer.ok, field, opened, reveal, clicked, selectedFilter, selected, action, finalizer, after, dirtyCleanup };
  }

  async _selectLookupViewMenuItem(matchSource, { kind = 'view' } = {}) {
    return this.page.evaluate(({ matchSource, kindName }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const re = matchSource ? new RegExp(matchSource, 'i') : null;
      const commandNoise = /^(new|change view|save|cancel|search|create a new record|no records found\.?)$/i;
      const viewHint = /view|active|inactive|all|account|customer|asset|lookup|recent|default|records/i;
      const filterHint = /only my records|my records|all records/i;

      const candidates = [...document.querySelectorAll('[role="menuitem"],[role="option"],[role="treeitem"],button,[role="button"],li,[data-id*="View"],[data-id*="view"]')]
        .filter(visible)
        .map((e) => ({
          el: e,
          role: e.getAttribute('role'),
          dataId: e.getAttribute('data-id'),
          aria: e.getAttribute('aria-label'),
          text: norm(e.textContent),
          title: e.getAttribute('title'),
        }))
        .filter((c) => {
          const label = norm(`${c.aria || ''} ${c.title || ''} ${c.text || ''}`);
          if (!label || commandNoise.test(label)) return false;
          if (/search records for/i.test(label) || /LookupResultsDropdown_.*_search/i.test(c.dataId || '')) return false;
          if (kindName === 'view' && /scopeToggleButton/i.test(c.dataId || '')) return false;
          if (/Lookup results|Press the left or right arrow|Create a new record/i.test(label)) return false;
          if (kindName === 'record-filter') return filterHint.test(label) || re?.test(label);
          return viewHint.test(label) || re?.test(label) || /view/i.test(c.dataId || '');
        });
      const chosen = (re ? candidates.find((c) => re.test(`${c.aria || ''} ${c.text || ''}`)) : null) || candidates[0];
      if (!chosen && kindName === 'view') return { ok: true, skipped: 'no-view-options-exposed', candidates: [] };
      if (!chosen) return { ok: false, reason: 'view-option-not-found', candidates: candidates.slice(0, 20).map(({ el, ...c }) => c) };
      chosen.el.scrollIntoView({ block: 'center', inline: 'nearest' });
      chosen.el.click();
      return { ok: true, picked: { role: chosen.role, dataId: chosen.dataId, aria: chosen.aria, text: chosen.text.slice(0, 160) }, candidates: candidates.slice(0, 20).map(({ el, ...c }) => c) };
    }, { matchSource: matchSource instanceof RegExp ? matchSource.source : (matchSource ? String(matchSource) : null), kindName: kind });
  }

  async closeLookupPopups() {
    await this._clearDocumentSelection();
    await this.page.keyboard.press('Escape').catch(() => {});
    await this.page.waitForTimeout(300);
    await this.page.locator('[data-id*="LookupResultsPopup"][data-id$="_cancel"], [data-id*="LookupResultsPopup"] button[aria-label="Cancel"], [data-id*="LookupResultsPopup"] [role="button"][aria-label="Cancel"]')
      .first()
      .click({ force: true, timeout: 1000 })
      .catch(() => {});
    await this.page.waitForTimeout(300);
    return { ok: true };
  }

  async handleUnsavedChanges(action = 'discard') {
    const match = action === 'keep' ? /keep editing/i : /discard changes|discard/i;
    let clicked = await this.page.locator('[role="dialog"] button, [role="dialog"] [role="button"], [role="alertdialog"] button, [role="alertdialog"] [role="button"]')
      .filter({ hasText: match })
      .first()
      .click({ force: true, timeout: 1500 })
      .then(() => ({ ok: true, action }))
      .catch(() => ({ ok: true, skipped: 'no-unsaved-dialog' }));
    if (clicked.skipped && action === 'discard') {
      clicked = await this.page.locator('[data-id="quickCreateDiscard"], button[aria-label="Discard"], [role="button"][aria-label="Discard"]')
        .first()
        .click({ force: true, timeout: 1500 })
        .then(() => ({ ok: true, action, route: 'quickCreateDiscard' }))
        .catch(() => clicked);
      if (clicked.route === 'quickCreateDiscard') {
        await this.page.waitForTimeout(500);
        await this.page.locator('[role="dialog"] button, [role="dialog"] [role="button"], [role="alertdialog"] button, [role="alertdialog"] [role="button"]')
          .filter({ hasText: /discard changes|discard/i })
          .first()
          .click({ force: true, timeout: 2000 })
          .catch(() => {});
      }
    }
    await this.page.waitForTimeout(400);
    await this._clearDocumentSelection();
    return clicked;
  }

  async _openLookupRecordScopeMenu() {
    return this.page.evaluate(() => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const toggle = [...document.querySelectorAll('[data-id$="scopeToggleButton"],[role="button"],button,a')]
        .filter(visible)
        .find((e) => /recent records|all records|my records|only my records/i.test(norm(`${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`)));
      if (!toggle) return { ok: false, reason: 'record-scope-toggle-not-found' };
      toggle.scrollIntoView({ block: 'center', inline: 'nearest' });
      toggle.click();
      return { ok: true, clicked: norm(toggle.getAttribute('aria-label') || toggle.textContent), dataId: toggle.getAttribute('data-id') };
    });
  }

  async settleDirtyForm({ action = 'discard', reason = 'lookup cleanup' } = {}) {
    const before = await this._readNavigationState().catch((e) => ({ ok: false, error: String(e?.message || e) }));
    const dialog = await this.handleUnsavedChanges(action);
    const after = await this._readNavigationState().catch((e) => ({ ok: false, error: String(e?.message || e) }));
    return { ok: true, reason, action, before, dialog, after };
  }

  async _finalizeLookupPopup(field, action) {
    if (action === 'cancel') {
      return this._clickLookupPopupButton(field, /cancel|close/i);
    }
    return this._clickLookupPopupButton(field, /save|apply|tick|done|ok/i);
  }

  async _clickLookupPopupButton(field, match) {
    return this.page.evaluate(({ fieldName, matchSource }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const re = new RegExp(matchSource, 'i');
      const popupSelector = `[data-id*="LookupResultsPopup_${fieldName}"]`;
      const commands = [...document.querySelectorAll(`${popupSelector} button,${popupSelector} [role="button"],${popupSelector} [data-id],${popupSelector} span,${popupSelector} div,button,[role="button"]`)]
        .filter(visible)
        .map((e) => ({
          el: e,
          dataId: e.getAttribute('data-id') || '',
          ancestorDataId: e.closest(`[data-id*="LookupResultsPopup_${fieldName}"]`)?.getAttribute('data-id') || '',
          aria: e.getAttribute('aria-label') || '',
          role: e.getAttribute('role') || '',
          tag: e.tagName || '',
          text: (e.textContent || '').replace(/\s+/g, ' ').trim(),
        }))
        .filter(({ dataId, ancestorDataId }) => dataId.includes(`LookupResultsPopup_${fieldName}`) || ancestorDataId.includes(`LookupResultsPopup_${fieldName}`));
      const ranked = commands
        .filter((c) => re.test(`${c.dataId} ${c.aria} ${c.text.length < 80 ? c.text : ''}`))
        .sort((a, b) => {
          const aExact = re.test(`${a.aria} ${a.text}`) && a.text.length < 40;
          const bExact = re.test(`${b.aria} ${b.text}`) && b.text.length < 40;
          return Number(bExact) - Number(aExact)
            || Number(/button/i.test(b.role) || /BUTTON/i.test(b.tag)) - Number(/button/i.test(a.role) || /BUTTON/i.test(a.tag))
            || a.text.length - b.text.length;
        });
      const button = ranked[0];
      if (!button) {
        const textClick = clickPopupText(fieldName, matchSource);
        if (textClick.ok) return textClick;
        const fallback = commands.find((c) => re.test(c.text));
        if (fallback) {
          const r = fallback.el.getBoundingClientRect();
          const wantsChangeView = /change/i.test(matchSource);
          const wantsNew = /new|add/i.test(matchSource);
          const x = wantsChangeView ? r.right - 24 : wantsNew ? r.right - 108 : r.x + r.width / 2;
          const y = r.bottom - 12;
          const target = document.elementFromPoint(x, y) || fallback.el;
          target.click();
          return { ok: true, clicked: fallback.text, command: { dataId: fallback.dataId, aria: fallback.aria, role: fallback.role, text: fallback.text, route: 'text-position-fallback' } };
        }
        return { ok: false, reason: 'lookup-popup-command-not-found', field: fieldName, match: matchSource, commands: commands.slice(0, 30).map(({ el, ...c }) => c) };
      }
      button.el.scrollIntoView({ block: 'center', inline: 'nearest' });
      button.el.click();
      return { ok: true, clicked: button.aria || button.dataId || button.text, command: { dataId: button.dataId, aria: button.aria, role: button.role, text: button.text } };

      function clickPopupText(field, source) {
        const popup = document.querySelector(`[data-id*="LookupResultsPopup_${field}"]`);
        if (!popup) return { ok: false, reason: 'popup-not-found' };
        const textRe = new RegExp(source, 'i');
        const walker = document.createTreeWalker(popup, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const text = node.nodeValue || '';
          const match = text.match(textRe);
          if (match?.[0]) {
            const start = match.index || 0;
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, start + match[0].length);
            const rect = [...range.getClientRects()].find((r) => r.width > 2 && r.height > 2);
            range.detach?.();
            if (rect) {
              const x = rect.x + rect.width / 2;
              const y = rect.y + rect.height / 2;
              const target = document.elementFromPoint(x, y);
              target?.click?.();
              return { ok: true, clicked: match[0], command: { route: 'text-range-fallback', text: match[0] } };
            }
          }
          node = walker.nextNode();
        }
        return { ok: false, reason: 'text-command-not-found' };
      }
    }, { fieldName: field, matchSource: match instanceof RegExp ? match.source : String(match) });
  }

  async _revealLookupPopupCommandPanel(field) {
    const searchBox = this.page.locator(`[data-id*="LookupResultsPopup_${field}_textInputBox"], [data-id*="LookupResultsPopup_${field}"][role="searchbox"]`).first();
    const visible = await searchBox.isVisible({ timeout: 1000 }).catch(() => false);
    if (!visible) return { ok: false, reason: 'lookup-searchbox-not-visible', field };
    await searchBox.click({ force: true });
    await this._fillLocator(searchBox, '__lookup_command_probe__');
    await this.page.keyboard.press('Enter').catch(() => {});
    await this.page.locator(`[data-id*="LookupResultsPopup_${field}_search"]`).first().click({ force: true, timeout: 1000 }).catch(() => {});
    await this.page.waitForTimeout(1500);
    return { ok: true, field, route: 'search-no-results' };
  }

  async _waitForLookupCreateSurface(before, timeoutMs) {
    const started = Date.now();
    let state = null;
    while (Date.now() - started < timeoutMs) {
      state = await this._readNavigationState().catch(() => null);
      if (state?.entity && (state.entity !== before.entity || state.id !== before.id || state.isCreate)) {
        return { ok: true, state, elapsedMs: Date.now() - started };
      }
      if (state?.hasDialog || state?.hasQuickCreateDiscard) return { ok: true, state, elapsedMs: Date.now() - started };
      await this.page.waitForTimeout(500);
    }
    return { ok: false, reason: 'create-surface-timeout', state };
  }

  async _closeCreateSurface(before) {
    const discard = await this.clickCommand(/quickCreateDiscard|Discard/).catch((e) => ({ ok: false, reason: String(e?.message || e) }));
    await this.page.waitForTimeout(800);
    await this.page.locator('[role="dialog"] button, [role="dialog"] [role="button"], [role="alertdialog"] button, [role="alertdialog"] [role="button"]')
      .filter({ hasText: /discard|close/i })
      .first()
      .click({ force: true, timeout: 2000 })
      .catch(() => {});
    let restored = await this._waitForOriginalState(before, 8_000);
    let back = { ok: true, skipped: 'not-needed' };
    if (!restored.ok) {
      back = await this.page.locator('[aria-label="Back"]').first().click({ force: true, timeout: 3000 })
        .then(() => ({ ok: true }))
        .catch((e) => ({ ok: false, reason: String(e?.message || e) }));
      await this.page.waitForTimeout(700);
      await this.page.locator('[role="dialog"] button, [role="dialog"] [role="button"], [role="alertdialog"] button, [role="alertdialog"] [role="button"]')
        .filter({ hasText: /discard/i })
        .first()
        .click({ force: true, timeout: 2000 })
        .catch(() => {});
      restored = await this._waitForOriginalState(before, 8_000);
    }
    return { ok: restored.ok, discard, back, restored };
  }

  async _waitForOriginalState(before, timeoutMs) {
    const started = Date.now();
    let state = null;
    while (Date.now() - started < timeoutMs) {
      state = await this._readNavigationState().catch(() => null);
      if (state?.entity === before.entity && state?.id === before.id) return { ok: true, state };
      await this.page.waitForTimeout(500);
    }
    return { ok: false, state, before };
  }

  async _readNavigationState() {
    return this.channel.eval(`
      (() => {
        const entity = window.Xrm?.Page?.data?.entity;
        const id = (entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase();
        return {
          title: document.title,
          entity: entity?.getEntityName?.() || null,
          id,
          isCreate: !!entity && !id,
          dirty: entity?.getIsDirty?.() ?? null,
          hasDialog: !!document.querySelector('[role="dialog"],[role="alertdialog"]'),
          hasQuickCreateDiscard: !!document.querySelector('[data-id="quickCreateDiscard"],button[aria-label="Discard"],[role="button"][aria-label="Discard"]'),
        };
      })()
    `);
  }

  async _typeInlineLookupSearch(field, searchText) {
    const clicked = await this.page.evaluate((fieldName) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
      if (!root) return { ok: false, reason: 'field-container-not-found', field: fieldName };
      root.scrollIntoView({ block: 'center', inline: 'nearest' });
      const input = [...root.querySelectorAll(`[data-id*="LookupResultsDropdown_${fieldName}_InputSearch"],[data-id*="LookupResultsDropdown_${fieldName}_textInputBox"],input,[role="combobox"],[role="searchbox"]`)]
        .filter(visible)
        .find(Boolean);
      const target = input || root;
      const box = target.getBoundingClientRect();
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, pointerType: 'touch' }));
      target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, pointerType: 'touch' }));
      target.click();
      target.focus?.();
      return { ok: true, field: fieldName, clicked: target.getAttribute('data-id') || target.getAttribute('aria-label') || target.tagName };
    }, field);
    if (!clicked.ok) return clicked;
    await this._clearFocusedEditable();
    await this.page.keyboard.type(String(searchText), { delay: 50 });
    await this.page.waitForTimeout(2000);
    const popupVisible = await this.page.locator(`[data-id*="LookupResultsPopup_${field}"]`).first().isVisible({ timeout: 3000 }).catch(() => false);
    return { ok: popupVisible, clicked, field, reason: popupVisible ? undefined : 'lookup-popup-not-visible-after-inline-type' };
  }

  async _visibleLookupTarget(field, kind) {
    return this.page.evaluate(({ fieldName, kindName }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const root = document.querySelector(`[data-id="${fieldName}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${fieldName}"]`);
      root?.scrollIntoView({ block: 'center', inline: 'nearest' });
      const candidates = kindName === 'search'
        ? [...document.querySelectorAll(`[data-id*="LookupResultsDropdown_${fieldName}_search"],[aria-label*="Search records for" i]`)]
          .filter((e) => (e.getAttribute('data-id') || '').includes(`_${fieldName}_`) || (e.getAttribute('aria-label') || '').toLowerCase().includes(fieldName.toLowerCase()))
        : [root].filter(Boolean);
      const el = candidates.filter(visible)[0];
      if (!el) return { ok: false, reason: `${kindName}-target-not-visible`, field: fieldName };
      const r = el.getBoundingClientRect();
      const x = kindName === 'root'
        ? Math.round(Math.max(r.x + 8, r.right - 24))
        : Math.round(r.x + r.width / 2);
      return {
        ok: true,
        field: fieldName,
        kind: kindName,
        dataId: el.getAttribute('data-id'),
        aria: el.getAttribute('aria-label'),
        x,
        y: Math.round(r.y + r.height / 2),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      };
    }, { fieldName: field, kindName: kind });
  }

  async _fillLocator(locator, value) {
    await locator.fill(String(value), { timeout: 3000 }).catch(async () => {
      await locator.evaluate((el, text) => {
        el.focus?.();
        if ('value' in el) {
          el.value = text;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, String(value));
    });
  }

  async _clearFocusedEditable() {
    await this.page.evaluate(() => {
      const active = document.activeElement;
      window.getSelection?.()?.removeAllRanges?.();
      if (!active) return;
      if ('value' in active) {
        active.value = '';
        active.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
        active.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (active.isContentEditable) {
        active.textContent = '';
        active.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }));
      }
    }).catch(() => {});
  }

  async _clearDocumentSelection() {
    await this.page.evaluate(() => window.getSelection?.()?.removeAllRanges?.()).catch(() => {});
  }

  // --- Form command bar (UI save / discard) --------------------------------

  /**
   * Click a form command by data-id or aria-label via real touch. Returns { ok }.
   * @param {string|RegExp} match
   */
  async clickCommand(match) {
    const btn = await this.page.evaluate((m) => {
      const re = new RegExp(m, 'i');
      const b = [...document.querySelectorAll('button,[role="button"],[role="menuitem"]')].find((x) => {
        if (!re.test(x.getAttribute('data-id') || '') && !re.test(x.getAttribute('aria-label') || '')) {
          return false;
        }
        const r = x.getBoundingClientRect();
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        if (!(r.width > 2 && r.height > 2 && cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight)) {
          return false;
        }
        const hit = document.elementFromPoint(cx, cy);
        return hit === x || x.contains(hit);
      });
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2), label: (b.getAttribute('aria-label') || b.getAttribute('data-id') || '').trim().slice(0, 40) };
    }, match instanceof RegExp ? match.source : String(match));
    if (!btn) return { ok: false, reason: 'command-not-found', match: String(match) };
    await this._touch(btn.cx, btn.cy);
    try {
      await this.page.waitForTimeout(800);
      return { ok: true, clicked: btn.label };
    } catch (error) {
      if (/Target page, context or browser has been closed/i.test(String(error?.message || error))) {
        return { ok: true, clicked: btn.label, pageClosed: true };
      }
      throw error;
    }
  }

  /**
   * Save the form via the UI Save button (not Xrm). Any follow-up confirm dialog
   * (e.g. duplicate detection) is left for the caller / FsmDialog to handle.
   */
  async save() {
    let saved = await this.clickCommand(/quickCreateSave|SaveButton|^Save$/);
    if (saved.ok) return saved;
    const opened = await this.clickCommand(/^Actions$/);
    if (!opened.ok) return saved;
    saved = await this.clickCommand(/^Save$/);
    return saved.ok ? { ...saved, opened } : saved;
  }

  /**
   * Discard form changes via the UI Discard button (not Xrm). This raises an
   * "Unsaved changes" confirm dialog ("Discard changes" / "Keep editing"); by
   * default we confirm it. Pass { confirm:false } to keep editing instead.
   * @param {{ confirm?: boolean }} [opts]
   */
  async discard({ confirm = true } = {}) {
    const cmd = await this.clickCommand(/quickCreateDiscard/);
    if (!cmd.ok) return cmd;
    await this.page.waitForTimeout(700);
    // Confirm/deny the unsaved-changes dialog if it appeared.
    const dlg = await this.clickCommand(confirm ? /Discard changes/ : /Keep editing/);
    return { ok: true, discarded: confirm && dlg.ok, dialogHandled: dlg.ok };
  }
}
