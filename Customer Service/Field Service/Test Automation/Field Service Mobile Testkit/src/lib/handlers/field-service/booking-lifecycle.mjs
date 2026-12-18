import { actionFailure, actionSuccess } from '../../core/result.mjs';

export const BOOKING_STATUS = Object.freeze({
  scheduled: {
    key: 'scheduled',
    label: 'Scheduled',
    id: 'f16d80d1-fd07-4237-8b69-187a11eb75f9',
  },
  traveling: {
    key: 'traveling',
    label: 'Traveling',
    id: '976869c4-f187-4680-9a5a-a9dade8e9636',
  },
  inprogress: {
    key: 'inprogress',
    label: 'In Progress',
    id: '53f39908-d08a-4d9c-90e8-907fd7bec07d',
  },
  completed: {
    key: 'completed',
    label: 'Completed',
    id: 'c33410b9-1abe-4631-b4e9-6e4a1113af34',
  },
});

export class BookingLifecycleHandler {
  constructor({ page, form, controls, reacquire = null, statuses = {} }) {
    this.statuses = statuses;
    this.bindRuntime({ page, form, controls, reacquire });
  }

  bindRuntime({
    page = this.page,
    form = this.form,
    controls = this.controls,
    reacquire = this.reacquire,
  } = {}) {
    this.page = page;
    this.form = form;
    this.controls = controls;
    this.reacquire = reacquire;
    return this;
  }

  async readLocal() {
    const context = await this.form.context();
    if (!context.ok || context.entity !== 'bookableresourcebooking') {
      return actionFailure('booking-form-unavailable', { context });
    }
    const [status, start, arrival, end, travelDuration] = await Promise.all([
      this.form.getAttribute('bookingstatus'),
      this.form.getAttribute('starttime'),
      this.form.getAttribute('msdyn_actualarrivaltime'),
      this.form.getAttribute('endtime'),
      this.form.getAttribute('msdyn_actualtravelduration'),
    ]);
    const lookup = Array.isArray(status.value) ? status.value[0] : null;
    return actionSuccess({
      context,
      status: {
        id: normalizeId(lookup?.id),
        label: lookup?.name || status.formatted || null,
      },
      timing: {
        starttime: start.value ?? null,
        actualArrivalTime: arrival.value ?? null,
        endtime: end.value ?? null,
        actualTravelDuration: travelDuration.value ?? null,
      },
    });
  }

  async transition(statusMatch, {
    save = true,
    completionMinutes = 45,
    timeoutMs = 90_000,
  } = {}) {
    const status = resolveBookingStatus(statusMatch, this.statuses);
    if (!status) return actionFailure('unknown-booking-status', { status: statusMatch });
    let before;
    let reacquired = null;
    try {
      before = await this.readLocal();
    } catch (error) {
      if (
        typeof this.reacquire !== 'function' ||
        !/Target page, context or browser has been closed/i.test(String(error?.message || error))
      ) {
        throw error;
      }
      reacquired = await this.reacquire();
      before = await this.readLocal();
    }
    if (!before.ok) return before;

    const selected = await this.#selectStatus(status, { timeoutMs });
    if (!selected.ok) return actionFailure(selected.reason, { before, status, selected, reacquired });

    let completionTiming = null;
    if (status.key === 'completed') {
      const start = await this.form.getAttribute('starttime');
      if (!start.ok || !start.value) {
        return actionFailure('booking-starttime-unavailable', { before, status, selected, start });
      }
      const endtime = new Date(new Date(start.value).getTime() + completionMinutes * 60_000);
      completionTiming = await this.form.setAttribute('endtime', endtime.toISOString());
      if (!completionTiming.ok) {
        return actionFailure('booking-endtime-precondition-failed', {
          before,
          status,
          selected,
          completionTiming,
        });
      }
    }

    if (!save) {
      return actionSuccess({ before, status, selected, completionTiming, reacquired });
    }
    const saved = await this.controls.save();
    if (!saved.ok) {
      return actionFailure('booking-save-command-failed', {
        before,
        status,
        selected,
        completionTiming,
        reacquired,
        saved,
      });
    }
    if ((saved.pageClosed || this.page.isClosed?.()) && this.reacquire) {
      await this.reacquire();
    }
    const settled = await this.#waitForSavedStatus(status.id, { timeoutMs });
    return settled.ok
      ? actionSuccess({
        before,
        status,
        selected,
        completionTiming,
        reacquired,
        saved,
        after: settled.state,
        elapsedMs: settled.elapsedMs,
      })
      : actionFailure(settled.reason, {
        before,
        status,
        selected,
        completionTiming,
        reacquired,
        saved,
        after: settled.state,
        elapsedMs: settled.elapsedMs,
      });
  }

  async save({ timeoutMs = 30_000 } = {}) {
    const before = await this.readLocal();
    if (!before.ok) return before;
    const saved = await this.controls.save();
    if (!saved.ok) return actionFailure('booking-save-command-failed', { before, saved });
    const started = Date.now();
    let after = null;
    while (Date.now() - started < timeoutMs) {
      after = await this.readLocal();
      if (after.ok && !after.context.dirty) {
        return actionSuccess({ before, saved, after, elapsedMs: Date.now() - started });
      }
      await this.page.waitForTimeout(300);
    }
    return actionFailure('booking-save-settle-timeout', {
      before,
      saved,
      after,
      elapsedMs: Date.now() - started,
    });
  }

  async readServer({ requestTimeoutMs = 15_000 } = {}) {
    const local = await this.readLocal();
    if (!local.ok) return local;
    return this.page.evaluate(async ({ id, timeoutMs }) => {
      try {
        const query =
          '?$select=_bookingstatus_value,starttime,endtime,' +
          'msdyn_actualarrivaltime,msdyn_actualtravelduration,modifiedon';
        const row = await withTimeout(
          window.Xrm.WebApi.online.retrieveRecord(
            'bookableresourcebooking',
            id,
            query,
          ),
          timeoutMs,
          'booking-server-read',
        );
        return {
          ok: true,
          id,
          status: {
            id: String(row._bookingstatus_value || '').replace(/[{}]/g, '').toLowerCase() || null,
            label: row['_bookingstatus_value@OData.Community.Display.V1.FormattedValue'] || null,
          },
          timing: {
            starttime: row.starttime ?? null,
            actualArrivalTime: row.msdyn_actualarrivaltime ?? null,
            endtime: row.endtime ?? null,
            actualTravelDuration: row.msdyn_actualtravelduration ?? null,
            modifiedon: row.modifiedon ?? null,
          },
        };
      } catch (error) {
        return { ok: false, reason: 'booking-server-read-failed', error: String(error?.message || error) };
      }
      function withTimeout(promise, ms, label) {
        let timer;
        return Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
          }),
        ]).finally(() => clearTimeout(timer));
      }
    }, { id: local.context.id, timeoutMs: requestTimeoutMs });
  }

  async readOfflineRecord(id, {
    select = '_bookingstatus_value,starttime,endtime,msdyn_actualarrivaltime,msdyn_actualtravelduration',
    requestTimeoutMs = 10_000,
  } = {}) {
    const bookingId = normalizeId(id);
    if (!bookingId) return actionFailure('booking-id-required');
    return this.page.evaluate(async ({ recordId, columns, timeoutMs }) => {
      try {
        const offline = window.Xrm?.WebApi?.offline;
        if (!offline?.retrieveRecord) {
          return { ok: false, reason: 'offline-webapi-unavailable', id: recordId };
        }
        const row = await withTimeout(
          offline.retrieveRecord(
            'bookableresourcebooking',
            recordId,
            `?$select=${columns}`,
          ),
          timeoutMs,
          'booking-offline-read',
        );
        return {
          ok: true,
          id: recordId,
          status: {
            id: String(row._bookingstatus_value || '').replace(/[{}]/g, '').toLowerCase() || null,
            label: row['_bookingstatus_value@OData.Community.Display.V1.FormattedValue'] || null,
          },
          timing: {
            starttime: row.starttime ?? null,
            actualArrivalTime: row.msdyn_actualarrivaltime ?? null,
            endtime: row.endtime ?? null,
            actualTravelDuration: row.msdyn_actualtravelduration ?? null,
          },
        };
      } catch (error) {
        return {
          ok: false,
          reason: 'booking-offline-read-failed',
          id: recordId,
          error: String(error?.message || error),
        };
      }
      function withTimeout(promise, ms, label) {
        let timer;
        return Promise.race([
          promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
          }),
        ]).finally(() => clearTimeout(timer));
      }
    }, { recordId: bookingId, columns: select, timeoutMs: requestTimeoutMs });
  }

  async waitForOfflineRecord(id, {
    status = null,
    timeoutMs = 5 * 60_000,
    intervalMs = 2_000,
  } = {}) {
    const expectedStatus = status == null ? null : resolveBookingStatus(status, this.statuses);
    if (status != null && !expectedStatus) {
      return actionFailure('unknown-booking-status', { status });
    }
    const started = Date.now();
    let state = null;
    let attempts = 0;
    while (Date.now() - started < timeoutMs) {
      attempts += 1;
      state = await this.readOfflineRecord(id);
      if (
        state.ok &&
        (!expectedStatus || normalizeId(state.status?.id) === expectedStatus.id)
      ) {
        return actionSuccess({
          expectedStatus,
          state,
          attempts,
          elapsedMs: Date.now() - started,
        });
      }
      await this.page.waitForTimeout(intervalMs);
    }
    return actionFailure('booking-offline-hydration-timeout', {
      id: normalizeId(id),
      expectedStatus,
      state,
      attempts,
      elapsedMs: Date.now() - started,
    });
  }

  async waitForServerStatus(statusMatch, {
    timeoutMs = 5 * 60_000,
    intervalMs = 2_000,
  } = {}) {
    const expected = resolveBookingStatus(statusMatch, this.statuses);
    if (!expected) return actionFailure('unknown-booking-status', { status: statusMatch });
    const started = Date.now();
    let state = null;
    while (Date.now() - started < timeoutMs) {
      state = await this.readServer();
      if (state.ok && normalizeId(state.status?.id) === expected.id) {
        return actionSuccess({ expected, state, elapsedMs: Date.now() - started });
      }
      await this.page.waitForTimeout(intervalMs);
    }
    return actionFailure('booking-server-status-timeout', {
      expected,
      state,
      elapsedMs: Date.now() - started,
    });
  }

  async #selectStatus(status, { timeoutMs }) {
    await this.#dismissDrawer();
    const general = await this.form.openTab('General').catch((error) =>
      actionFailure('booking-general-tab-open-failed', {
        error: String(error?.message || error),
      })
    );
    if (!general.ok) {
      return actionFailure('booking-general-tab-unavailable', { status, general });
    }
    await this.page.waitForTimeout(750);
    const field = await waitForStableVisibleCentre(
      this.page,
      '[data-id="bookingstatus.fieldControl_container"]',
      Math.min(timeoutMs, 60_000),
    );
    if (!field) return actionFailure('booking-status-control-unavailable', { status });
    await this.controls.tapCoordinates(field.x, field.y);

    const optionDataIds = [
      `CC_BookingStatusControl_PanelOption_${status.id}`,
      `booking-status-mobile-option-${status.id}`,
    ];
    const selector = optionDataIds.map((dataId) => `[data-id="${dataId}"]`).join(', ');
    const option = await findBookingStatusOption(
      this.page,
      optionDataIds,
      Math.min(timeoutMs, 10_000),
    );
    if (!option) {
      const visibleOptions = await this.page.evaluate(() =>
        [...document.querySelectorAll(
          '[data-id^="CC_BookingStatusControl_PanelOption_"], ' +
          '[data-id^="booking-status-mobile-option-"]',
        )].map((element) => ({
          dataId: element.getAttribute('data-id'),
          aria: element.getAttribute('aria-label'),
          text: String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim(),
        }))
      );
      return actionFailure('booking-status-option-unavailable', {
        status,
        selector,
        visibleOptions,
      });
    }
    await option.locator.click({ timeout: 10_000 });
    await this.page.waitForTimeout(750);
    await this.#dismissDrawer();
    return actionSuccess({ status, field, option: option.evidence });
  }

  async #dismissDrawer() {
    const backdrop = await visibleCentre(this.page, '.fui-OverlayDrawer__backdrop');
    if (!backdrop) return actionSuccess({ dismissed: false });
    await this.controls.tapCoordinates(backdrop.x, backdrop.y);
    await this.page.waitForTimeout(300);
    return actionSuccess({ dismissed: true });
  }

  async #waitForSavedStatus(expectedId, { timeoutMs }) {
    const started = Date.now();
    let state = null;
    while (Date.now() - started < timeoutMs) {
      state = await this.readLocal();
      if (
        state.ok &&
        !state.context.dirty &&
        normalizeId(state.status?.id) === normalizeId(expectedId)
      ) {
        return actionSuccess({ state, elapsedMs: Date.now() - started });
      }
      await this.page.waitForTimeout(300);
    }
    return actionFailure('booking-save-settle-timeout', {
      state,
      elapsedMs: Date.now() - started,
    });
  }
}

export function resolveBookingStatus(value, statuses = {}) {
  const normalized = String(value?.key || value?.label || value || '')
    .replace(/[\s_-]+/g, '')
    .toLowerCase();
  const configured = Object.values(BOOKING_STATUS).map((status) => {
    const override = Object.entries(statuses).find(([key]) =>
      key.replace(/[\s_-]+/g, '').toLowerCase() === status.key);
    if (!override) return status;
    const id = normalizeId(override[1]);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)
      || id === '00000000-0000-0000-0000-000000000000') {
      return { ...status, id: null };
    }
    return { ...status, id };
  });
  return configured.find((status) => status.id && (
    (normalized === 'travelling' && status.key === 'traveling') ||
    normalized === status.key ||
    normalized === status.label.replace(/\s+/g, '').toLowerCase() ||
    normalizeId(value?.id || value) === status.id
  )) || null;
}

function normalizeId(value) {
  return String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
}

async function waitForStableVisibleCentre(page, selector, timeoutMs, {
  stableMs = 500,
  tolerance = 4,
} = {}) {
  const started = Date.now();
  let previous = null;
  let stableSince = 0;
  while (Date.now() - started < timeoutMs) {
    const current = await visibleCentre(page, selector);
    if (current && previous &&
        Math.abs(current.x - previous.x) <= tolerance &&
        Math.abs(current.y - previous.y) <= tolerance) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince >= stableMs) return current;
    } else {
      stableSince = 0;
    }
    previous = current;
    await page.waitForTimeout(150);
  }
  return null;
}

async function findBookingStatusOption(page, dataIds, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    for (const dataId of dataIds) {
      const locator = page.locator(`[data-id="${dataId}"]`).first();
      if (!(await locator.count())) continue;
      await locator.scrollIntoViewIfNeeded().catch(() => {});
      if (!(await locator.isVisible().catch(() => false))) continue;
      const box = await locator.boundingBox();
      return {
        locator,
        evidence: {
          dataId,
          bounds: box ? {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
          } : null,
        },
      };
    }
    await page.waitForTimeout(250);
  }
  return null;
}

async function waitForVisibleCentre(page, selector, timeoutMs) {
  const started = Date.now();
  let target = null;
  while (Date.now() - started < timeoutMs) {
    target = await visibleCentre(page, selector);
    if (target) return target;
    await page.waitForTimeout(200);
  }
  return null;
}

function visibleCentre(page, selector) {
  return page.evaluate((targetSelector) => {
    const candidates = [...document.querySelectorAll(targetSelector)];
    const element = candidates.find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      if (!(rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight)) {
        return false;
      }
      const hit = document.elementFromPoint(x, y);
      return hit === candidate || candidate.contains(hit);
    });
    if (!element) return null;
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = element.getBoundingClientRect();
    return {
      selector: targetSelector,
      dataId: element.getAttribute('data-id'),
      aria: element.getAttribute('aria-label'),
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
    };
  }, selector);
}
