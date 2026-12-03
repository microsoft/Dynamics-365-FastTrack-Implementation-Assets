import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { BOOKING_AGENDA_ROW_SELECTOR, readListSurface } from './list-surface.mjs';

export class AgendaControlHandler {
  constructor({ page, table, router }) {
    this.page = page;
    this.table = table;
    this.router = router;
    this.route = 'agenda-control';
  }

  inventory() {
    return readListSurface(this.page, { table: this.table });
  }

  async rows({ timeoutMs = 15_000 } = {}) {
    const started = Date.now();
    let inventory = null;
    const discovered = new Map();
    let stagnantPasses = 0;
    let passes = 0;
    while (Date.now() - started < timeoutMs) {
      inventory = await this.inventory();
      if (!inventory.ok) return actionFailure('agenda-unavailable', { inventory });
      const beforeCount = discovered.size;
      for (const row of inventory.rows) {
        discovered.set(normalizeRowKey(row), row);
      }
      stagnantPasses = discovered.size === beforeCount ? stagnantPasses + 1 : 0;
      passes += 1;
      if (discovered.size && stagnantPasses >= 3) {
        await setAgendaScroll(this.page, 'start');
        await this.page.waitForTimeout(300);
        return actionSuccess({
          rows: [...discovered.values()],
          count: discovered.size,
          inventory,
          passes,
          elapsedMs: Date.now() - started,
        });
      }
      const scroll = await setAgendaScroll(this.page, 'next');
      if (scroll.done && discovered.size) {
        await setAgendaScroll(this.page, 'start');
        await this.page.waitForTimeout(300);
        return actionSuccess({
          rows: [...discovered.values()],
          count: discovered.size,
          inventory,
          scroll,
          passes,
          elapsedMs: Date.now() - started,
        });
      }
      if (passes >= 30) break;
      await this.page.waitForTimeout(300);
    }
    return actionFailure('agenda-rows-not-ready', {
      rows: [...discovered.values()],
      count: discovered.size,
      inventory,
      elapsedMs: Date.now() - started,
    });
  }

  previousDay() {
    return clickCalendarAction(this.page, 'Go to previous day');
  }

  nextDay() {
    return clickCalendarAction(this.page, 'Go to next day');
  }

  async today() {
    const picker = await this.openDatePicker();
    if (!picker.ok) return picker;
    const selected = await this.page.evaluate(() => {
      const current = [...document.querySelectorAll('button')]
        .find((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 2 && rect.height > 2 &&
            String(element.textContent || '').replace(/\s+/g, ' ').trim() === 'Today';
        });
      if (!current) return { ok: false, reason: 'today-command-unavailable' };
      current.click();
      return { ok: true, text: 'Today' };
    });
    if (!selected.ok) return selected;
    await this.page.waitForTimeout(500);
    return actionSuccess({ selected, inventory: await this.inventory() });
  }

  async availableViews() {
    const opened = await openViewPicker(this.page);
    if (!opened.ok) return opened;
    const views = await this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      return [...document.querySelectorAll('[role="listitem"]')]
        .filter(visible)
        .map((element) => ({
          aria: norm(element.getAttribute('aria-label')),
          text: norm(element.innerText || element.textContent),
        }))
        .filter((item) => /^(agenda|day|map)\b/i.test(item.aria || item.text));
    });
    await this.page.keyboard.press('Escape').catch(() => {});
    return actionSuccess({ views, names: views.map((view) => viewName(view)) });
  }

  async selectView(view, { timeoutMs = 30_000 } = {}) {
    const target = normalizeView(view);
    if (!target) return actionFailure('unsupported-calendar-view', { view });
    const opened = await openViewPicker(this.page);
    if (!opened.ok) return opened;
    const clicked = await this.page.evaluate((targetView) => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const option = [...document.querySelectorAll('[role="listitem"]')]
        .filter(visible)
        .find((element) => norm(element.getAttribute('aria-label') || element.innerText || element.textContent)
          .startsWith(targetView));
      if (!option) return { ok: false, reason: 'calendar-view-option-unavailable', view: targetView };
      option.click();
      return { ok: true, view: targetView };
    }, target);
    if (!clicked.ok) return clicked;
    const started = Date.now();
    let surface = null;
    while (Date.now() - started < timeoutMs) {
      surface = await readListSurface(this.page, {
        table: this.table,
        requestedRenderer: target === 'agenda' ? null : 'booking-calendar-control',
      });
      if (surface.ok && surface.mode === target) {
        return actionSuccess({ view: target, surface, elapsedMs: Date.now() - started });
      }
      await this.page.waitForTimeout(500);
    }
    return actionFailure('calendar-view-switch-timeout', { view: target, surface });
  }

  async openDatePicker() {
    const clicked = await this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const picker = [...document.querySelectorAll('[role="menuitem"][aria-label^="Day Picker"]')]
        .find(visible);
      if (!picker) return { ok: false, reason: 'day-picker-unavailable' };
      picker.click();
      return { ok: true, aria: picker.getAttribute('aria-label') };
    });
    if (!clicked.ok) return clicked;
    const started = Date.now();
    while (Date.now() - started < 5_000) {
      const state = await this.readDatePicker();
      if (state.ok) return { ...state, opened: clicked };
      await this.page.waitForTimeout(150);
    }
    return actionFailure('date-picker-not-open', { opened: clicked });
  }

  readDatePicker() {
    return this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element?.getBoundingClientRect?.();
        return Boolean(rect && rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight);
      };
      const header = [...document.querySelectorAll('[aria-label*="select to change the month"]')]
        .find(visible);
      if (!header) return { ok: false, reason: 'date-picker-not-open' };
      const group = header.closest('[role="group"]');
      const dates = [...group.querySelectorAll('button[aria-label*=","]')]
        .filter((button) => button.closest('[role="gridcell"]')?.getAttribute('aria-hidden') !== 'true')
        .map((button) => ({
          aria: button.getAttribute('aria-label'),
          selected: button.closest('[role="gridcell"]')?.getAttribute('aria-selected') === 'true',
          current: button.closest('[role="gridcell"]')?.getAttribute('aria-current') === 'date',
        }));
      return {
        ok: true,
        month: String(header.textContent || '').trim(),
        previousMonth: group.querySelector('button[title^="Go to previous month"]')?.getAttribute('title') || null,
        nextMonth: group.querySelector('button[title^="Go to next month"]')?.getAttribute('title') || null,
        selectedDate: dates.find((date) => date.selected)?.aria || null,
        today: dates.find((date) => date.current)?.aria || null,
        dates,
      };
    });
  }

  async changeMonth(direction) {
    const normalized = String(direction || '').trim().toLowerCase();
    if (!['previous', 'next'].includes(normalized)) {
      return actionFailure('unsupported-month-direction', { direction });
    }
    let before = await this.readDatePicker();
    if (!before.ok) before = await this.openDatePicker();
    if (!before.ok) return before;
    const clicked = await this.page.evaluate((monthDirection) => {
      const header = [...document.querySelectorAll('[aria-label*="select to change the month"]')]
        .find((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 2 && rect.height > 2;
        });
      const group = header?.closest('[role="group"]');
      const button = group?.querySelector(`button[title^="Go to ${monthDirection} month"]`);
      if (!button) return { ok: false, reason: 'month-command-unavailable', direction: monthDirection };
      button.click();
      return { ok: true, title: button.getAttribute('title') };
    }, normalized);
    if (!clicked.ok) return clicked;
    const started = Date.now();
    let after = null;
    while (Date.now() - started < 5_000) {
      after = await this.readDatePicker();
      if (after.ok && after.month !== before.month) {
        return actionSuccess({ direction: normalized, before, after, clicked });
      }
      await this.page.waitForTimeout(150);
    }
    return actionFailure('month-change-timeout', { direction: normalized, before, after, clicked });
  }

  async selectDate(date) {
    const target = dateAria(date);
    if (!target) return actionFailure('invalid-date', { date });
    let picker = await this.readDatePicker();
    if (!picker.ok) picker = await this.openDatePicker();
    if (!picker.ok) return picker;
    const targetDate = date instanceof Date ? date : new Date(date);
    const targetMonth = targetDate.getFullYear() * 12 + targetDate.getMonth();
    let currentMonth = parsePickerMonth(picker.month);
    let changes = 0;
    while (Number.isFinite(currentMonth) && currentMonth !== targetMonth && changes < 36) {
      const changed = await this.changeMonth(currentMonth < targetMonth ? 'next' : 'previous');
      if (!changed.ok) return changed;
      picker = changed.after;
      currentMonth = parsePickerMonth(picker.month);
      changes += 1;
    }
    const clicked = await this.page.evaluate((aria) => {
      const button = [...document.querySelectorAll(`button[aria-label="${CSS.escape(aria)}"]`)]
        .find((element) => element.closest('[role="gridcell"]')?.getAttribute('aria-hidden') !== 'true');
      if (!button) return { ok: false, reason: 'date-unavailable', aria };
      button.click();
      return { ok: true, aria };
    }, target);
    if (!clicked.ok) return clicked;
    await this.page.waitForTimeout(500);
    const inventory = await this.inventory();
    return actionSuccess({ date: target, clicked, inventory, monthChanges: changes });
  }

  async openRow(match = null, { timeoutMs = 30_000 } = {}) {
    const before = await this.inventory();
    const started = Date.now();
    let clicked = null;
    while (Date.now() - started < timeoutMs) {
      clicked = await clickVisibleAgendaRow(this.page, match);
      if (clicked.ok) break;
      if (clicked.count === 0) {
        await this.page.waitForTimeout(300);
        continue;
      }
      const scroll = await setAgendaScroll(this.page, 'next');
      if (scroll.done) break;
      await this.page.waitForTimeout(300);
    }
    if (!clicked.ok) return clicked;
    const context = await waitForRecordContext(
      this.page,
      this.table,
      Math.max(1, timeoutMs - (Date.now() - started)),
    );
    return context.ok
      ? actionSuccess({ before, clicked, context })
      : actionFailure('record-open-timeout', { before, clicked, context });
  }

  showAs(renderer, options = {}) {
    return this.router.switchRenderer(renderer, options);
  }
}

async function clickVisibleAgendaRow(page, match) {
  return page.evaluate(({ needle, rowSelector }) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 && rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const rows = [...document.querySelectorAll(rowSelector)]
      .filter(visible);
    const target = norm(needle);
    const row = needle
      ? rows.find((element) => norm(
        `${element.getAttribute('aria-label') || ''} ${element.innerText || element.textContent || ''}`
      ).includes(target))
      : rows[0];
    if (!row) return { ok: false, reason: 'booking-row-unavailable', count: rows.length };
    const rect = row.getBoundingClientRect();
    row.click();
    return {
      ok: true,
      aria: row.getAttribute('aria-label'),
      text: String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim(),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  }, { needle: match, rowSelector: BOOKING_AGENDA_ROW_SELECTOR });
}

async function setAgendaScroll(page, direction) {
  return page.evaluate(({ requestedDirection, rowSelector }) => {
    const rows = [...document.querySelectorAll(rowSelector)];
    const candidates = new Set();
    for (const row of rows) {
      let current = row.parentElement;
      while (current && current !== document.body) {
        const style = getComputedStyle(current);
        if (
          /(auto|scroll)/i.test(style.overflowY) &&
          current.scrollHeight > current.clientHeight + 2
        ) {
          candidates.add(current);
        }
        current = current.parentElement;
      }
    }
    if (!candidates.size && typeof getComputedStyle === 'function') {
      for (const element of document.querySelectorAll('*')) {
        const style = getComputedStyle(element);
        if (
          /(auto|scroll)/i.test(style.overflowY) &&
          element.scrollHeight > element.clientHeight + 2 &&
          element.clientWidth > window.innerWidth * 0.7
        ) {
          candidates.add(element);
        }
      }
    }
    const scroller = [...candidates].sort((left, right) => {
      const leftContainsRows = rows.some((row) => left.contains(row)) ? 1 : 0;
      const rightContainsRows = rows.some((row) => right.contains(row)) ? 1 : 0;
      return (
        rightContainsRows - leftContainsRows ||
        (right.scrollHeight - right.clientHeight) - (left.scrollHeight - left.clientHeight)
      );
    })[0] || null;
    if (!scroller) {
      return { ok: false, reason: 'agenda-scroll-container-unavailable', done: true };
    }
    const before = scroller.scrollTop;
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (requestedDirection === 'start') {
      scroller.scrollTop = 0;
    } else {
      scroller.scrollTop = Math.min(max, before + Math.max(120, Math.round(scroller.clientHeight * 0.75)));
    }
    const after = scroller.scrollTop;
    return {
      ok: true,
      before,
      after,
      max,
      done: requestedDirection === 'next' && (after >= max - 1 || after === before),
    };
  }, { requestedDirection: direction, rowSelector: BOOKING_AGENDA_ROW_SELECTOR });
}

function normalizeRowKey(row) {
  return `${row?.aria || ''} ${row?.text || ''}`.replace(/\s+/g, ' ').trim().toLowerCase();
}

async function clickCalendarAction(page, aria) {
  const target = page.getByRole('menuitem', { name: aria, exact: true }).last();
  if (!await target.count()) return actionFailure('calendar-action-unavailable', { aria });
  await target.click({ force: true });
  await page.waitForTimeout(500);
  return actionSuccess({ aria });
}

async function waitForRecordContext(page, table, timeoutMs) {
  const started = Date.now();
  let context = null;
  while (Date.now() - started < timeoutMs) {
    context = await page.evaluate(() => {
      try {
        const entity = window.Xrm?.Page?.data?.entity;
        return {
          ok: Boolean(entity?.getEntityName?.() && entity?.getId?.()),
          entity: entity?.getEntityName?.() || null,
          id: String(entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase() || null,
        };
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    }).catch(() => null);
    if (context?.ok && (!table || context.entity === table)) {
      return { ...context, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(500);
  }
  return { ...(context || {}), ok: false, elapsedMs: Date.now() - started };
}

async function openViewPicker(page) {
  const clicked = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const picker = [...document.querySelectorAll('[role="button"][aria-label^="View Picker"][aria-label*="Currently selected"]')]
      .find(visible);
    if (!picker) return { ok: false, reason: 'view-picker-unavailable' };
    picker.click();
    return { ok: true, aria: picker.getAttribute('aria-label') };
  });
  if (!clicked.ok) return clicked;
  await page.waitForTimeout(400);
  return actionSuccess({ opened: clicked });
}

function normalizeView(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'daily') return 'day';
  return ['agenda', 'day', 'map'].includes(normalized) ? normalized : null;
}

function viewName(view) {
  const value = String(view.aria || view.text || '').trim().toLowerCase();
  if (value.startsWith('agenda')) return 'agenda';
  if (value.startsWith('day')) return 'day';
  if (value.startsWith('map')) return 'map';
  return value;
}

function dateAria(value) {
  if (typeof value === 'string' && /^\d{1,2},\s+[A-Za-z]+,\s+\d{4}$/.test(value.trim())) {
    return value.trim();
  }

  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return `${date.getDate()}, ${date.toLocaleString('en-US', { month: 'long' })}, ${date.getFullYear()}`;
}

function parsePickerMonth(value) {
  const parsed = new Date(`1 ${String(value || '').trim()}`);
  return Number.isFinite(parsed.getTime())
    ? parsed.getFullYear() * 12 + parsed.getMonth()
    : Number.NaN;
}
