// grid-capability.mjs — adaptive Power Apps grid/subgrid inventory helpers.
//
// Power Apps grids are configurable and often reflow to CARD LIST format on
// phone-size Field Service Mobile screens. Card lists are more limited than the
// full grid: sort/select-all/jump bar/context-menu icons may be absent; avatar,
// column count, and column labels are configurable. These helpers discover
// capabilities instead of assuming a fixed DOM shape.

import { routeForControlType, routeForDomIdentity } from '../../routers/control-routing.mjs';

export const BOOKING_SERVICE_TAB_GRIDS = [
  { key: 'serviceTasks', label: 'SERVICE TASKS', controlName: 'FsWorkOrderServiceTasksGrid', dataSetRoot: 'dataSetRoot_FsWorkOrderServiceTasksGrid', kind: 'specialist' },
  { key: 'services', label: 'SERVICES', controlName: 'FsWorkOrderServicesGrid', dataSetRoot: 'dataSetRoot_FsWorkOrderServicesGrid', kind: 'specialist' },
  { key: 'products', label: 'PRODUCTS', controlName: 'FsWorkOrderProductsGrid', dataSetRoot: 'dataSetRoot_FsWorkOrderProductsGrid', kind: 'specialist' },
  { key: 'incidents', label: 'INCIDENTS', controlName: 'FsWorkOrderIncidentsGrid', dataSetRoot: 'dataSetRoot_FsWorkOrderIncidentsGrid', kind: 'standard-subgrid' },
];

export async function readGridInventory(page, expected = []) {
  return page.evaluate((expectedDefs) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const rect = (e) => {
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const controlTypeFor = (def) => {
      try {
        const c = window.Xrm?.Page?.getControl?.(def.controlName);
        return c?.getControlType?.() || null;
      } catch {
        return null;
      }
    };
    const domIdentityFor = (root, expectedDef = null) => {
      const rootDataId = root.getAttribute('data-id') || '';
      const expectedControlName = expectedDef?.controlName || rootDataId.match(/^dataSetRoot_(.+)$/)?.[1] || null;
      const identityElement =
        root.closest('[data-id$="-powerapps_onegrid_control_container"]') ||
        root.closest('[data-id="entity_control_container"]') ||
        root.closest('.MscrmControls\\.Grid\\.ReadOnlyGrid') ||
        (expectedControlName ? document.querySelector(`[data-id="${expectedControlName}-powerapps_onegrid_control_container"]`) : null) ||
        (expectedControlName ? document.querySelector(`[data-lp-id*="|${expectedControlName}|"]`) : null) ||
        root.closest('[data-lp-id]') ||
        root;
      const lp = identityElement.getAttribute('data-lp-id') || identityElement.closest('[data-lp-id]')?.getAttribute('data-lp-id') || '';
      const dataId = identityElement.getAttribute('data-id') || rootDataId;
      const lpParts = lp.split('|').filter(Boolean);
      const oneGrid = lpParts[0] || '';
      const controlNameFromLp = lpParts[1] || null;
      const controlNameFromDataId =
        dataId.match(/^(.+?)-powerapps_onegrid_control_container$/)?.[1] ||
        dataId.match(/^(.+?)_container$/)?.[1] ||
        dataId.match(/^dataSetRoot_(.+)$/)?.[1] ||
        null;
      const isReadOnlyGrid =
        /MscrmControls\s+Grid\.ReadOnlyGrid|MscrmControls\.Grid\.ReadOnlyGrid|entity_control_container/i.test(`${identityElement.className || ''} ${dataId}`) ||
        !!root.querySelector('[data-id="entity_control-GridList"],[data-id^="entity_control-ListItem_"]');
      return {
        dataId,
        lp,
        lpParts,
        family: /PowerAppsOneGrid|powerapps_onegrid_control_container/i.test(`${oneGrid} ${dataId}`)
          ? 'Microsoft.PowerApps.PowerAppsOneGrid'
          : isReadOnlyGrid
            ? 'MscrmControls.Grid.ReadOnlyGrid'
            : oneGrid || null,
        isReadOnlyGrid,
        controlName: controlNameFromLp || controlNameFromDataId,
        parentEntity: lpParts[2] || null,
        viewId: lpParts[3] || null,
        childEntity: lpParts[4] || null,
        relationship: lpParts[5] || null,
      };
    };
    const summarize = (root, expectedDef = null) => {
      const text = norm(root.innerText || root.textContent || '');
      const domIdentity = domIdentityFor(root, expectedDef);
      const roleRows = [...root.querySelectorAll('[role="row"],[role="button"][aria-label]')]
        .filter(visible)
        .map((row) => ({
          aria: row.getAttribute('aria-label'),
          text: norm(row.innerText || row.textContent).slice(0, 160),
          dataId: row.getAttribute('data-id'),
          role: row.getAttribute('role'),
        }))
        .filter((row) => row.aria || row.text || row.dataId);
      const cardRows = [...root.querySelectorAll('[data-id="grid-container"],[data-id*="grid-container"]')]
        .filter(visible)
        .map((row) => ({
          aria: row.getAttribute('aria-label'),
          text: norm(row.innerText || row.textContent).slice(0, 240),
          dataId: row.getAttribute('data-id'),
          role: row.getAttribute('role'),
        }))
        .filter((row) => row.text && !/^select all$/i.test(row.text));
      const listRows = [...root.querySelectorAll('[data-id*="-ListItem_"]')]
        .filter(visible)
        .filter((row) => /^LI$/i.test(row.tagName) || /-ListItem_[0-9a-f-]{20,}$/i.test(row.getAttribute('data-id') || ''))
        .map((row) => ({
          aria: row.getAttribute('aria-label'),
          text: norm(row.innerText || row.textContent).slice(0, 240),
          dataId: row.getAttribute('data-id'),
          role: row.getAttribute('role') || 'listitem',
        }))
        .filter((row) => row.text && !/^select all$/i.test(row.text));
      const rows = [...listRows, ...cardRows, ...roleRows]
        .filter((row) => {
          const hay = [row.aria, row.text, row.dataId, row.role].filter(Boolean).join(' ');
          return !/MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands|Ascending order|Descending order|^Sort by\b/i.test(hay);
        })
        .filter((row, ix, arr) => arr.findIndex((r) => `${r.dataId}|${r.aria}|${r.text}` === `${row.dataId}|${row.aria}|${row.text}`) === ix)
        .slice(0, 20);
      const headers = [...root.querySelectorAll('[role="columnheader"],[data-id*="header" i]')]
        .filter(visible)
        .map((h) => norm(h.getAttribute('aria-label') || h.innerText || h.textContent))
        .filter(Boolean)
        .slice(0, 20);
      const cardLabels = [...text.matchAll(/\b([A-Z][A-Za-z0-9 /()-]{1,40})\s+(?=[A-Z0-9][^\n\r]{1,80})/g)]
        .map((m) => m[1].trim())
        .filter((label) => !/Select all|Ascending order|Descending order|More commands|More options/i.test(label))
        .filter((label, ix, arr) => arr.indexOf(label) === ix)
        .slice(0, 20);
      const countText = text.match(/\b\d+\s*-\s*\d+\s*of\s*\d+\b/)?.[0] || null;
      const clientApiControlType = expectedDef ? controlTypeFor(expectedDef) : null;
      return {
        key: expectedDef?.key || null,
        expectedLabel: expectedDef?.label || null,
        kind: expectedDef?.kind || null,
        controlName: expectedDef?.controlName || domIdentity.controlName || null,
        domIdentity,
        clientApiControlType,
        helperRoute: clientApiControlType
          ? routeForControlType(clientApiControlType, undefined, domIdentity)
          : helperRouteFor(expectedDef?.kind, domIdentity),
        dataId: root.getAttribute('data-id'),
        lp: root.getAttribute('data-lp-id'),
        text: text.slice(0, 500),
        rect: rect(root),
        capabilities: {
          layout: 'card-list-or-mobile-list',
          hasCheckboxes: !!root.querySelector('input[type="checkbox"],[role="checkbox"]') || /select all/i.test(text),
          hasAvatar: !!root.querySelector('img,[data-id*="avatar" i],[class*="avatar" i]'),
          hasColumnHeaders: headers.length > 0,
          columnHeaders: headers,
          hasCardColumnLabels: cardLabels.length > 0,
          cardColumnLabels: cardLabels,
          visibleColumnLabelCount: headers.length || cardLabels.length,
          hasAlternateBandingHint: /striped|banded|alternat/i.test(`${root.className || ''} ${[...root.querySelectorAll('[class]')].map((e) => e.className).join(' ')}`),
          hasNewCommand: /new\s+work order|new\b|\＋/.test(text.toLowerCase()),
          hasEmptyState: /no records|no data|empty/i.test(text),
          hasRows: rows.length > 0 || Boolean(countText),
          rowCountText: countText,
          rowCount: countText ? Number(countText.match(/of\s*(\d+)/i)?.[1]) : rows.length,
          rowClickability: rows.some((r) => r.role === 'button' || r.role === 'listitem' || r.aria || /-ListItem_/.test(r.dataId || '')),
        },
        sampleRows: rows,
      };
    };
    const helperRouteFor = (kind, domIdentity = {}) => {
      const domRoute = routeForDomIdentityInPage(domIdentity, '');
      if (domRoute) return kind === 'specialist' ? 'specialist-grid-helper' : domRoute;
      if (kind === 'specialist') return 'specialist-grid-helper';
      if (kind === 'standard-subgrid') return 'standard-subgrid-helper';
      return 'dom-grid-heuristic';
    };
    const routeForDomIdentityInPage = (domIdentity, fallback = 'dom-fallback') => {
      if (domIdentity?.family === 'Microsoft.PowerApps.PowerAppsOneGrid') return 'powerapps-grid-helper';
      if (domIdentity?.family === 'MscrmControls.Grid.ReadOnlyGrid' || domIdentity?.isReadOnlyGrid) return 'readonly-grid-helper';
      if (domIdentity?.dataId?.includes?.('powerapps_onegrid_control_container')) return 'powerapps-grid-helper';
      if (domIdentity?.dataId === 'entity_control_container') return 'readonly-grid-helper';
      if (domIdentity?.dataId?.startsWith?.('dataSetRoot_')) return 'powerapps-grid-helper';
      if (domIdentity?.dataId?.endsWith?.('-FieldSectionItemContainer')) return 'field-section-helper';
      if (domIdentity?.dataId?.includes?.('.fieldControl')) return 'field-control-helper';
      return fallback;
    };

    const rootSelector = '[data-id="entity_control_container"],[data-id$="-powerapps_onegrid_control_container"],[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]';
    const rootCandidates = [...document.querySelectorAll(rootSelector)].filter(visible);
    const roots = rootCandidates.filter((root) => {
      const dataId = root.getAttribute('data-id') || '';
      return !rootCandidates.some((other) => {
        if (other === root || !root.contains(other)) return false;
        const otherDataId = other.getAttribute('data-id') || '';
        return dataId.startsWith('dataSetRoot_') && otherDataId === 'entity_control_container';
      });
    });
    const found = roots.map((root) => {
      const id = root.getAttribute('data-id') || '';
      const def = expectedDefs.find((e) => e.dataSetRoot === id || id.includes(e.dataSetRoot.replace(/^dataSetRoot_/, '')));
      return summarize(root, def);
    });
    const missing = expectedDefs
      .filter((def) => !found.some((g) => g.key === def.key))
      .map((def) => ({ ...def, clientApiControlType: controlTypeFor(def), present: false }));
    return {
      title: document.title,
      grids: found,
      missing,
    };
  }, expected);
}

export async function readRoutedGrid(page, gridDef) {
  const inventory = await readGridInventory(page, [gridDef]);
  return inventory.grids.find((g) => g.key === gridDef.key) || null;
}

export async function assertPowerAppsGridRoute(page, gridDef) {
  const grid = await readRoutedGrid(page, gridDef);
  return {
    ok: grid?.helperRoute === 'powerapps-grid-helper',
    grid,
    expectedRoute: 'powerapps-grid-helper',
    actualRoute: grid?.helperRoute || null,
  };
}

export function deriveGridSearchQuery(inventory, gridDef) {
  const grid = inventory?.grids?.find((g) => g.key === gridDef.key);
  const hay = grid?.sampleRows
    ?.map((r) => r.aria || r.text || '')
    .find((s) => s && !/more commands|refresh|search|show as|see all records|new work order incident/i.test(s)) || '';
  const stop = new Set(['status', 'booked', 'from', 'to', 'work', 'order', 'incident', 'incidents', 'new', 'service', 'more', 'commands', 'refresh', 'search', 'show', 'records']);
  const token = hay
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((s) => s.trim())
    .find((s) => s.length >= 4 && !stop.has(s.toLowerCase()) && !/^\d+$/.test(s));
  return token || hay.trim().slice(0, 20) || null;
}

export async function openFirstGridRow(page, gridDef, timeoutMs = 30000) {
  const before = await readNavigationState(page);
  const clicked = await page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const rowSelector = 'a[data-id*="-ListItemContent_"],[data-id*="-ListItem_"],[data-id="grid-container"],[data-id*="grid-container"],[role="row"],[role="button"][aria-label]';
    const roots = [
      document.querySelector(`[data-id="${def.dataSetRoot}"]`),
      ...document.querySelectorAll('[data-id="entity_control_container"],[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]'),
    ].filter(Boolean).filter(visible);
    const root = roots
      .filter((e, ix, arr) => arr.indexOf(e) === ix)
      .filter((e) => {
        const id = e.getAttribute('data-id') || '';
        const lp = e.getAttribute('data-lp-id') || '';
        const needle = String(def.dataSetRoot || '').replace(/^dataSetRoot_/, '');
        return id === def.dataSetRoot || id.includes(needle) || id === 'entity_control_container' || new RegExp(`\\b${def.controlName || ''}\\b`, 'i').test(lp);
      })
      .sort((a, b) => b.querySelectorAll(rowSelector).length - a.querySelectorAll(rowSelector).length)[0];
    if (!root) return { ok: false, reason: 'grid-not-found', grid: def.key };
    const rows = [...root.querySelectorAll(rowSelector)]
      .filter(visible)
      .filter((row) => {
        const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), row.innerText, row.textContent].join(' ');
        const rowText = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
        const toolbarOnly = /^(select all|page \d+|go to|refresh|more options|more commands|ascending order|descending order|sort by\b)/i.test(rowText);
        const actionOnly = /new work order|MobileHeader|SelectedSort|SortIcon|CardCommandBarButton|More options|More commands/i.test(hay);
        const hasRecordText = rowText
          .replace(/select all|1\s*-\s*1\s*of\s*1|page\s*\d+|[\uE000-\uF8FF]/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim().length >= 4;
        return hay && !actionOnly && (!toolbarOnly || hasRecordText);
      });
    const row = rows[0];
    if (!row) return { ok: false, reason: 'row-not-found', grid: def.key };
    const clickTarget = row.matches?.('a,[role="button"]')
      ? row
      : row.querySelector?.('a[data-id*="-ListItemContent_"],[data-id*="-ListItemContent_"],[role="button"]') || row;
    clickTarget.scrollIntoView({ block: 'center' });
    const r = clickTarget.getBoundingClientRect();
    clickTarget.click();
    return {
      ok: true,
      grid: def.key,
      clicked: {
        aria: row.getAttribute('aria-label'),
        text: (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
        targetDataId: clickTarget.getAttribute('data-id'),
        targetTag: clickTarget.tagName,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      },
    };
  }, gridDef);
  if (!clicked.ok) return { ...clicked, before };

  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readNavigationState(page);
    if (
      after.form?.entity &&
      (
        after.form.entity !== before.form?.entity ||
        after.form.id !== before.form?.id
      )
    ) {
      return { ok: true, before, after, ...clicked, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(500);
  }
  return { ok: false, reason: 'open-timeout', before, after, ...clicked, elapsedMs: Date.now() - started };
}

export async function openGridMoreMenu(page, gridDef, index = 0) {
  const alreadyOpen = await readOpenMenuItems(page).catch(() => []);
  if (alreadyOpen.length) {
    const openLabels = alreadyOpen.map((i) => `${i.aria || ''} ${i.text || ''}`).join(' ');
    if (/(refresh|actualiser)/i.test(openLabels) && /(search|rechercher)/i.test(openLabels)) {
      return { ok: true, alreadyOpen: true, count: alreadyOpen.length, grid: gridDef.key };
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);
  }

  let last = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await page.evaluate(({ def, ix }) => {
      const visible = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const root =
        document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
        [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
          .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
      if (!root) return { ok: false, reason: 'grid-not-found', grid: def.key };
      const buttons = [...root.querySelectorAll('button,[role="button"],[aria-label]')]
        .filter(visible)
        .filter((e) => /more commands/i.test(e.getAttribute('aria-label') || ''));
      const btn = buttons[ix];
      if (!btn) return { ok: false, reason: 'more-command-not-found', count: buttons.length, grid: def.key };
      btn.click();
      return { ok: true, count: buttons.length, aria: btn.getAttribute('aria-label') };
    }, { def: gridDef, ix: index });
    last = result;
    if (!result.ok) return result;
    await page.waitForTimeout(700);
    const items = await readOpenMenuItems(page).catch(() => []);
    if (items.length) return { ...result, attempt, menuItems: items.map((i) => i.aria || i.text || i.dataId).filter(Boolean) };
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);
  }
  return { ...(last || {}), ok: false, reason: 'menu-not-open-after-more-command', grid: gridDef.key };
}

export async function readGridSelectionState(page, gridDef) {
  return page.evaluate((def) => {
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
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    if (!root) return { rootFound: false, grid: def.key, selectedCount: 0, selectAffordances: [], selectedRows: [] };
    const candidateRows = [...root.querySelectorAll('[data-id="grid-container"],[data-id*="grid-container"],[role="row"],[role="button"][aria-label]')]
      .filter(visible)
      .map((row) => ({
        dataId: row.getAttribute('data-id'),
        role: row.getAttribute('role'),
        aria: row.getAttribute('aria-label'),
        text: norm(row.innerText || row.textContent).slice(0, 180),
        ariaSelected: row.getAttribute('aria-selected'),
        selectedClass: /\b(selected|is-selected|pa-selected)\b/i.test(row.className || ''),
        rect: rect(row),
      }))
      .filter((row) => row.aria || row.text || row.dataId);
    const selectAffordances = [...root.querySelectorAll('input[type="checkbox"],[role="checkbox"],button,[role="button"],[aria-label],[data-id]')]
      .filter(visible)
      .map((e) => {
        const label = norm(e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent);
        const dataId = e.getAttribute('data-id') || '';
        const role = e.getAttribute('role') || '';
        const type = e.getAttribute('type') || '';
        const isSelectLike = /checkbox/i.test(`${role} ${type}`) || /(^|\b)(select|selected|deselect)(\b|$)/i.test(`${label} ${dataId}`);
        if (!isSelectLike || /select all/i.test(`${label} ${dataId}`)) return null;
        const checked = e.checked ?? e.getAttribute('aria-checked') ?? e.getAttribute('aria-selected') ?? null;
        const row = e.closest('[data-id="grid-container"],[data-id*="grid-container"],[role="row"],[role="button"][aria-label]');
        return {
          label,
          dataId,
          role,
          type,
          checked,
          rowText: norm(row?.innerText || row?.textContent).slice(0, 180),
          rect: rect(e),
        };
      })
      .filter(Boolean);
    const selectAllAffordances = [...root.querySelectorAll('input[type="checkbox"],[role="checkbox"],button,[role="button"],[aria-label],[data-id]')]
      .filter(visible)
      .map((e) => {
        const label = norm(e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.textContent);
        const dataId = e.getAttribute('data-id') || '';
        const role = e.getAttribute('role') || '';
        const type = e.getAttribute('type') || '';
        if (!/select all/i.test(`${label} ${dataId}`)) return null;
        const checked = e.checked ?? e.getAttribute('aria-checked') ?? e.getAttribute('aria-selected') ?? null;
        return { label, dataId, role, type, checked, rect: rect(e) };
      })
      .filter(Boolean);
    const selectedRows = candidateRows.filter((row) => row.ariaSelected === 'true' || row.selectedClass || /selected/i.test(`${row.aria} ${row.text}`));
    const selectedAll = selectAllAffordances.some((a) => /true|mixed|checked/i.test(String(a.checked))) ||
      Boolean(root.querySelector('[aria-label*="deselect all" i], [title*="deselect all" i]'));
    const openMenuItems = [...document.querySelectorAll('[role="menuitem"]')]
      .filter(visible)
      .map((e) => norm(e.getAttribute('aria-label') || e.innerText || e.textContent))
      .filter(Boolean);
    return {
      rootFound: true,
      grid: def.key,
      selectedCount: selectedRows.length || selectAffordances.filter((a) => /true|mixed|checked/i.test(String(a.checked))).length || (selectedAll ? Math.max(1, candidateRows.length) : 0),
      selectedAll,
      selectAffordances: selectAffordances.slice(0, 20),
      selectAllAffordances: selectAllAffordances.slice(0, 5),
      candidateRows: candidateRows.slice(0, 12),
      selectedRows: selectedRows.slice(0, 12),
      openMenuItems,
    };
  }, gridDef);
}

export async function selectFirstGridRow(page, gridDef) {
  const before = await readGridSelectionState(page, gridDef);
  if (before.selectedCount > 0) {
    return {
      ok: true,
      before,
      clicked: { ok: true, alreadySelected: true },
      after: before,
      reason: 'already-selected',
    };
  }
  const clicked = await page.evaluate((def) => {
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
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    if (!root) return { ok: false, reason: 'grid-not-found', grid: def.key };
    const selectLike = (e, { allowSelectAll = false } = {}) => {
      const hay = [
        e.getAttribute('aria-label'),
        e.getAttribute('title'),
        e.getAttribute('data-id'),
        e.getAttribute('role'),
        e.getAttribute('type'),
        e.innerText,
        e.textContent,
      ].filter(Boolean).join(' ');
      return (/checkbox/i.test(hay) || /(^|\b)(select|selected|deselect)(\b|$)/i.test(hay)) && (allowSelectAll || !/select all/i.test(hay));
    };
    const rowSelector = '[data-id="grid-container"],[data-id*="grid-container"],[role="row"],[role="button"][aria-label]';
    const rowHasData = (row) => {
      const hay = [row.getAttribute('aria-label'), row.getAttribute('data-id'), row.innerText, row.textContent].join(' ');
      return hay && !/select all|new work order|service tasks|services|products|incidents|page \d|go to|refresh|search|show as|see all records/i.test(hay);
    };
    const rows = [...root.querySelectorAll(rowSelector)].filter(visible).filter(rowHasData);
    const rowLocal = rows
      .map((row) => [...row.querySelectorAll('input[type="checkbox"],[role="checkbox"],button,[role="button"],[aria-label],[data-id]')]
        .filter(visible)
        .find((e) => selectLike(e)))
      .find(Boolean);
    const rootSelect = [...root.querySelectorAll('input[type="checkbox"],[role="checkbox"],button,[role="button"],[aria-label],[data-id]')]
      .filter(visible)
      .filter((e) => selectLike(e))
      .find((e) => {
        const row = e.closest(rowSelector);
        return row && rowHasData(row);
      });
    const selectAll = [...root.querySelectorAll('input[type="checkbox"],[role="checkbox"],button,[role="button"],[aria-label],[data-id]')]
      .filter(visible)
      .find((e) => selectLike(e, { allowSelectAll: true }) && /select all/i.test([
        e.getAttribute('aria-label'),
        e.getAttribute('title'),
        e.getAttribute('data-id'),
        e.innerText,
        e.textContent,
      ].filter(Boolean).join(' ')) && rect(e).w <= 80 && rect(e).h <= 80);
    const target = rowLocal || rootSelect || selectAll;
    if (!target) {
      return {
        ok: false,
        reason: 'selection-affordance-not-found',
        grid: def.key,
        rowCount: rows.length,
        sampleRows: rows.slice(0, 5).map((row) => ({
          aria: row.getAttribute('aria-label'),
          dataId: row.getAttribute('data-id'),
          text: norm(row.innerText || row.textContent).slice(0, 180),
          rect: rect(row),
        })),
      };
    }
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    target.click();
    const row = target.closest(rowSelector);
    return {
      ok: true,
      grid: def.key,
      clicked: {
        aria: target.getAttribute('aria-label'),
        dataId: target.getAttribute('data-id'),
        role: target.getAttribute('role'),
        type: target.getAttribute('type'),
        selectedAllFallback: target === selectAll,
        rect: rect(target),
        rowText: norm(row?.innerText || row?.textContent).slice(0, 180),
      },
    };
  }, gridDef);
  await page.waitForTimeout(1000);
  const after = await readGridSelectionState(page, gridDef);
  return {
    ok: clicked.ok && after.selectedCount > before.selectedCount,
    before,
    clicked,
    after,
    reason: clicked.ok && after.selectedCount <= before.selectedCount ? 'selection-state-not-detected' : clicked.reason,
  };
}

export async function clearGridSelection(page, gridDef) {
  await page.keyboard.press('Escape').catch(() => {});
  await page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    if (!root) return false;
    const selected = [...root.querySelectorAll('input[type="checkbox"],[role="checkbox"],[aria-selected],[aria-checked],[aria-label*="deselect" i],[title*="deselect" i]')]
      .filter(visible)
      .filter((e) => {
        const hay = [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('data-id')].filter(Boolean).join(' ');
        const selectedLike =
          e.checked === true ||
          /true|mixed|checked/i.test(String(e.getAttribute('aria-checked') || e.getAttribute('aria-selected') || '')) ||
          /deselect/i.test(hay);
        return selectedLike;
      });
    for (const e of selected) e.click();
    return selected.length > 0;
  }, gridDef).catch(() => false);
  const started = Date.now();
  while (Date.now() - started < 3000) {
    const state = await readGridSelectionState(page, gridDef).catch(() => null);
    if (!state || state.selectedCount === 0) break;
    await page.waitForTimeout(300);
  }
}

export async function readGridSortCapability(page, gridDef) {
  return page.evaluate((def) => {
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
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    if (!root) return { ok: false, reason: 'grid-not-found', grid: def.key };
    const sortButtons = [...root.querySelectorAll('button,[role="button"],[aria-label],[title]')]
      .filter(visible)
      .filter((e) => /(^|\b)sort(\b|$)/i.test([e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('data-id'), e.innerText, e.textContent].filter(Boolean).join(' ')))
      .map((e) => ({
        tag: e.tagName,
        role: e.getAttribute('role'),
        aria: e.getAttribute('aria-label'),
        title: e.getAttribute('title'),
        dataId: e.getAttribute('data-id'),
        text: norm(e.innerText || e.textContent),
        disabled: e.disabled === true || e.getAttribute('aria-disabled') === 'true',
        rect: rect(e),
      }));
    return {
      ok: true,
      grid: def.key,
      supported: sortButtons.some((b) => !b.disabled),
      reason: sortButtons.length ? null : 'sort-affordance-not-found',
      sortButtons,
      rows: readVisibleRows(root, norm, visible).slice(0, 20),
    };

    function readVisibleRows(scope, normalize, isVisible) {
      const checkboxRows = [...scope.querySelectorAll('input[type="checkbox"][aria-label]')]
        .filter(isVisible)
        .filter((e) => !/select all/i.test(e.getAttribute('aria-label') || ''))
        .map((e) => ({
          label: normalize(e.getAttribute('aria-label') || ''),
          text: normalize(e.closest('[role="option"],[role="row"],[role="button"],li,div')?.innerText || e.getAttribute('aria-label') || '').slice(0, 200),
        }))
        .filter((row) => row.label);
      if (checkboxRows.length) return checkboxRows;
      return [...scope.querySelectorAll('[role="option"],[role="row"],[role="button"][aria-label]')]
        .filter(isVisible)
        .map((e) => ({
          label: normalize(e.getAttribute('aria-label') || e.innerText || e.textContent),
          text: normalize(e.innerText || e.textContent).slice(0, 200),
        }))
        .filter((row) => row.label && !/more commands|select all|refresh|search|show as|see all records|new work order/i.test(row.label));
    }
  }, gridDef);
}

export async function applyGridSort(page, gridDef) {
  const before = await readGridSortCapability(page, gridDef);
  if (!before.ok || !before.supported) {
    return { ok: false, supported: false, reason: before.reason || 'sort-not-supported', before };
  }

  const opened = await page.evaluate((def) => {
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
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    if (!root) return { ok: false, reason: 'grid-not-found', grid: def.key };
    const button = [...root.querySelectorAll('button,[role="button"],[aria-label],[title]')]
      .filter(visible)
      .find((e) => /(^|\b)sort(\b|$)/i.test([e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('data-id'), e.innerText, e.textContent].filter(Boolean).join(' ')));
    if (!button) return { ok: false, reason: 'sort-affordance-not-found', grid: def.key };
    button.click();
    return {
      ok: true,
      grid: def.key,
      button: {
        aria: button.getAttribute('aria-label'),
        title: button.getAttribute('title'),
        text: norm(button.innerText || button.textContent),
        rect: rect(button),
      },
    };
  }, gridDef);
  if (!opened.ok) return { ok: false, supported: false, reason: opened.reason, before, opened };

  await page.waitForTimeout(700);
  const menu = await readSortMenu(page);
  const clickedOption = await clickSortMenuOption(page);
  await page.waitForTimeout(1800);
  const after = await readGridSortCapability(page, gridDef);
  const beforeLabels = before.rows.map((r) => r.label);
  const afterLabels = (after.rows || []).map((r) => r.label);
  const orderChanged = beforeLabels.length > 1 && afterLabels.length > 1 && beforeLabels.join('|') !== afterLabels.join('|');
  const rowsSorted = isSortedAscending(afterLabels) || isSortedDescending(afterLabels);
  const applied = clickedOption.ok || orderChanged;

  if (!applied) {
    return {
      ok: false,
      supported: false,
      reason: menu.items.length ? 'sort-menu-option-not-clicked' : 'sort-affordance-did-not-open-options-or-change-order',
      before,
      opened,
      menu,
      clickedOption,
      after,
      orderChanged,
      rowsSorted,
    };
  }

  return {
    ok: orderChanged || rowsSorted || afterLabels.length <= 1,
    supported: true,
    reason: orderChanged ? null : (rowsSorted ? 'order-already-sorted-after-apply' : 'insufficient-rows-to-verify-order-change'),
    before,
    opened,
    menu,
    clickedOption,
    after,
    orderChanged,
    rowsSorted,
  };
}

async function readSortMenu(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    return {
      items: [...document.querySelectorAll('[role="menuitem"],[role="option"],button,[role="button"]')]
        .filter(visible)
        .map((e) => ({
          aria: e.getAttribute('aria-label'),
          title: e.getAttribute('title'),
          text: norm(e.innerText || e.textContent),
          role: e.getAttribute('role'),
          disabled: e.disabled === true || e.getAttribute('aria-disabled') === 'true',
        }))
        .filter((i) => /sort|ascending|descending|newest|oldest|name|duration/i.test(`${i.aria || ''} ${i.title || ''} ${i.text || ''}`))
        .slice(0, 20),
    };
  });
}

async function clickSortMenuOption(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const candidates = [...document.querySelectorAll('[role="menuitem"],[role="option"],button,[role="button"]')]
      .filter(visible)
      .filter((e) => e.disabled !== true && e.getAttribute('aria-disabled') !== 'true')
      .map((e) => ({
        e,
        label: norm([e.getAttribute('aria-label'), e.getAttribute('title'), e.innerText || e.textContent].filter(Boolean).join(' ')),
      }))
      .filter(({ label }) => /ascending|descending|newest|oldest|name|duration|sort/i.test(label));
    const target =
      candidates.find(({ label }) => /descending|newest|oldest/i.test(label)) ||
      candidates.find(({ label }) => /ascending|name|duration/i.test(label)) ||
      candidates[0];
    if (!target) return { ok: false, reason: 'sort-option-not-found', candidates: candidates.map((c) => c.label) };
    target.e.click();
    return { ok: true, label: target.label, candidates: candidates.map((c) => c.label) };
  });
}

function isSortedAscending(values) {
  const clean = values.map((v) => String(v || '').toLocaleLowerCase()).filter(Boolean);
  return clean.length > 1 && clean.every((v, i) => i === 0 || clean[i - 1].localeCompare(v) <= 0);
}

function isSortedDescending(values) {
  const clean = values.map((v) => String(v || '').toLocaleLowerCase()).filter(Boolean);
  return clean.length > 1 && clean.every((v, i) => i === 0 || clean[i - 1].localeCompare(v) >= 0);
}

export async function readCreateFormCapability(page) {
  return page.evaluate(() => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const P = window.Xrm?.Page;
    if (!P?.data?.entity) return { ok: false, reason: 'no-form', title: document.title };
    const attrs = [];
    P.data.entity.attributes.forEach((a) => {
      const controls = [];
      try {
        a.controls?.forEach?.((c) => {
          controls.push({
            name: c.getName?.(),
            label: c.getLabel?.(),
            type: c.getControlType?.(),
            visible: c.getVisible?.(),
          });
        });
      } catch {}
      attrs.push({
        name: a.getName?.(),
        type: a.getAttributeType?.(),
        required: a.getRequiredLevel?.(),
        value: a.getValue?.(),
        text: a.getText?.(),
        controls,
      });
    });
    return {
      ok: true,
      title: document.title,
      entity: P.data.entity.getEntityName?.(),
      id: (P.data.entity.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
      dirty: P.data.entity.getIsDirty?.(),
      required: attrs.filter((a) => a.required === 'required').map((a) => ({
        ...a,
        filled: a.value != null && !(Array.isArray(a.value) && a.value.length === 0),
        visible: a.controls.some((c) => c.visible !== false),
      })),
      attrs,
      visibleText: norm(document.body?.innerText).slice(0, 1200),
    };
  });
}

export async function fillRequiredCreateFields(page, { textPrefix = 'FSMTEST', skipFields = [] } = {}) {
  const before = await readCreateFormCapability(page);
  if (!before.ok) return { ok: false, before, fills: [] };
  const skip = new Set(skipFields);
  const fills = [];
  for (const attr of before.required.filter((a) => !a.filled && a.visible && !skip.has(a.name))) {
    let result = { ok: false, reason: 'unsupported-required-type', field: attr.name, type: attr.type };
    if (attr.type === 'lookup') {
      result = await fillRequiredLookup(page, attr);
    } else if (attr.type === 'string' || attr.type === 'memo') {
      result = await fillTextField(page, attr.name, `${textPrefix}-${attr.name}-${Date.now()}`);
    } else if (attr.type === 'integer') {
      result = await fillTextField(page, attr.name, '1');
    } else if (attr.type === 'double' || attr.type === 'decimal' || attr.type === 'money') {
      result = await fillTextField(page, attr.name, '1.0');
    } else if (attr.type === 'boolean') {
      result = { ok: true, field: attr.name, skipped: 'boolean-default-accepted' };
    } else if (attr.type === 'optionset') {
      result = { ok: attr.value != null, field: attr.name, skipped: attr.value != null ? 'optionset-already-defaulted' : 'optionset-picker-not-generic-yet' };
    }
    fills.push(result);
  }
  const after = await readCreateFormCapability(page);
  const unfilledRequired = after.required.filter((a) => !a.filled).map((a) => ({
    name: a.name,
    type: a.type,
    required: a.required,
    visible: a.visible,
    controls: a.controls,
  }));
  return {
    ok: unfilledRequired.length === 0 && fills.every((f) => f.ok),
    before,
    fills,
    after,
    unfilledRequired,
  };
}

export async function setCreateLookupBySearch(page, field, searchText, { resultMatch = searchText, commit = true } = {}) {
  await closeLookupPopups(page);
  const opened = await openLookupPopup(page, field);
  let inlineOpened = null;
  if (!opened.ok) {
    inlineOpened = await typeInlineLookupSearch(page, field, searchText);
    if (!inlineOpened.ok) return { ...opened, inlineOpened };
  }

  const searchBox = page.locator(`[data-id*="LookupResultsPopup_${field}_textInputBox"], [data-id*="LookupResultsPopup_${field}"][role="searchbox"]`).first();
  if (await searchBox.isVisible({ timeout: 1000 }).catch(() => false)) {
    await searchBox.click({ force: true });
    await page.keyboard.press('Control+a').catch(() => {});
    await page.keyboard.type(String(searchText), { delay: 50 });
    await page.keyboard.press('Enter').catch(() => {});
    await page.locator(`[data-id*="LookupResultsPopup_${field}_search"]`).first().click({ force: true, timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(2000);
  } else {
    await page.waitForTimeout(1500);
  }

  const selected = await page.evaluate(({ fieldName, matchText }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const popupSelector = `[data-id*="LookupResultsPopup_${fieldName}"]`;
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
  if (!selected.ok) return { ok: false, field, opened, selected };

  let popupSave = { ok: true, skipped: 'commit-disabled' };
  if (commit) {
    popupSave = await page.evaluate((fieldName) => {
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
    await page.waitForTimeout(900);
  }

  const after = await readCreateFormCapability(page);
  const updated = after.attrs.find((a) => a.name === field);
  return {
    ok: selected.ok && popupSave.ok && updated?.value != null && !(Array.isArray(updated.value) && updated.value.length === 0),
    field,
    searchText,
    resultMatch,
    opened,
    inlineOpened,
    selected,
    popupSave,
    after: updated,
  };
}

async function closeLookupPopups(page) {
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(300);
  await page.locator('[data-id*="LookupResultsPopup"][data-id$="_cancel"], [data-id*="LookupResultsPopup"] button[aria-label="Cancel"], [data-id*="LookupResultsPopup"] [role="button"][aria-label="Cancel"]')
    .first()
    .click({ force: true, timeout: 1000 })
    .catch(() => {});
  await page.waitForTimeout(300);
}

async function openLookupPopup(page, field) {
  const target = await visibleLookupTarget(page, field, 'search');
  if (target.ok) {
    await touchPoint(page, target.x, target.y);
  } else {
    const root = await visibleLookupTarget(page, field, 'root');
    if (!root.ok) return root;
    await touchPoint(page, root.x, root.y);
    await page.keyboard.press('Alt+ArrowDown').catch(() => {});
  }
  const popup = page.locator(`[data-id*="LookupResultsPopup_${field}"]`).first();
  await popup.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  const visible = await popup.isVisible().catch(() => false);
  return { ok: visible, field, clicked: target.ok ? 'search-icon' : 'field-root', target, reason: visible ? undefined : 'lookup-popup-not-visible' };
}

async function typeInlineLookupSearch(page, field, searchText) {
  const clicked = await page.evaluate((fieldName) => {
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
  await page.keyboard.press('Control+a').catch(() => {});
  await page.keyboard.type(String(searchText), { delay: 50 });
  await page.waitForTimeout(2000);
  const popupVisible = await page.locator(`[data-id*="LookupResultsPopup_${field}"]`).first().isVisible({ timeout: 3000 }).catch(() => false);
  return { ok: popupVisible, clicked, field, reason: popupVisible ? undefined : 'lookup-popup-not-visible-after-inline-type' };
}

async function visibleLookupTarget(page, field, kind) {
  return page.evaluate(({ fieldName, kindName }) => {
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
    return {
      ok: true,
      field: fieldName,
      kind: kindName,
      dataId: el.getAttribute('data-id'),
      aria: el.getAttribute('aria-label'),
      x: Math.round(r.x + r.width / 2),
      y: Math.round(r.y + r.height / 2),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    };
  }, { fieldName: field, kindName: kind });
}

async function touchPoint(page, x, y) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach().catch(() => {});
  await page.waitForTimeout(400);
  return { ok: true, route: 'touch', x, y };
}

export async function setCreateTextField(page, field, value) {
  return fillTextField(page, field, value);
}

export async function saveCreateForm(page, { timeoutMs = 45000 } = {}) {
  const before = await readNavigationState(page);
  const clicked = await page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const button = [...document.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .find((e) => /quickCreateSave|^save$/i.test(`${e.getAttribute('data-id') || ''} ${e.getAttribute('aria-label') || ''} ${e.textContent || ''}`));
    if (!button) return { ok: false, reason: 'save-button-not-found' };
    button.scrollIntoView({ block: 'center', inline: 'nearest' });
    button.click();
    return { ok: true, clicked: button.getAttribute('aria-label') || button.getAttribute('data-id') || button.textContent };
  });
  if (!clicked.ok) return { ok: false, clicked, before };
  const started = Date.now();
  let form = null;
  let notifications = null;
  while (Date.now() - started < timeoutMs) {
    form = await readCreateFormCapability(page).catch(() => null);
    notifications = await readFormNotifications(page).catch(() => null);
    if (form?.id) return { ok: true, clicked, before, form, notifications, elapsedMs: Date.now() - started };
    if (notifications?.form?.some((n) => n.level === 'error') || Object.keys(notifications?.fields || {}).length) {
      return { ok: false, reason: 'validation-notifications', clicked, before, form, notifications, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(800);
  }
  return { ok: false, reason: 'save-timeout', clicked, before, form, notifications, elapsedMs: Date.now() - started };
}

export async function discardCreateForm(page) {
  await closeLookupPopups(page);
  const before = await readCreateFormCapability(page).catch(() => null);
  const clicked = await page.locator('[data-id="quickCreateDiscard"], button[aria-label="Discard"], [role="button"][aria-label="Discard"]')
    .first()
    .click({ force: true, timeout: 5000 })
    .then(() => ({ ok: true, clicked: 'Discard' }))
    .catch((e) => ({ ok: false, reason: 'discard-button-not-found', error: String(e?.message || e) }));
  if (!clicked.ok) return clicked;
  await page.waitForTimeout(700);
  const confirm = await tapVisibleDiscardConfirmation(page);
  let closed = await waitForCreateFormClosed(page, before?.entity, 8000);
  let backFallback = null;
  if (!closed.ok) {
    backFallback = await page.locator('[aria-label="Back"]').first().click({ force: true, timeout: 3000 })
      .then(() => ({ ok: true, clicked: 'Back' }))
      .catch((e) => ({ ok: false, reason: 'back-not-found', error: String(e?.message || e) }));
    await page.waitForTimeout(700);
    await tapVisibleDiscardConfirmation(page);
    closed = await waitForCreateFormClosed(page, before?.entity, 8000);
  }
  return { ok: clicked.ok && confirm.ok && closed.ok, clicked, confirm, backFallback, closed };
}

async function tapVisibleDiscardConfirmation(page) {
  const locator = page.locator(
    '[role="button"][aria-label="Discard"]:visible, button[aria-label="Discard"]:visible'
  ).last();
  const visible = await locator.isVisible({ timeout: 2000 }).catch(() => false);
  if (!visible) return { ok: true, skipped: 'no-confirm-dialog' };
  await locator.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  return { ok: true, activated: 'Discard dialog button' };
}

async function waitForCreateFormClosed(page, originalEntity, timeoutMs = 8000) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    state = await readCreateFormCapability(page).catch(() => null);
    if (!state?.ok || (originalEntity && state.entity !== originalEntity) || state.id) return { ok: true, state };
    await page.waitForTimeout(500);
  }
  return { ok: false, state, reason: 'create-form-still-open' };
}

async function fillRequiredLookup(page, attr) {
  const target = await firstLookupCandidate(page, attr);
  if (!target.ok) return target;
  return setCreateLookupBySearch(page, attr.name, target.name, { resultMatch: target.name, commit: true });
}

async function firstLookupCandidate(page, attr) {
  const metadata = lookupMetadata(attr);
  if (!metadata) return { ok: false, reason: 'lookup-target-unknown', field: attr.name, controls: attr.controls };
  return page.evaluate(async ({ table, idField, nameField, field }) => {
    try {
      const rows = await window.Xrm.WebApi.retrieveMultipleRecords(table, `?$select=${idField},${nameField}&$filter=statecode eq 0&$orderby=${nameField} asc&$top=1`);
      const row = rows.entities?.[0];
      if (!row) return { ok: false, reason: 'no-candidate-record', field, table };
      return { ok: true, field, table, id: row[idField], name: row[nameField] };
    } catch (e) {
      return { ok: false, reason: 'candidate-query-failed', field, table, error: String(e?.message || e) };
    }
  }, { ...metadata, field: attr.name });
}

function lookupMetadata(attr) {
  const controlName = attr.controls?.find((c) => c.name)?.name || attr.name;
  const map = {
    msdyn_incidenttype: { table: 'msdyn_incidenttype', idField: 'msdyn_incidenttypeid', nameField: 'msdyn_name' },
    msdyn_workorder: { table: 'msdyn_workorder', idField: 'msdyn_workorderid', nameField: 'msdyn_name' },
    msdyn_customerasset: { table: 'msdyn_customerasset', idField: 'msdyn_customerassetid', nameField: 'msdyn_name' },
    msdyn_functionallocation: { table: 'msdyn_functionallocation', idField: 'msdyn_functionallocationid', nameField: 'msdyn_name' },
    msdyn_primaryresolution: { table: 'msdyn_resolution', idField: 'msdyn_resolutionid', nameField: 'msdyn_name' },
  };
  return map[attr.name] || map[controlName] || null;
}

async function fillTextField(page, field, value) {
  const focused = await page.evaluate(({ field }) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root = document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`) || document.querySelector(`[data-id="${field}"]`);
    if (!root) return { ok: false, reason: 'field-container-not-found', field };
    root.scrollIntoView({ block: 'center', inline: 'nearest' });
    const input = [...root.querySelectorAll('input,textarea,[contenteditable="true"],[role="textbox"],[role="combobox"]')]
      .filter(visible)
      .find(Boolean);
    const target = input || root;
    target.click();
    target.focus?.();
    return { ok: true, field, clicked: target.getAttribute('data-id') || target.getAttribute('aria-label') || target.tagName };
  }, { field });
  if (!focused.ok) return focused;
  await page.keyboard.press('Control+a').catch(() => {});
  await page.keyboard.type(String(value), { delay: 40 });
  await page.keyboard.press('Tab').catch(() => {});
  await page.waitForTimeout(600);
  const after = await readCreateFormCapability(page);
  const attr = after.attrs.find((a) => a.name === field);
  return { ok: attr?.value != null && String(attr.value).length > 0, field, value, focused, after: attr };
}

async function readFormNotifications(page) {
  return page.evaluate(async () => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const form = [];
    document.querySelectorAll('[data-id$="Notification"]').forEach((el) => {
      const id = el.getAttribute('data-id') || '';
      const level = id.match(/(error|warning|info|success)Notification$/i)?.[1]?.toLowerCase() || 'info';
      const message = norm(el.textContent);
      if (message) form.push({ level, message });
    });
    const fields = {};
    document.querySelectorAll('[data-id*="-notificationAlertContainer"]').forEach((el) => {
      const message = norm(el.textContent);
      if (!message) return;
      const field = (el.getAttribute('data-id') || '').split('-notificationAlertContainer')[0];
      if (field) (fields[field] = fields[field] || []).push(message);
    });
    return { form, fields };
  });
}

export async function readOpenMenuItems(page) {
  return page.evaluate(() => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('[role="menuitem"]')]
      .filter(visible)
      .map((e) => ({
        aria: e.getAttribute('aria-label'),
        text: norm(e.innerText || e.textContent),
        dataId: e.getAttribute('data-id'),
        role: e.getAttribute('role'),
      }))
      .filter((i) => i.aria || i.text || i.dataId);
  });
}

export async function clickOpenMenuItem(page, exactName) {
  const aliases = gridCommandAliases(exactName);
  let result = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    result = await page.evaluate(({ name, candidates }) => {
      const hasLayout = (e) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2;
      };
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const normalizedCandidates = candidates.map((candidate) => candidate.toLowerCase());
      const menuItems = [...document.querySelectorAll('[role="menuitem"]')]
        .filter(hasLayout)
        .filter((e) => e.getAttribute('aria-disabled') !== 'true' && !e.closest('[aria-hidden="true"]'));
      const item =
        menuItems.find((e) => {
          const labels = [
            norm(e.getAttribute('aria-label')),
            norm(e.innerText || e.textContent),
          ].filter(Boolean).map((label) => label.toLowerCase());
          return labels.some((label) => normalizedCandidates.includes(label));
        }) ||
        menuItems.find((e) => {
          const label = norm(e.getAttribute('aria-label') || e.innerText || e.textContent).toLowerCase();
          return normalizedCandidates.some((candidate) => label.includes(candidate));
        });
      if (!item) {
        return {
          ok: false,
          reason: 'menu-item-not-found',
          wanted: name,
          available: menuItems.map((e) => norm(e.getAttribute('aria-label') || e.innerText || e.textContent)),
        };
      }
      item.scrollIntoView({ block: 'center', inline: 'nearest' });
      item.click();
      const r = item.getBoundingClientRect();
      return {
        ok: true,
        clicked: name,
        matched: norm(item.getAttribute('aria-label') || item.innerText || item.textContent),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      };
    }, { name: exactName, candidates: aliases });
    if (result.ok) break;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(1500);
  return result;
}

export function gridCommandMatches(item, command) {
  const labels = [item?.aria, item?.text, item?.dataId]
    .filter(Boolean)
    .map((value) => String(value).replace(/\s+/g, ' ').trim().toLowerCase());
  return gridCommandAliases(command)
    .map((value) => value.toLowerCase())
    .some((candidate) => labels.some((label) => label === candidate || label.includes(candidate)));
}

function gridCommandAliases(command) {
  const normalized = String(command || '').trim().toLowerCase();
  const aliases = {
    refresh: ['Refresh', 'Actualiser'],
    search: ['Search', 'Rechercher'],
    'see all records': ['See all records', 'Voir tous les enregistrements'],
    'show as': ['Show As', 'Afficher en tant que'],
    'new work order incident': [
      'New Work Order Incident',
      'Create Work Order Incident',
      'Créer Work Order Incident',
    ],
  };
  return aliases[normalized] || [String(command || '').trim()];
}

export async function readGridCommandUiState(page, gridDef) {
  return page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    const active = document.activeElement;
    const isSearch = (e) => e && /search|quick find/i.test([
      e.getAttribute?.('aria-label'),
      e.getAttribute?.('data-id'),
      e.getAttribute?.('placeholder'),
      e.getAttribute?.('role'),
      e.textContent,
    ].filter(Boolean).join(' '));
    const activeSearchAncestor = active?.closest?.('[aria-label*="search" i], [data-id*="search" i], [placeholder*="search" i], [placeholder*="quick find" i], [role="searchbox"]');
    const searchScope = root || document;
    const searchElements = [...searchScope.querySelectorAll('input,textarea,[contenteditable="true"],[role="textbox"],[role="searchbox"],[placeholder*="search" i],[placeholder*="quick find" i]')]
      .filter(visible)
      .filter(isSearch)
      .map((e) => ({
        tag: e.tagName,
        role: e.getAttribute('role'),
        aria: e.getAttribute('aria-label'),
        dataId: e.getAttribute('data-id'),
        placeholder: e.getAttribute('placeholder'),
        text: norm(e.innerText || e.textContent),
        focused: e === active || e.contains(active),
      }));
    const openMenuItems = [...document.querySelectorAll('[role="menuitem"]')]
      .filter(visible)
      .map((e) => norm(e.getAttribute('aria-label') || e.innerText || e.textContent))
      .filter(Boolean);
    return {
      rootFound: Boolean(root),
      searchElements,
      openMenuItems,
      menuClosed: openMenuItems.length === 0,
      quickFindVisible: searchElements.length > 0,
      quickFindFocused: isSearch(active) || Boolean(activeSearchAncestor) || searchElements.some((e) => e.focused),
    };
  }, gridDef);
}

export async function waitForGridQuickFind(page, gridDef, timeoutMs = 5000) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    state = await readGridCommandUiState(page, gridDef);
    if (state.quickFindVisible) return { ok: true, state };
    await page.waitForTimeout(250);
  }
  return { ok: false, state };
}

export async function enterGridQuickFindSearch(page, gridDef, query) {
  const before = await page.evaluate((def) => {
    const active = document.activeElement;
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const isSearch = (e) => /search|quick find/i.test([
      e.getAttribute?.('aria-label'),
      e.getAttribute?.('data-id'),
      e.getAttribute?.('placeholder'),
      e.getAttribute?.('role'),
    ].filter(Boolean).join(' '));
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    const searchScope = root || document;
    const target = [...searchScope.querySelectorAll('input,textarea,[contenteditable="true"],[role="textbox"],[role="searchbox"],[placeholder*="search" i],[placeholder*="quick find" i]')]
      .filter(visible)
      .find(isSearch);
    target?.focus?.();
    if (typeof target?.select === 'function') target.select();
    else if (target?.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return {
      rootFound: Boolean(root),
      quickFindVisible: Boolean(target),
      focusedTarget: document.activeElement === target || target?.contains?.(document.activeElement),
      activeTag: active?.tagName || null,
      activeDataId: active?.getAttribute?.('data-id') || null,
      activeAria: active?.getAttribute?.('aria-label') || null,
      targetDataId: target?.getAttribute?.('data-id') || null,
      targetAria: target?.getAttribute?.('aria-label') || null,
      targetValueBefore: target?.value ?? target?.textContent ?? null,
    };
  }, gridDef);
  if (!before.quickFindVisible) return { ok: false, acceptedInput: false, reason: 'quick-find-not-visible', before };

  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);

  const afterInput = await page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    const searchScope = root || document;
    const target = [...searchScope.querySelectorAll('input,textarea,[contenteditable="true"],[role="textbox"],[role="searchbox"],[placeholder*="search" i],[placeholder*="quick find" i]')]
      .find(visible);
    return {
      value: target?.value ?? target?.textContent ?? '',
      dataId: target?.getAttribute?.('data-id') || null,
      aria: target?.getAttribute?.('aria-label') || null,
    };
  }, gridDef);
  const inventory = await readGridInventory(page, [gridDef]);
  const grid = inventory.grids.find((g) => g.key === gridDef.key);
  const rows = grid?.sampleRows || [];
  const hay = rows.map((r) => `${r.aria || ''} ${r.text || ''}`).join(' ');
  const acceptedInput = String(afterInput.value || '').toLowerCase().includes(query.toLowerCase()) || hay.toLowerCase().includes(query.toLowerCase());
  return {
    kind: 'grid-quick-find',
    ok: acceptedInput && rows.length > 0 && hay.toLowerCase().includes(query.toLowerCase()),
    acceptedInput,
    query,
    before,
    afterInput,
    rowCount: rows.length,
    rowCountText: grid?.capabilities?.rowCountText || null,
    sampleRows: rows.slice(0, 5),
  };
}

export async function clearGridQuickFind(page, gridDef) {
  await page.evaluate((def) => {
    const visible = (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const root =
      document.querySelector(`[data-id="${def.dataSetRoot}"]`) ||
      [...document.querySelectorAll('[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]')]
        .find((e) => (e.getAttribute('data-id') || '').includes(def.dataSetRoot.replace(/^dataSetRoot_/, '')));
    const searchScope = root || document;
    const search = [...searchScope.querySelectorAll('input,textarea,[contenteditable="true"],[role="textbox"],[role="searchbox"],[placeholder*="search" i],[placeholder*="quick find" i]')]
      .find(visible);
    if (!search) {
      window.getSelection?.().removeAllRanges?.();
      return false;
    }
    search.focus?.();
    if ('value' in search) {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      search.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (search.isContentEditable) {
      search.textContent = '';
      search.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    }
    window.getSelection?.().removeAllRanges?.();
    return true;
  }, gridDef);
  await page.keyboard.press('Enter').catch(() => {});
  await page.evaluate(() => window.getSelection?.().removeAllRanges?.()).catch(() => {});
  await page.waitForTimeout(1000);
}

export async function readNavigationState(page) {
  return page.evaluate(() => {
    let form = null;
    try {
      const P = window.Xrm?.Page;
      form = {
        entity: P?.data?.entity?.getEntityName?.() || null,
        id: (P?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
        dirty: P?.data?.entity?.getIsDirty?.() ?? null,
      };
    } catch {}
    return {
      title: document.title,
      href: location.href,
      form,
      bodyText: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 800),
    };
  });
}

export function renderGridInventoryMarkdown(inventory) {
  const lines = [
    '# Field Service Mobile grid capability inventory',
    '',
    `Title: \`${inventory.title || '(unknown)'}\``,
    '',
    '## Grids',
    '',
    '| Key | Label | Kind | Control name | Client API control type | DOM family | Helper route | data-id | Rows | Checkboxes | Avatar | Headers | Card labels | Visible labels | Banding hint | New command | Empty | Row clickable |',
    '|---|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const g of inventory.grids || []) {
    const c = g.capabilities || {};
    lines.push(`| ${g.key || ''} | ${g.expectedLabel || ''} | ${g.kind || ''} | ${g.controlName || ''} | ${g.clientApiControlType || ''} | ${g.domIdentity?.family || ''} | ${g.helperRoute || ''} | ${g.dataId || ''} | ${c.rowCount ?? ''} | ${Boolean(c.hasCheckboxes)} | ${Boolean(c.hasAvatar)} | ${Boolean(c.hasColumnHeaders)} | ${Boolean(c.hasCardColumnLabels)} | ${c.visibleColumnLabelCount ?? ''} | ${Boolean(c.hasAlternateBandingHint)} | ${Boolean(c.hasNewCommand)} | ${Boolean(c.hasEmptyState)} | ${Boolean(c.rowClickability)} |`);
  }
  if (inventory.missing?.length) {
    lines.push('', '## Missing expected grids', '');
    for (const m of inventory.missing) lines.push(`- ${m.key}: ${m.label} (${m.dataSetRoot}) controlType=${m.clientApiControlType || ''}`);
  }
  lines.push('', '## Sample rows', '');
  for (const g of inventory.grids || []) {
    lines.push(`### ${g.key || g.dataId}`, '');
    if (!g.sampleRows?.length) {
      lines.push('_No sample rows detected._', '');
      continue;
    }
    for (const row of g.sampleRows) lines.push(`- ${row.aria || row.text || row.dataId}`);
    lines.push('');
  }
  return lines.join('\n');
}
