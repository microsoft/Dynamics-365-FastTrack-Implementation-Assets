// service-task-view-control.mjs — customer-facing helpers for the Field Service
// Service Task View Control on mobile forms.

export const SERVICE_TASK_VIEW_CONTROL = {
  controlName: 'FsWorkOrderServiceTasksGrid',
  dataSetRoot: 'dataSetRoot_FsWorkOrderServiceTasksGrid',
  entityName: 'msdyn_workorderservicetask',
  idField: 'msdyn_workorderservicetaskid',
  completionTargetOffsetX: 40,
  completionTargetMaxOffsetX: 80,
};

export async function readServiceTaskViewControlState(page, options = {}) {
  const control = { ...SERVICE_TASK_VIEW_CONTROL, ...options };
  await page.locator(`[data-id="${control.dataSetRoot}"]`).waitFor({
    state: 'visible',
    timeout: options.rootTimeoutMs ?? 15_000,
  }).catch(() => {});
  const dom = await page.evaluate((def) => {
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
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => visible(e) && (e.getAttribute('data-id') || '').includes(def.controlName));
    if (!root) return { ok: false, reason: 'control-root-not-found', controlName: def.controlName };

    const title = readTitle(root, def);
    const rows = readRows(root, title);
    return {
      ok: true,
      controlName: def.controlName,
      root: { dataId: root.getAttribute('data-id'), rect: rect(root) },
      title,
      completionRate: title.completionRate,
      rows,
    };

    function readTitle(scope, defn) {
      const titleCandidates = [...scope.querySelectorAll('[role="heading"],h1,h2,h3,h4,button,[role="button"],div,span,[aria-label]')]
        .filter(visible)
        .map((e) => {
          const text = norm(e.getAttribute('aria-label') || e.innerText || e.textContent);
          if (!text || (!/service tasks/i.test(text) && !/\b\d+\s*\/\s*\d+\b/.test(text))) return null;
          const r = e.getBoundingClientRect();
          const score = (/service tasks/i.test(text) ? 100 : 0) + (/\b\d+\s*\/\s*\d+\b/.test(text) ? 50 : 0) - r.top / 10;
          return { e, text, score };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);
      const candidate = titleCandidates[0];
      const text = candidate?.text || '';
      const rate = text.match(/\b(\d+)\s*\/\s*(\d+)\b/);
      return {
        ok: Boolean(candidate),
        text,
        completionRate: rate ? rate[0].replace(/\s+/g, '') : null,
        completedText: rate ? rate[1] : null,
        totalText: rate ? rate[2] : null,
        source: candidate ? {
          tag: candidate.e.tagName,
          dataId: candidate.e.getAttribute('data-id'),
          aria: candidate.e.getAttribute('aria-label'),
          rect: rect(candidate.e),
        } : null,
        note: 'completionRate is read from the rendered Service Task grid title, not computed from rows',
      };
    }

    function readRows(scope, title) {
      const titleText = title?.text || '';
      return [...scope.querySelectorAll('a[data-id*="-ListItemContent_"],[data-id*="-ListItem_"],[role="row"],[role="button"][aria-label],div,span,[aria-label]')]
        .filter(visible)
        .map((row) => {
          const rowRect = row.getBoundingClientRect();
          const rowText = norm(row.getAttribute('aria-label') || row.innerText || row.textContent);
          const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), rowText].filter(Boolean).join(' ');
          if (!rowText || rowText === titleText || /^new work order/i.test(rowText) || /^select all$/i.test(rowText)) return null;
          if (rowRect.height > 160) return null;
          if (rowText.length > 250 && /\b(SERVICES|PRODUCTS|INCIDENTS|RESOLUTIONS|LINKED ARTICLES)\b/i.test(rowText)) return null;
          if (/MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands|page \d+|ascending order|descending order/i.test(hay)) return null;
          if (!/FSMTEST|Estimated|Task|\d|complete/i.test(rowText)) return null;
          const completionTarget = findCompletionTarget(scope, row);
          return {
            text: rowText.slice(0, 240),
            aria: row.getAttribute('aria-label'),
            dataId: row.getAttribute('data-id'),
            rect: rect(row),
            completed: readCompletedState(rowText, completionTarget?.label),
            completionTarget: completionTarget ? {
              x: completionTarget.x,
              y: completionTarget.y,
              label: completionTarget.label,
              route: completionTarget.route,
              rect: completionTarget.rect,
              interactable: completionTarget.interactable,
            } : null,
          };
        })
        .filter(Boolean)
        .filter((row, ix, arr) => arr.findIndex((r) => `${r.dataId}|${r.aria}|${r.text}` === `${row.dataId}|${row.aria}|${row.text}`) === ix)
        .slice(0, 30);
    }

    function findCompletionTarget(scope, row) {
      const rr = row.getBoundingClientRect();
      const rowY = rr.top + rr.height / 2;
      const rootRect = scope.getBoundingClientRect();
      const candidates = [...scope.querySelectorAll('button,[role="button"],[role="checkbox"],input[type="checkbox"],svg')]
        .filter(visible)
        .map((e) => {
          const r = e.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const label = norm(e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent);
          if (
            Math.abs(cy - rowY) > 36 ||
            cx > rr.left + def.completionTargetMaxOffsetX
          ) return null;
          const circleLike = e.tagName.toLowerCase() === 'svg' || /complete|progress|task|checkbox|circle|mark/i.test(label);
          const hit = document.elementFromPoint(cx, cy);
          const interactable = hit === e || e.contains(hit);
          return {
            route: 'task-circle-element',
            x: Math.round(cx),
            y: Math.round(cy),
            label,
            rect: rect(e),
            interactable,
            score: (interactable ? 100 : 0) + (circleLike ? 50 : 0) -
              Math.abs(cy - rowY) -
              Math.abs(cx - (rootRect.left + def.completionTargetOffsetX)) / 10,
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);
      if (candidates.find((candidate) => candidate.interactable)) {
        return candidates.find((candidate) => candidate.interactable);
      }
      const fallbackX = Math.round(rootRect.left + def.completionTargetOffsetX);
      const fallbackY = Math.round(rowY);
      const fallbackHit = document.elementFromPoint(fallbackX, fallbackY);
      const fallbackInteractable = row === fallbackHit || row.contains(fallbackHit);
      return {
        route: 'task-circle-coordinate-fallback',
        x: fallbackX,
        y: fallbackY,
        label: '',
        interactable: fallbackInteractable,
        rect: { x: Math.round(rootRect.left), y: Math.round(rowY - 16), w: 48, h: 32 },
      };
    }

    function readCompletedState(rowText, targetLabel) {
      const hay = `${rowText || ''} ${targetLabel || ''}`;
      if (/\b(not completed|incomplete|mark complete|0\s*%)\b/i.test(hay)) return false;
      if (/\b(completed|complete|mark incomplete|100\s*%)\b/i.test(hay)) return true;
      return null;
    }
  }, control);

  if (!dom.ok) return dom;
  const recordState = await readServiceTaskRecordState(page, {
    entityName: control.entityName,
    idField: control.idField,
    recordId: options.recordId,
    taskName: options.taskName,
  });
  return { ...dom, recordState };
}

export async function toggleServiceTaskCompletionByCircle(page, options = {}) {
  let before = await readServiceTaskViewControlState(page, options);
  if (!before.ok) return { ok: false, reason: 'read-before-failed', before };
  const readyStarted = Date.now();
  const readyTimeoutMs = options.readyTimeoutMs ?? 15_000;
  while (!before.completionRate && Date.now() - readyStarted < readyTimeoutMs) {
    await page.waitForTimeout(500);
    before = await readServiceTaskViewControlState(page, options);
    if (!before.ok) return { ok: false, reason: 'read-before-failed', before };
  }

  const target = findTaskToggleTarget(before, options);
  if (!target) return { ok: false, reason: 'task-toggle-target-not-found', before, taskName: options.taskName, recordId: options.recordId };

  await touchPagePoint(page, target.x, target.y);
  await page.waitForTimeout(options.settleMs ?? 1000);

  const timeoutMs = options.timeoutMs ?? 30000;
  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readServiceTaskViewControlState(page, options);
    if (serviceTaskToggled(before, after, options)) {
      return { ok: true, before, after, target, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(1000);
  }
  return { ok: false, reason: 'toggle-not-observed', before, after, target, elapsedMs: Date.now() - started };
}

function findTaskToggleTarget(state, options) {
  const wantedId = normalizeGuid(options.recordId);
  const wantedName = String(options.taskName || '').toLowerCase();
  if (wantedId) {
    const recordName = state.recordState?.name?.toLowerCase?.();
    const row = state.rows.find((r) => recordName && `${r.text || ''} ${r.aria || ''}`.toLowerCase().includes(recordName));
    if (row?.completionTarget) return row.completionTarget;
  }
  if (wantedName) {
    const row = state.rows.find((r) => `${r.text || ''} ${r.aria || ''}`.toLowerCase().includes(wantedName));
    if (row?.completionTarget) return row.completionTarget;
  }
  const index = Number.isInteger(options.taskIndex) ? options.taskIndex : null;
  if (index != null && state.rows[index]?.completionTarget) return state.rows[index].completionTarget;
  return state.rows.find((r) => r.completionTarget)?.completionTarget || null;
}

function serviceTaskToggled(before, after, options) {
  if (!after?.ok) return false;
  if (before.completionRate && after.completionRate && before.completionRate !== after.completionRate) return true;
  const beforeRow = findMatchingRow(before, options);
  const afterRow = findMatchingRow(after, options);
  if (beforeRow && afterRow && beforeRow.completed != null && afterRow.completed != null && beforeRow.completed !== afterRow.completed) return true;
  const b = before.recordState;
  const a = after.recordState;
  if (b?.ok && a?.ok) {
    if (b.percentComplete != null && a.percentComplete != null && Number(b.percentComplete) !== Number(a.percentComplete)) return true;
    if (b.statuscode != null && a.statuscode != null && b.statuscode !== a.statuscode) return true;
    if (b.statecode != null && a.statecode != null && b.statecode !== a.statecode) return true;
  }
  return false;
}

function findMatchingRow(state, options) {
  const wantedName = String(options.taskName || state.recordState?.name || '').toLowerCase();
  if (wantedName) {
    return state.rows.find((r) => `${r.text || ''} ${r.aria || ''}`.toLowerCase().includes(wantedName)) || null;
  }
  return Number.isInteger(options.taskIndex) ? state.rows[options.taskIndex] || null : null;
}

async function readServiceTaskRecordState(page, { entityName, idField, recordId, taskName }) {
  return page.evaluate(async ({ entity, idColumn, id, name }) => {
    const cleanId = normalizeGuidInPage(id);
    const selects = [
      `${idColumn},msdyn_name,msdyn_percentcomplete,statecode,statuscode`,
      `${idColumn},msdyn_name,statecode,statuscode`,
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
          percentComplete: row.msdyn_percentcomplete ?? null,
          statecode: row.statecode ?? null,
          statuscode: row.statuscode ?? null,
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
  }, { entity: entityName, idColumn: idField, id: recordId || null, name: taskName || null });
}

function normalizeGuid(value) {
  return String(value || '').replace(/[{}]/g, '').toLowerCase();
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
