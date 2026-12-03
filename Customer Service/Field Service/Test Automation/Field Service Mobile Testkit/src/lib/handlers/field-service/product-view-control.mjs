// product-view-control.mjs — customer-facing helpers for the Field Service
// Work Order Product / Product View Control on mobile forms.

export const PRODUCT_VIEW_CONTROL = {
  controlName: 'FsWorkOrderProductsGrid',
  dataSetRoot: 'dataSetRoot_FsWorkOrderProductsGrid',
  entityName: 'msdyn_workorderproduct',
  idField: 'msdyn_workorderproductid',
};

export async function readProductViewControlState(page, options = {}) {
  const control = { ...PRODUCT_VIEW_CONTROL, ...options };
  const recordState = await readProductRecordState(page, {
    entityName: control.entityName,
    idField: control.idField,
    recordId: options.recordId,
    productName: options.productName,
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
          if (rowText.length > 260 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText)) return null;
          if (/MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands|page \d+|ascending order|descending order/i.test(hay)) return null;
          if (!/FSMTEST|Estimated|Used|Product|\b\d+(?:\.\d+)?\b|\+|\-/i.test(rowText)) return null;
          const targetSearch = findProductRowTargets(scope, row);
          return {
            text: rowText.slice(0, 260),
            aria: row.getAttribute('aria-label'),
            dataId: row.getAttribute('data-id'),
            rect: rect(row),
            lineStatus: readLineStatus(rowText),
            quantityText: readQuantityText(rowText),
            checkTarget: targetSearch.checkTarget,
            expandTarget: targetSearch.expandTarget,
            plusTarget: targetSearch.plusTarget,
            minusTarget: targetSearch.minusTarget,
            candidateControls: targetSearch.candidateControls,
            matchScore: scoreRowMatch(row, rowText, rowRecord, defn),
          };
        })
        .filter(Boolean)
        .filter((row, ix, arr) => arr.findIndex((r) => `${r.dataId}|${r.aria}|${r.text}` === `${row.dataId}|${row.aria}|${row.text}`) === ix)
        .slice(0, 30);
    }

    function findProductRowTargets(scope, row) {
      const rr = row.getBoundingClientRect();
      const rowY = rr.top + rr.height / 2;
      const rootRect = scope.getBoundingClientRect();
      const isCheckedTarget = (e, label, dataId) => {
        const checkedText = [
          e.getAttribute('aria-checked'),
          e.getAttribute('aria-selected'),
          e.getAttribute('data-is-checked'),
          e.getAttribute('data-checked'),
          e.className,
          label,
          dataId,
        ].filter(Boolean).join(' ');
        if (/\b(true|checked|selected)\b/i.test(checkedText)) return true;
        return Boolean(e.querySelector?.('[data-icon-name*="Check" i],[class*="check" i],[aria-label*="check" i],[title*="check" i]'));
      };
      const candidates = [...scope.querySelectorAll('button,[role="button"],[role="checkbox"],input[type="checkbox"],svg,span,div')]
        .filter(visible)
        .map((e) => {
          const r = e.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (Math.abs(cy - rowY) > 42 || cx < rootRect.left - 5 || cx > rootRect.right + 5) return null;
          const label = norm(e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent);
          const dataId = e.getAttribute('data-id') || '';
          const text = `${label} ${dataId}`;
          return {
            x: Math.round(cx),
            y: Math.round(cy),
            label,
            dataId,
            role: e.getAttribute('role'),
            tag: e.tagName,
            rect: rect(e),
            isCheck: cx <= rr.left + 60 || /CC_CheckboxComponent|circle|mark|status/i.test(text),
            isExpand: /CC_Chevron_ProductView|chevron|expand|collapse/i.test(text) || cx >= rr.right - 60,
            isPlus: /(^|\s)(\+|＋)($|\s)|add|increase|increment|plus/i.test(text),
            isMinus: /(^|\s)(\-|−)($|\s)|subtract|decrease|decrement|minus|remove/i.test(text),
            isChecked: isCheckedTarget(e, label, dataId),
          };
        })
        .filter(Boolean)
        .filter((item, ix, arr) => arr.findIndex((x) => `${x.x}|${x.y}|${x.label}|${x.dataId}` === `${item.x}|${item.y}|${item.label}|${item.dataId}`) === ix);

      const checkTarget = candidates
        .filter((c) => c.isCheck)
        .sort((a, b) => (a.x - b.x) || Math.abs(a.y - rowY) - Math.abs(b.y - rowY))[0] ||
        { route: 'product-circle-coordinate-fallback', x: Math.round(rootRect.left + 24), y: Math.round(rowY), label: '', rect: { x: Math.round(rootRect.left), y: Math.round(rowY - 16), w: 48, h: 32 } };
      const plusTarget = candidates.filter((c) => c.isPlus).sort((a, b) => b.x - a.x)[0] || null;
      const minusTarget = candidates.filter((c) => c.isMinus).sort((a, b) => b.x - a.x)[0] || null;
      const expandTarget = candidates.filter((c) => c.isExpand).sort((a, b) => b.x - a.x)[0] || null;
      return {
        checkTarget: checkTarget ? { ...checkTarget, route: checkTarget.route || 'product-circle-element' } : null,
        expandTarget: expandTarget ? { ...expandTarget, route: 'product-row-expand-element' } : null,
        plusTarget: plusTarget ? { ...plusTarget, route: 'product-quantity-plus-element' } : null,
        minusTarget: minusTarget ? { ...minusTarget, route: 'product-quantity-minus-element' } : null,
        candidateControls: candidates
          .filter((c) => c.isCheck || c.isExpand || c.isPlus || c.isMinus || /quantity|qty|used|estimated/i.test(`${c.label} ${c.dataId}`))
          .slice(0, 20),
      };
    }

    function findTargetRow(rows, record, defn) {
      const scored = rows
        .filter((r) => r.matchScore > 0)
        .sort((a, b) => b.matchScore - a.matchScore);
      if (scored[0]) return scored[0];
      if (record?.name || defn.productName) return null;
      return rows.find((r) => r.checkTarget) || rows[0] || null;
    }

    function scoreRowMatch(row, text, record, defn) {
      const hay = text.toLowerCase();
      const wanted = String(record?.name || defn.productName || '').toLowerCase();
      if (!wanted || !hay.includes(wanted)) return 0;
      const h = row.getBoundingClientRect().height;
      const hasLineStatus = /\b(estimated|used)\s*\(\d+(?:\.\d+)?\)/i.test(text);
      const isControlOnly = row.getAttribute('data-id') === 'CC_CheckboxComponent' || /CC_Chevron_ProductView/i.test(row.getAttribute('data-id') || '');
      return 1000 + (hasLineStatus ? 200 : 0) + (h <= 80 ? 100 : 0) - Math.max(0, h - 80) - (isControlOnly ? 200 : 0);
    }

    function readLineStatus(text) {
      if (/\bused\b/i.test(text)) return 'used';
      if (/\bestimated\b/i.test(text)) return 'estimated';
      return null;
    }

    function readQuantityText(text) {
      const statusQty = String(text || '').match(/\b(?:Estimated|Used)\s*\((\d+(?:\.\d+)?)\)/i);
      if (statusQty) return Number(statusQty[1]);
      const qty = String(text || '').match(/\b(?:quantity|qty)\s*(\d+(?:\.\d+)?)\b/i);
      return qty ? Number(qty[1]) : null;
    }
  }, { def: control, record: recordState });

  if (!dom.ok) return { ...dom, recordState };
  return { ...dom, recordState };
}

export async function toggleProductUsageByCircle(page, options = {}) {
  let before = await readProductViewControlState(page, options);
  if (!before.ok) return { ok: false, reason: 'read-before-failed', before };
  if (!before.targetRow?.matchScore) {
    const seeAll = await clickProductSeeAll(page, options);
    if (seeAll.ok) {
      await page.waitForTimeout(1200);
      before = await readProductViewControlState(page, options);
    }
    before.seeAll = seeAll;
  }
  const target = before.targetRow?.checkTarget;
  if (!target) return { ok: false, reason: 'product-check-target-not-found', before };

  await touchPagePoint(page, target.x, target.y);
  await page.waitForTimeout(options.settleMs ?? 1200);

  const timeoutMs = options.timeoutMs ?? 30000;
  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readProductViewControlState(page, options);
    if (productUsageChanged(before, after)) {
      return { ok: true, before, after, target, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(1000);
  }
  return { ok: false, reason: 'product-check-toggle-not-observed', before, after, target, elapsedMs: Date.now() - started };
}

export async function changeProductQuantityByButtons(page, options = {}) {
  let before = await readProductViewControlState(page, options);
  if (!before.ok) return { ok: false, reason: 'read-before-failed', before };
  if (!before.targetRow?.matchScore) {
    const seeAll = await clickProductSeeAll(page, options);
    if (seeAll.ok) {
      await page.waitForTimeout(1200);
      before = await readProductViewControlState(page, options);
      before.seeAll = seeAll;
    }
  }
  let checkedBeforeQuantity = null;
  if (!isProductCheckedForUsage(before)) {
    checkedBeforeQuantity = await toggleProductUsageByCircle(page, options);
    if (!checkedBeforeQuantity.ok) {
      return { ok: false, reason: 'product-check-before-quantity-failed', before, checkedBeforeQuantity };
    }
    before = checkedBeforeQuantity.after || await readProductViewControlState(page, options);
  }
  if (!findQuantityButtonRow(before) && before.targetRow?.expandTarget) {
    await clickPagePoint(page, before.targetRow.expandTarget.x, before.targetRow.expandTarget.y);
    await page.waitForTimeout(1000);
    before = await readProductViewControlState(page, options);
  }
  const quantityRow = findQuantityButtonRow(before);
  const plus = quantityRow?.plusTarget;
  const minus = quantityRow?.minusTarget;
  if (!plus || !minus) return { ok: false, reason: 'quantity-buttons-not-found', before, plus, minus };

  await clickPagePoint(page, plus.x, plus.y);
  const afterPlus = await waitForProductQuantityChange(page, options, before.recordState?.quantity, 'increase', options.timeoutMs ?? 30000);
  if (!afterPlus.ok) return { ok: false, reason: 'quantity-plus-not-observed', before, plus, minus, afterPlus };

  await clickPagePoint(page, minus.x, minus.y);
  const afterMinus = await waitForProductQuantityChange(page, options, afterPlus.state?.recordState?.quantity, 'decrease', options.timeoutMs ?? 30000);
  return {
    ok: afterMinus.ok,
    before,
    checkedBeforeQuantity,
    quantityRow,
    plus,
    afterPlus,
    minus,
    afterMinus,
  };
}

function findQuantityButtonRow(state) {
  const rows = state?.rows || [];
  const exact = rows
    .filter((r) => r.plusTarget && r.minusTarget)
    .sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0))[0];
  if (exact) return exact;
  return state?.targetRow?.plusTarget && state?.targetRow?.minusTarget ? state.targetRow : null;
}

export async function clickProductSeeAll(page, options = {}) {
  return page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const dataSetRoot = def.dataSetRoot || 'dataSetRoot_FsWorkOrderProductsGrid';
    const controlName = def.controlName || 'FsWorkOrderProductsGrid';
    const root =
      document.querySelector(`[data-id="${dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(controlName));
    if (!root) return { ok: false, reason: 'control-root-not-found' };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });
    const seeAll = [...root.querySelectorAll('button,[role="button"],a,div,span')]
      .filter(visible)
      .map((e) => ({ e, text: norm(e.getAttribute('aria-label') || e.innerText || e.textContent), dataId: e.getAttribute('data-id') }))
      .filter((x) => /^see all$/i.test(x.text) || /see all records/i.test(x.text))
      .sort((a, b) => a.text.length - b.text.length)[0]?.e;
    if (!seeAll) return { ok: false, reason: 'see-all-not-found' };
    const target = seeAll.closest('button,[role="button"],a') || seeAll;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = target.getBoundingClientRect();
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerType: 'touch' }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    return {
      ok: true,
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      text: norm(seeAll.getAttribute('aria-label') || seeAll.innerText || seeAll.textContent),
      dataId: target.getAttribute('data-id'),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    };
  }, options);
}

function productUsageChanged(before, after) {
  if (!after?.ok) return false;
  const beforeChecked = before.targetRow?.checkTarget?.isChecked;
  const afterChecked = after.targetRow?.checkTarget?.isChecked;
  if (beforeChecked !== afterChecked) return true;
  if (before.targetRow?.lineStatus && after.targetRow?.lineStatus && before.targetRow.lineStatus !== after.targetRow.lineStatus) return true;
  const b = before.recordState;
  const a = after.recordState;
  if (b?.ok && a?.ok) {
    if (b.lineStatus != null && a.lineStatus != null && Number(b.lineStatus) !== Number(a.lineStatus)) return true;
    if (b.statuscode != null && a.statuscode != null && Number(b.statuscode) !== Number(a.statuscode)) return true;
  }
  return false;
}

function isProductCheckedForUsage(state) {
  if (!state?.ok) return false;
  if (findQuantityButtonRow(state)) return true;
  if (state.targetRow?.checkTarget?.isChecked) return true;
  return String(state.targetRow?.lineStatus || '').toLowerCase() === 'used';
}

async function waitForProductQuantityChange(page, options, baseline, direction, timeoutMs) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    await page.waitForTimeout(1000);
    state = await readProductViewControlState(page, options);
    const quantity = Number(state?.recordState?.quantity);
    if (Number.isFinite(quantity) && Number.isFinite(Number(baseline))) {
      if (direction === 'increase' && quantity > Number(baseline)) return { ok: true, state, elapsedMs: Date.now() - started };
      if (direction === 'decrease' && quantity < Number(baseline)) return { ok: true, state, elapsedMs: Date.now() - started };
    } else if (state?.targetRow?.quantityText != null && state.targetRow.quantityText !== baseline) {
      return { ok: true, state, elapsedMs: Date.now() - started };
    }
  }
  return { ok: false, state, baseline, direction, elapsedMs: Date.now() - started };
}

async function readProductRecordState(page, { entityName, idField, recordId, productName }) {
  return page.evaluate(async ({ entity, idColumn, id, name }) => {
    const cleanId = normalizeGuidInPage(id);
    const selects = [
      `${idColumn},msdyn_name,msdyn_quantity,msdyn_linestatus,statecode,statuscode,_msdyn_product_value`,
      `${idColumn},msdyn_name,msdyn_quantity,statecode,statuscode,_msdyn_product_value`,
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
          quantity: row.msdyn_quantity ?? null,
          lineStatus: row.msdyn_linestatus ?? null,
          statecode: row.statecode ?? null,
          statuscode: row.statuscode ?? null,
          productId: normalizeGuidInPage(row._msdyn_product_value),
          productName: row['_msdyn_product_value@OData.Community.Display.V1.FormattedValue'] || null,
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
  }, { entity: entityName, idColumn: idField, id: recordId || null, name: productName || null });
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
    const target = el.closest?.('button,[role="button"],[role="checkbox"],a') || el;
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
