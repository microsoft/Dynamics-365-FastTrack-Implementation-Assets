// service-view-control.mjs — customer-facing helpers for the Field Service
// Work Order Service / Service View Control on mobile forms.

export const SERVICE_VIEW_CONTROL = {
  controlName: 'FsWorkOrderServicesGrid',
  dataSetRoot: 'dataSetRoot_FsWorkOrderServicesGrid',
  entityName: 'msdyn_workorderservice',
  idField: 'msdyn_workorderserviceid',
};

export async function readServiceViewControlState(page, options = {}) {
  const control = { ...SERVICE_VIEW_CONTROL, ...options };
  const recordState = await readServiceRecordState(page, {
    entityName: control.entityName,
    idField: control.idField,
    recordId: options.recordId,
    serviceName: options.serviceName,
  });
  const dom = await page.evaluate(({ def, record }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const rect = (e) => {
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      document.querySelector('[data-id="tabpanel-fstab_service"]') ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root) return { ok: false, reason: 'control-root-not-found', controlName: def.controlName, record };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });

    const rows = readRows(root, def, record);
    return {
      ok: true,
      controlName: def.controlName,
      root: { dataId: root.getAttribute('data-id'), rect: rect(root) },
      rows,
      targetRow: findTargetRow(rows, record, def),
      recordState: record,
    };

    function readRows(scope, defn, rowRecord) {
      const rowSelector = 'a[data-id*="-ListItemContent_"],[data-id*="-ListItem_"],[role="row"],[role="button"][aria-label],div,span,[aria-label]';
      return [...scope.querySelectorAll(rowSelector)]
        .filter(visible)
        .map((row) => {
          const rowText = norm(row.getAttribute('aria-label') || row.innerText || row.textContent);
          const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), rowText].filter(Boolean).join(' ');
          if (!rowText || rowText === defn.tabLabel || /^new work order/i.test(rowText) || /^select all$/i.test(rowText)) return null;
          if (rowText.length > 280 && /\b(SERVICE TASKS|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText)) return null;
          if (/MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands|page \d+|ascending order|descending order/i.test(hay)) return null;
          if (!/FSMTEST|Estimated|Used|Service|Duration|Unit|\b\d+(?:\.\d+)?\b|hour|minute|min/i.test(rowText)) return null;
          const targetSearch = findServiceRowTargets(scope, row);
          return {
            text: rowText.slice(0, 280),
            aria: row.getAttribute('aria-label'),
            dataId: row.getAttribute('data-id'),
            rect: rect(row),
            lineStatus: readLineStatus(rowText),
            durationText: readDurationText(rowText),
            circleTarget: targetSearch.circleTarget,
            expandTarget: targetSearch.expandTarget,
            durationTarget: targetSearch.durationTarget,
            candidateControls: targetSearch.candidateControls,
            matchScore: scoreRowMatch(row, rowText, rowRecord, defn),
          };
        })
        .filter(Boolean)
        .filter((row, ix, arr) => arr.findIndex((r) => `${r.dataId}|${r.aria}|${r.text}` === `${row.dataId}|${row.aria}|${row.text}`) === ix)
        .slice(0, 35);
    }

    function findServiceRowTargets(scope, row) {
      const rr = row.getBoundingClientRect();
      const rowY = rr.top + rr.height / 2;
      const rootRect = scope.getBoundingClientRect();
      const candidates = [...scope.querySelectorAll('button,[role="button"],[role="checkbox"],input,svg,span,div')]
        .filter(visible)
        .map((e) => {
          const r = e.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (Math.abs(cy - rowY) > 52 || cx < rootRect.left - 5 || cx > rootRect.right + 5) return null;
          const label = norm(e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent);
          const dataId = e.getAttribute('data-id') || '';
          const role = e.getAttribute('role');
          const text = `${label} ${dataId} ${role || ''}`;
          return {
            x: Math.round(cx),
            y: Math.round(cy),
            label,
            dataId,
            role,
            tag: e.tagName,
            rect: rect(e),
            isCircle: cx <= rr.left + 60 || /CC_CheckboxComponent|circle|mark|status/i.test(text),
            isExpand: /chevron|expand|collapse|CC_Chevron/i.test(text) || cx >= rr.right - 60,
            isDuration: /duration|time|hour|minute|min|combobox|dropdown|chevron|expand/i.test(text) && cx > rr.left + 60 && cx < rr.right - 20,
          };
        })
        .filter(Boolean)
        .filter((item, ix, arr) => arr.findIndex((x) => `${x.x}|${x.y}|${x.label}|${x.dataId}` === `${item.x}|${item.y}|${item.label}|${item.dataId}`) === ix);

      const circleTarget = candidates
        .filter((c) => c.isCircle)
        .sort((a, b) => (a.x - b.x) || Math.abs(a.y - rowY) - Math.abs(b.y - rowY))[0] ||
        { route: 'service-circle-coordinate-fallback', x: Math.round(rootRect.left + 24), y: Math.round(rowY), label: '', rect: { x: Math.round(rootRect.left), y: Math.round(rowY - 16), w: 48, h: 32 } };
      const expandTarget = candidates.filter((c) => c.isExpand).sort((a, b) => b.x - a.x)[0] || null;
      const durationTarget =
        candidates.filter((c) => c.isDuration && !c.isExpand && !c.isCircle).sort((a, b) => b.x - a.x)[0] ||
        candidates.filter((c) => c.isDuration && !c.isCircle).sort((a, b) => b.x - a.x)[0] ||
        null;
      return {
        circleTarget: circleTarget ? { ...circleTarget, route: circleTarget.route || 'service-circle-element' } : null,
        expandTarget: expandTarget ? { ...expandTarget, route: 'service-row-expand-element' } : null,
        durationTarget: durationTarget ? { ...durationTarget, route: 'service-duration-expanded-element' } : null,
        candidateControls: candidates
          .filter((c) => c.isCircle || c.isExpand || c.isDuration || /duration|time|used|estimated/i.test(`${c.label} ${c.dataId}`))
          .slice(0, 25),
      };
    }

    function findTargetRow(rows, record, defn) {
      const scored = rows
        .filter((r) => r.matchScore > 0)
        .sort((a, b) => b.matchScore - a.matchScore);
      if (scored[0]) return scored[0];
      if (record?.name || defn.serviceName) return null;
      return rows.find((r) => r.circleTarget) || rows[0] || null;
    }

    function scoreRowMatch(row, text, record, defn) {
      const hay = text.toLowerCase();
      const wanted = String(record?.name || defn.serviceName || '').toLowerCase();
      if (!wanted || !hay.includes(wanted)) return 0;
      const h = row.getBoundingClientRect().height;
      const hasLineStatus = /\b(estimated|used)\s*\(/i.test(text);
      const hasDuration = /\bduration\b|\b\d+\s*(?:hour|hr|minute|min)/i.test(text);
      const isControlOnly = row.getAttribute('data-id') === 'CC_CheckboxComponent' || /CC_Chevron/i.test(row.getAttribute('data-id') || '');
      return 1000 + (hasLineStatus ? 200 : 0) + (hasDuration ? 120 : 0) + (h <= 90 ? 100 : 0) - Math.max(0, h - 90) - (isControlOnly ? 200 : 0);
    }

    function readLineStatus(text) {
      if (/\bused\b/i.test(text)) return 'used';
      if (/\bestimated\b/i.test(text)) return 'estimated';
      return null;
    }

    function readDurationText(text) {
      const duration = String(text || '').match(/\b(?:duration)?\s*(\d+(?:\.\d+)?)\s*(hour|hours|hr|hrs|minute|minutes|min|mins)\b/i);
      if (!duration) return null;
      const value = Number(duration[1]);
      const unit = duration[2].toLowerCase();
      return /hour|hr/.test(unit) ? value * 60 : value;
    }
  }, { def: control, record: recordState });

  if (!dom.ok) return { ...dom, recordState };
  return { ...dom, recordState };
}

export async function toggleServiceUsageByCircle(page, options = {}) {
  let before = await readServiceViewControlState(page, options);
  if (!before.ok) return { ok: false, reason: 'read-before-failed', before };
  const target = before.targetRow?.circleTarget;
  if (!target) return { ok: false, reason: 'service-circle-target-not-found', before };

  await touchPagePoint(page, target.x, target.y);
  await page.waitForTimeout(options.settleMs ?? 1200);

  const timeoutMs = options.timeoutMs ?? 30000;
  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readServiceViewControlState(page, options);
    if (serviceUsageChanged(before, after)) {
      return { ok: true, before, after, target, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(1000);
  }
  return { ok: false, reason: 'service-circle-toggle-not-observed', before, after, target, elapsedMs: Date.now() - started };
}

export async function changeServiceDurationFromExpandedDetails(page, options = {}) {
  let before = await readServiceViewControlState(page, options);
  if (!before.ok) return { ok: false, reason: 'read-before-failed', before };
  let checkedBeforeDuration = null;
  if (!isServiceCheckedForUsage(before)) {
    checkedBeforeDuration = await toggleServiceUsageByCircle(page, options);
    if (!checkedBeforeDuration.ok) {
      return { ok: false, reason: 'service-check-before-duration-failed', before, checkedBeforeDuration };
    }
    before = checkedBeforeDuration.after || await readServiceViewControlState(page, options);
  }
  if (!findDurationEditRow(before) && before.targetRow?.expandTarget) {
    await clickPagePoint(page, before.targetRow.expandTarget.x, before.targetRow.expandTarget.y);
    await page.waitForTimeout(1000);
    before = await readServiceViewControlState(page, options);
  }
  const durationRow = findDurationEditRow(before);
  const durationTarget = (durationRow?.expandTarget && /^duration\b|duration picker/i.test(durationRow?.text || '')
    ? durationRow.expandTarget
    : durationRow?.durationTarget) || durationRow?.durationTarget;
  if (!durationTarget) return { ok: false, reason: 'duration-expanded-target-not-found', before, durationRow };

  await clickPagePoint(page, durationTarget.x, durationTarget.y);
  await page.waitForTimeout(700);
  const option = await readDurationOptions(page, before.recordState?.duration);
  if (!option.ok) return { ok: false, reason: 'duration-option-not-found', before, durationRow, durationTarget, option };

  await clickPagePoint(page, option.x, option.y);
  const after = await waitForServiceDurationChange(page, options, before.recordState?.duration, options.timeoutMs ?? 30000);
  return {
    ok: after.ok,
    before,
    checkedBeforeDuration,
    durationRow,
    durationTarget,
    option,
    after,
  };
}

function findDurationEditRow(state) {
  const rows = state?.rows || [];
  const picker = rows
    .filter((r) => r.durationTarget && (/combobox/i.test(r.durationTarget.role || '') || /input/i.test(r.durationTarget.tag || '') || /duration picker/i.test(`${r.text || ''} ${r.durationTarget.label || ''}`)))
    .sort((a, b) => (b.rect?.y || 0) - (a.rect?.y || 0))[0];
  if (picker) return picker;
  const expanded = rows
    .filter((r) => r.durationTarget && /^duration\b/i.test(r.text || ''))
    .sort((a, b) => (b.rect?.y || 0) - (a.rect?.y || 0))[0];
  if (expanded) return expanded;
  const exact = rows
    .filter((r) => r.durationTarget && (r.durationText != null || /\bduration\b/i.test(r.text || '')))
    .sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0))[0];
  if (exact) return exact;
  return state?.targetRow?.durationTarget ? state.targetRow : null;
}

function serviceUsageChanged(before, after) {
  if (!after?.ok) return false;
  if (before.targetRow?.lineStatus && after.targetRow?.lineStatus && before.targetRow.lineStatus !== after.targetRow.lineStatus) return true;
  const b = before.recordState;
  const a = after.recordState;
  if (b?.ok && a?.ok) {
    if (b.lineStatus != null && a.lineStatus != null && Number(b.lineStatus) !== Number(a.lineStatus)) return true;
    if (b.statuscode != null && a.statuscode != null && Number(b.statuscode) !== Number(a.statuscode)) return true;
  }
  return false;
}

function isServiceCheckedForUsage(state) {
  if (!state?.ok) return false;
  if (findDurationEditRow(state)) return true;
  return String(state.targetRow?.lineStatus || '').toLowerCase() === 'used';
}

async function readDurationOptions(page, currentMinutes = null) {
  return page.evaluate((current) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const parseMinutes = (label) => {
      const m = String(label || '').match(/\b(\d+(?:\.\d+)?)\s*(hour|hours|hr|hrs|minute|minutes|min|mins)\b/i);
      if (!m) return null;
      const value = Number(m[1]);
      if (!Number.isFinite(value)) return null;
      return /hour|hr/i.test(m[2]) ? value * 60 : value;
    };
    const candidates = [...document.querySelectorAll('[role="option"],[role="menuitem"],button,[role="button"],div,span')]
      .filter(visible)
      .map((e) => {
        const label = norm(e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent);
        const minutes = parseMinutes(label);
        if (!minutes || minutes <= 0 || minutes > 480) return null;
        const r = e.getBoundingClientRect();
        const inDropdown =
          e.closest('[role="listbox"],[role="menu"],[data-id*="dropdown"],[data-id*="flyout"],[data-id*="Duration"],[class*="dropdown"],[class*="flyout"]') ||
          r.top > 80;
        if (!inDropdown) return null;
        return {
          label,
          minutes,
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          score: (minutes === 60 ? 100 : minutes === 30 ? 90 : minutes === 15 ? 80 : 50) - (minutes === Number(current) ? 40 : 0),
        };
      })
      .filter(Boolean)
      .filter((item, ix, arr) => arr.findIndex((x) => x.label === item.label && x.minutes === item.minutes) === ix)
      .sort((a, b) => b.score - a.score);
    const pick = candidates.find((c) => c.minutes !== Number(current)) || candidates[0];
    if (!pick) return { ok: false, currentMinutes: current, options: candidates };
    return { ok: true, ...pick, options: candidates.slice(0, 20) };
  }, currentMinutes);
}

async function waitForServiceDurationChange(page, options, baseline, timeoutMs) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    await page.waitForTimeout(1000);
    state = await readServiceViewControlState(page, options);
    const duration = Number(state?.recordState?.duration);
    if (Number.isFinite(duration) && Number.isFinite(Number(baseline)) && duration !== Number(baseline)) {
      return { ok: true, state, elapsedMs: Date.now() - started };
    }
    if (state?.targetRow?.durationText != null && state.targetRow.durationText !== baseline) {
      return { ok: true, state, elapsedMs: Date.now() - started };
    }
  }
  return { ok: false, state, baseline, elapsedMs: Date.now() - started };
}

async function readServiceRecordState(page, { entityName, idField, recordId, serviceName }) {
  return page.evaluate(async ({ entity, idColumn, id, name }) => {
    const cleanId = normalizeGuidInPage(id);
    const selects = [
      `${idColumn},msdyn_name,msdyn_duration,msdyn_linestatus,statecode,statuscode,_msdyn_service_value`,
      `${idColumn},msdyn_name,msdyn_duration,statecode,statuscode,_msdyn_service_value`,
    ];
    const errors = [];
    for (const select of selects) {
      try {
        let row = null;
        if (cleanId) {
          row = await window.Xrm.WebApi.retrieveRecord(entity, cleanId, `?$select=${select}`);
        } else if (name) {
          const escaped = String(name).replace(/'/g, "''");
          const rows = await window.Xrm.WebApi.retrieveMultipleRecords(entity, `?$select=${select}&$filter=msdyn_name eq '${escaped}'&$top=1`);
          row = rows.entities?.[0] || null;
        }
        if (!row) return { ok: false, reason: 'record-not-found', id: cleanId || null, name: name || null };
        return {
          ok: true,
          id: normalizeGuidInPage(row[idColumn] || cleanId),
          name: row.msdyn_name || null,
          duration: row.msdyn_duration ?? null,
          lineStatus: row.msdyn_linestatus ?? null,
          statecode: row.statecode ?? null,
          statuscode: row.statuscode ?? null,
          serviceId: normalizeGuidInPage(row._msdyn_service_value),
          serviceName: row['_msdyn_service_value@OData.Community.Display.V1.FormattedValue'] || null,
          select,
        };
      } catch (e) {
        errors.push({ select, error: String(e?.message || e) });
      }
    }
    return { ok: false, reason: 'read-record-state-failed', id: cleanId || null, name: name || null, errors };

    function normalizeGuidInPage(value) {
      return String(value || '').replace(/[{}]/g, '').toLowerCase();
    }
  }, { entity: entityName, idColumn: idField, id: recordId || null, name: serviceName || null });
}

async function touchPagePoint(page, x, y) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function clickPagePoint(page, x, y) {
  const clicked = await page.evaluate(({ px, py }) => {
    const el = document.elementFromPoint(px, py);
    if (!el) return { ok: false, reason: 'element-from-point-missing', x: px, y: py };
    const target = el.closest?.('button,[role="button"],[role="option"],[role="menuitem"],[role="combobox"],input,a') || el;
    const r = target.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cx, clientY: cy, pointerType: 'touch' }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: cx, clientY: cy, pointerType: 'touch' }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: cx, clientY: cy }));
    return {
      ok: true,
      tag: target.tagName,
      role: target.getAttribute('role'),
      dataId: target.getAttribute('data-id'),
      label: target.getAttribute('aria-label') || target.textContent || '',
    };
  }, { px: x, py: y }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (!clicked.ok) await touchPagePoint(page, x, y).catch(() => {});
  return clicked;
}
