export const BOOKING_AGENDA_ROW_SELECTOR = [
  '[role="button"][aria-label^="Status:"]',
  '[role="button"][aria-label][data-testid][class*="AgendaCell__agendaItemContent"]',
].join(',');

export async function readListSurface(page, {
  table = null,
  requestedRenderer = null,
  scope = null,
} = {}) {
  return page.evaluate(({ expectedTable, requested, expectedScope, bookingRowSelector }) => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return Boolean(rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight);
    };
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const rect = (element) => {
      const value = element?.getBoundingClientRect?.();
      return value ? {
        x: Math.round(value.x),
        y: Math.round(value.y),
        width: Math.round(value.width),
        height: Math.round(value.height),
      } : null;
    };
    const scopeRoot = (() => {
      if (!expectedScope) return null;
      const candidates = [...document.querySelectorAll('[data-id],[data-lp-id]')];
      return candidates.find((element) =>
        (expectedScope.dataId && element.getAttribute('data-id') === expectedScope.dataId) ||
        (expectedScope.lpId && element.getAttribute('data-lp-id') === expectedScope.lpId)
      ) || null;
    })();
    if (expectedScope && !scopeRoot) {
      return {
        ok: false,
        reason: 'list-scope-unavailable',
        table: expectedTable,
        requestedRenderer: requested,
        scope: expectedScope,
        title: document.title,
      };
    }
    const visibleElements = (selector) => {
      const matches = [
        ...(scopeRoot?.matches?.(selector) ? [scopeRoot] : []),
        ...(scopeRoot ? scopeRoot.querySelectorAll(selector) : document.querySelectorAll(selector)),
      ];
      return [...new Set(matches)].filter(visible);
    };

    const selectedViewPicker = visibleElements('[aria-label^="View Picker"][aria-label*="Currently selected"]')[0] || null;
    const selectedViewLabel = norm(selectedViewPicker?.getAttribute('aria-label'));
    const selectedView = selectedViewLabel
      .match(/^View Picker\s+(.+?)\s+Currently selected$/i)?.[1]
      ?.trim()
      ?.toLowerCase() || null;
    const agendaPicker = selectedView === 'agenda'
      ? selectedViewPicker
      : visibleElements('[aria-label="View Picker"]').find((element) =>
        /^agenda$/i.test(norm(element.innerText || element.textContent)));
    const previousDay = visibleElements('[role="menuitem"][aria-label="Go to previous day"]')[0];
    const nextDay = visibleElements('[role="menuitem"][aria-label="Go to next day"]')[0];
    const dayPicker = visibleElements('[role="menuitem"][aria-label^="Day Picker"]')[0];
    const readonlyRoot = visibleElements('[data-id="entity_control_container"]').find((root) =>
      root.querySelector('[data-id="entity_control-GridList"],[data-id^="entity_control-ListItem_"]'));
    const oneGridRoot =
      visibleElements('[data-id$="-powerapps_onegrid_control_container"]')[0] ||
      visibleElements('[data-lp-id*="PowerAppsOneGrid"]')[0];
    const datasetRoot = visibleElements('[data-id^="dataSetRoot_"]')[0] || null;
    const bookingRows = visibleElements(bookingRowSelector).map((element) => ({
      aria: norm(element.getAttribute('aria-label')),
      text: norm(element.innerText || element.textContent).slice(0, 240),
      rect: rect(element),
    }));
    const readonlyRows = readonlyRoot
      ? visibleElements.call(null, '[data-id^="entity_control-ListItem_"]').map((element) => ({
        dataId: element.getAttribute('data-id'),
        aria: norm(element.getAttribute('aria-label')),
        text: norm(element.innerText || element.textContent).slice(0, 240),
        rect: rect(element),
      }))
      : [];

    const hasCalendar = Boolean(selectedViewPicker || agendaPicker || (previousDay && nextDay && dayPicker));
    let route = 'unsupported-list-control';
    let family = null;
    let mode = null;
    if (readonlyRoot) {
      route = 'readonly-grid-control';
      family = 'MscrmControls.Grid.ReadOnlyGrid';
    } else if (oneGridRoot) {
      route = 'powerapps-grid-control';
      family = 'Microsoft.PowerApps.PowerAppsOneGrid';
    } else if (hasCalendar && requested === 'booking-calendar-control') {
      route = 'booking-calendar-control';
      family = 'Microsoft.Dynamics.FieldService.BookingCalendarControl';
      mode = selectedView || (agendaPicker ? 'agenda' : 'calendar');
    } else if (agendaPicker) {
      route = 'agenda-control';
      family = 'Microsoft.Dynamics.FieldService.Agenda';
      mode = 'agenda';
    } else if (hasCalendar) {
      route = 'booking-calendar-control';
      family = 'Microsoft.Dynamics.FieldService.BookingCalendarControl';
      mode = selectedView || 'calendar';
    } else if (datasetRoot && !expectedScope) {
      route = 'powerapps-grid-control';
      family = 'Microsoft.PowerApps.PowerAppsOneGrid';
      mode = 'dataset-root-fallback';
    }

    return {
      ok: route !== 'unsupported-list-control',
      route,
      family,
      mode,
      table: expectedTable,
      requestedRenderer: requested,
      scope: expectedScope,
      title: document.title,
      view: selectedViewLabel || norm(agendaPicker?.getAttribute('aria-label') || agendaPicker?.textContent),
      dataSetRoot: datasetRoot?.getAttribute('data-id') || null,
      roots: {
        dataset: datasetRoot ? {
          dataId: datasetRoot.getAttribute('data-id'),
          lp: datasetRoot.getAttribute('data-lp-id'),
          rect: rect(datasetRoot),
        } : null,
        readonly: readonlyRoot ? {
          dataId: readonlyRoot.getAttribute('data-id'),
          className: String(readonlyRoot.className || ''),
          rect: rect(readonlyRoot),
        } : null,
        oneGrid: oneGridRoot ? {
          dataId: oneGridRoot.getAttribute('data-id'),
          lp: oneGridRoot.getAttribute('data-lp-id'),
          rect: rect(oneGridRoot),
        } : null,
      },
      capabilities: {
        previousDay: Boolean(previousDay),
        nextDay: Boolean(nextDay),
        dayPicker: Boolean(dayPicker),
        bookingRows: bookingRows.length,
        readonlyRows: readonlyRows.length,
      },
      rows: bookingRows.length ? bookingRows : readonlyRows,
    };
  }, {
    expectedTable: normalizeTable(table),
    requested: normalizeRenderer(requestedRenderer),
    expectedScope: normalizeScope(scope),
    bookingRowSelector: BOOKING_AGENDA_ROW_SELECTOR,
  });
}

export async function switchListRenderer(page, renderer, {
  timeoutMs = 30_000,
  table = null,
} = {}) {
  const target = rendererLabel(renderer);
  if (!target) {
    return { ok: false, reason: 'unsupported-renderer', renderer };
  }

  await page.keyboard.press('Escape').catch(() => {});
  const actions = await clickFloatingCommandLauncher(page);
  if (!actions.ok) {
    return { ok: false, reason: 'actions-button-unavailable', renderer };
  }
  await page.waitForTimeout(700);
  const showAs = await clickVisibleRole(page, 'menuitem', 'Show As', { timeoutMs: 5_000 });
  if (!showAs.ok) {
    return { ok: false, reason: 'show-as-command-unavailable', renderer };
  }

  const option = await clickVisibleRole(page, 'menuitem', target, { timeoutMs: 5_000 });
  if (!option.ok) {
    return { ok: false, reason: 'renderer-option-unavailable', renderer, target };
  }

  const started = Date.now();
  let surface = null;
  while (Date.now() - started < timeoutMs) {
    surface = await readListSurface(page, {
      table,
      requestedRenderer: normalizeRenderer(renderer),
    }).catch(() => null);
    if (surface?.ok && rendererMatches(surface, renderer)) {
      return {
        ok: true,
        renderer: normalizeRenderer(renderer),
        target,
        elapsedMs: Date.now() - started,
        surface,
      };
    }
    await page.waitForTimeout(500);
  }
  return {
    ok: false,
    reason: 'renderer-switch-timeout',
    renderer: normalizeRenderer(renderer),
    target,
    surface,
  };
}

export function normalizeRenderer(value) {
  const text = String(value || '').trim().toLowerCase();
  if (/read.?only/.test(text)) return 'readonly-grid-control';
  if (/booking.?calendar/.test(text)) return 'booking-calendar-control';
  if (/agenda/.test(text)) return 'agenda-control';
  if (/power.?apps|onegrid/.test(text)) return 'powerapps-grid-control';
  return text || null;
}

function rendererLabel(renderer) {
  const normalized = normalizeRenderer(renderer);
  if (normalized === 'readonly-grid-control') return 'Read Only Grid';
  if (normalized === 'booking-calendar-control' || normalized === 'agenda-control') {
    return 'Booking Calendar Control';
  }
  return null;
}

function rendererMatches(surface, renderer) {
  const normalized = normalizeRenderer(renderer);
  if (normalized === 'booking-calendar-control') {
    return surface.route === 'booking-calendar-control' || surface.route === 'agenda-control';
  }
  return surface.route === normalized;
}

function normalizeTable(value) {
  return value == null ? null : String(value).trim().toLowerCase();
}

function normalizeScope(value) {
  if (!value) return null;
  return {
    dataId: value.dataId || null,
    lpId: value.lpId || null,
  };
}

async function clickFloatingCommandLauncher(page) {
  const launcher = await page.evaluate(() => {
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const candidates = [...document.querySelectorAll('button,[role="button"],a[role="button"]')]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const label = norm(
          element.getAttribute('aria-label') ||
          element.getAttribute('title') ||
          element.innerText ||
          element.textContent,
        );
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return {
          element,
          label,
          rect,
          cx,
          cy,
          actionable:
            rect.width > 2 &&
            rect.height > 2 &&
            cx >= 0 &&
            cy >= 0 &&
            cx < window.innerWidth &&
            cy < window.innerHeight &&
            element.getAttribute('aria-disabled') !== 'true' &&
            (hit === element || element.contains(hit)),
        };
      })
      .filter((candidate) => candidate.actionable && /^(?:actions|more commands|command menu)$/i.test(candidate.label))
      .sort((left, right) =>
        right.rect.bottom - left.rect.bottom ||
        right.rect.right - left.rect.right
      );
    const candidate = candidates[0];
    if (!candidate) {
      return {
        ok: false,
        available: [...document.querySelectorAll('button,[role="button"],a[role="button"]')]
          .map((element) => norm(
            element.getAttribute('aria-label') ||
            element.getAttribute('title') ||
            element.innerText ||
            element.textContent,
          ))
          .filter(Boolean),
      };
    }
    return {
      ok: true,
      label: candidate.label,
      x: Math.round(candidate.cx),
      y: Math.round(candidate.cy),
      rect: {
        x: Math.round(candidate.rect.x),
        y: Math.round(candidate.rect.y),
        width: Math.round(candidate.rect.width),
        height: Math.round(candidate.rect.height),
      },
    };
  });
  if (!launcher.ok) return launcher;
  await page.mouse.click(launcher.x, launcher.y);
  return launcher;
}

async function clickVisibleRole(page, role, label, { timeoutMs = 2_000 } = {}) {
  const started = Date.now();
  let result = null;
  while (Date.now() - started < timeoutMs) {
    result = await page.evaluate(({ targetRole, targetLabel }) => {
      const hasLayout = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          element.getAttribute('aria-hidden') !== 'true' &&
          !element.closest('[aria-hidden="true"]');
      };
      const inViewport = (element) => {
        const rect = element.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        if (!(rect.width > 2 && rect.height > 2 &&
          x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) {
          return false;
        }
        const hit = document.elementFromPoint(x, y);
        return hit === element || element.contains(hit);
      };
      const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const candidates = [...document.querySelectorAll(`[role="${targetRole}"]`)]
        .filter(hasLayout)
        .filter((element) => element.getAttribute('aria-disabled') !== 'true');
      const matches = candidates.filter((candidate) =>
        norm(candidate.getAttribute('aria-label')) === targetLabel ||
        norm(candidate.innerText || candidate.textContent) === targetLabel);
      const element = matches.filter(inViewport).at(-1);
      if (!element) {
        return {
          ok: false,
          available: candidates.map((candidate) =>
            norm(candidate.getAttribute('aria-label') || candidate.innerText || candidate.textContent)),
        };
      }
      element.scrollIntoView({ block: 'center', inline: 'nearest' });
      const rect = element.getBoundingClientRect();
      element.click();
      return {
        ok: true,
        label: targetLabel,
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      };
    }, { targetRole: role, targetLabel: label });
    if (result.ok) return result;
    await page.waitForTimeout(150);
  }
  return result || { ok: false, available: [] };
}
