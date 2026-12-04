

const BENIGN_FIELD = 'msdyn_milestraveled';
const BACK_SELECTOR = '[aria-label="Back"]';

import { sleep } from './util.mjs';

const FORM_READY_EXPR = `
  (() => {
    try {
      const fc = window.Xrm && window.Xrm.Page;
      if (fc && fc.data && fc.data.entity) {
        return {
          ready: true,
          entity: fc.data.entity.getEntityName(),
          attrs: fc.data.entity.attributes.getLength(),
          id: (fc.data.entity.getId() || '').replace(/[{}]/g, '').toLowerCase(),
          dirty: fc.data.entity.getIsDirty(),
          title: document.title,
        };
      }
    } catch (e) {}
    return { ready: false };
  })()
`;

const HOME_READY_EXPR = `
  (() => {
    const rows = [...document.querySelectorAll('[role="button"][aria-label]')]
      .filter(e => /booked/i.test(e.getAttribute('aria-label') || ''));
    const title = document.title || '';
    return {
      ready: rows.length > 0 || /bookable resource bookings?.*bookings/i.test(title),
      count: rows.length,
      title,
    };
  })()
`;

const FORM_FULLY_READY_EXPR = `
  (() => {
    try {
      const form = window.Xrm && window.Xrm.Page;
      const entity = form?.data?.entity;
      const attrs = entity?.attributes?.get?.() || [];
      const formType = form?.ui?.getFormType?.() || 0;
      return {
        ready: formType > 0 && attrs.length > 0,
        formType,
        entity: entity?.getEntityName?.() || null,
        id: (entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
        attrs: attrs.length,
        title: document.title,
      };
    } catch (error) {
      return { ready: false, error: String(error?.message || error) };
    }
  })()
`;

export class FsmBookingPage {
  /** @param {import('./eval-channel.mjs').CdpEvalChannel} channel */
  constructor(channel, { nativeDialogAdapter = null, backAction = null } = {}) {
    this.channel = channel;
    this.nativeDialogAdapter = nativeDialogAdapter;
    this.backAction = backAction;
    this.bookingRowAriaById = new Map();
  }

  /** Read the connectivity oracle aria-label, e.g. "Device Status: Connected". */
  connectivity() {
    return this.channel.aria('[data-id="offlineButton"]');
  }

  /** Wait until the Booking home surface is rendered, even while rows are still loading. */
  waitForHome(timeoutMs = 30000) {
    return this.channel.waitFor(HOME_READY_EXPR, {
      predicate: v => Boolean(v?.ready),
      timeoutMs,
      intervalMs: 400,
    });
  }

  /**
   * Ensure we're on the home bookings list. After a forced-sync relaunch FSM
   * often restores the last-viewed booking FORM, so tap Back until the list
   * renders. Returns { ok, backs }.
   */
  async ensureHome({ maxBacks = 5, perTryMs = 8000 } = {}) {
    await this.refreshDataNotification();
    await this.discardDirtyForm();
    let h = await this.waitForHome(perTryMs);
    if (h.ok) return { ok: true, backs: 0 };
    for (let i = 0; i < maxBacks; i++) {
      const back = await this.goBack();
      if (!back?.ok) {
        return {
          ok: false,
          backs: i,
          reason: 'back-action-ambiguous',
          back,
        };
      }
      await sleep(300);
      h = await this.waitForHome(perTryMs);
      if (h.ok) return { ok: true, backs: i + 1 };
      await this.dismissNavigationPrompts();
      h = await this.waitForHome(perTryMs);
      if (h.ok) return { ok: true, backs: i + 1 };
    }
    return { ok: false, backs: maxBacks };
  }

  async refreshDataNotification() {
    const refresh = await this.channel.eval(DATA_REFRESH_EXPR).catch((error) => ({
      ok: false,
      reason: error?.message || String(error),
    }));
    if (refresh?.ok) await sleep(1500);
    return refresh;
  }

  async discardDirtyForm() {
    const state = await this.channel.eval(FORM_READY_EXPR).catch(() => null);
    if (!state?.ready || !state.dirty) return { ok: true, skipped: 'form-clean-or-absent' };
    const discard = await this.channel.eval(TOP_DISCARD_EXPR).catch((error) => ({
      ok: false,
      reason: error?.message || String(error),
    }));
    if (!discard?.ok) return { ok: false, discard };
    await sleep(500);
    const prompts = await this.dismissNavigationPrompts();
    return { ok: true, discard, prompts };
  }

  async goBack() {
    if (this.backAction) {
      await this.backAction();
      return { ok: true, route: 'native-back' };
    }
    return this.channel.click(BACK_SELECTOR).catch((error) => ({
      ok: false,
      reason: error?.message || String(error),
    }));
  }

  async dismissNavigationPrompts({ timeoutMs = 5000, intervalMs = 250 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let nativeDialog = null;
    let leavePrompt = null;
    while (Date.now() < deadline) {
      if (this.nativeDialogAdapter) {
        const info = await this.nativeDialogAdapter.read().catch(() => null);
        if (info?.present && info.kind === 'unsaved-changes') {
          nativeDialog = await this.nativeDialogAdapter.act('confirm', {
            match: /^Discard changes$/i,
          });
        } else if (
          info?.present &&
          /leave this page\?/i.test(`${info.title || ''} ${info.message || ''}`)
        ) {
          leavePrompt = await this.nativeDialogAdapter.act('confirm', {
            match: /^OK$/i,
          });
        }
      }
      leavePrompt = await this.channel.eval(LEAVE_PAGE_OK_EXPR).catch(() => leavePrompt);
      if (leavePrompt?.ok) break;
      if (nativeDialog?.ok) {
        await sleep(intervalMs);
        continue;
      }
      break;
    }
    return { ok: true, nativeDialog, leavePrompt };
  }

  /** Wait until the connectivity oracle reports Connected (sync settled). */
  async waitForConnected(timeoutMs = 120000) {
    return this.channel.waitFor(
      `(() => { const el=document.querySelector('[data-id="offlineButton"]'); return el ? (el.getAttribute('aria-label')||'') : ''; })()`,
      { predicate: v => typeof v === 'string' && /Connected/i.test(v), timeoutMs, intervalMs: 1000 },
    );
  }

  async triggerCheckForUpdates(timeoutMs = 30_000) {
    const opened = await this.channel.eval(`
      (() => {
        const button = document.querySelector('[data-id="offlineButton"]');
        if (!button) return { ok: false, reason: 'offline-status-button-unavailable' };
        button.click();
        return { ok: true, aria: button.getAttribute('aria-label') };
      })()
    `);
    if (!opened?.ok) return opened;
    const command = await this.channel.waitFor(`
      (() => {
        const visible = (element) => {
          const rect = element?.getBoundingClientRect?.();
          return !!rect && rect.width > 2 && rect.height > 2 &&
            rect.right > 0 && rect.bottom > 0 &&
            rect.left < window.innerWidth && rect.top < window.innerHeight;
        };
        const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
        const button = [...document.querySelectorAll('[role="button"],button,[aria-label]')]
          .filter(visible)
          .find((element) =>
            /check for updates|rechercher.*mises?.*jour|vérifier.*mises?.*jour/i.test(
              norm(element.getAttribute('aria-label') || element.textContent)
            )
          );
        if (!button) return { ok: false, reason: 'check-for-updates-unavailable' };
        if (button.getAttribute('aria-disabled') === 'true' || button.disabled) {
          return { ok: false, reason: 'check-for-updates-disabled' };
        }
        button.click();
        return {
          ok: true,
          label: norm(button.getAttribute('aria-label') || button.textContent),
        };
      })()
    `, {
      predicate: (value) => value?.ok,
      timeoutMs,
      intervalMs: 300,
    });
    return command.ok
      ? { ok: true, route: 'offline-status-drawer', opened, command: command.value }
      : { ok: false, reason: 'check-for-updates-unavailable', opened, command };
  }

  /** Open the Device Status drawer and classify the rendered sync state. */
  async readSyncHealth({ close = true, timeoutMs = 15_000 } = {}) {
    const opened = await this.channel.eval(`
      (() => {
        if (/Sync status/i.test(document.body.innerText || '')) return { ok: true, alreadyOpen: true };
        const button = document.querySelector('[data-id="offlineButton"]');
        if (!button) return { ok: false, reason: 'offline-status-button-unavailable' };
        button.click();
        return { ok: true };
      })()
    `);
    if (!opened?.ok) return { ...opened, state: 'unknown' };
    const read = await this.channel.waitFor(`
      (() => {
        const body = String(document.body.innerText || '').replace(/\\s+/g, ' ').trim();
        if (!/Sync status/i.test(body)) return null;
        const restart = [...document.querySelectorAll('[role="button"],button')].some((element) =>
          /^restart$/i.test(String(element.getAttribute('aria-label') || element.textContent || '').trim())
        );
        return {
          text: body.match(/Sync status\\s+(.+?)\\s+(Sync details|Downloaded data)/i)?.[1]?.trim() || null,
          errorCode: body.match(/Error code:\\s*(\\d+)/i)?.[1] || null,
          restart,
        };
      })()
    `, { predicate: (value) => !!value, timeoutMs, intervalMs: 300 });
    if (close) await this.closeOfflineStatusDrawer().catch(() => {});
    if (!read.ok) return { ok: false, reason: 'sync-status-not-rendered', state: 'unknown' };
    const { text, errorCode, restart } = read.value;
    const failed = restart || !!errorCode || /couldn.?t finish|couldn.?t complete|error/i.test(text || '');
    const state = failed ? 'error' : /^[^a-z]*ready/i.test(text || '') ? 'ready' : 'syncing';
    return { ok: true, state, text, errorCode, restartAvailable: restart };
  }

  /** Press the drawer's Restart action after a failed download and wait for Ready. */
  async recoverSyncError({ timeoutMs = 180_000 } = {}) {
    const before = await this.readSyncHealth({ close: false });
    if (before.state !== 'error') {
      await this.closeOfflineStatusDrawer().catch(() => {});
      return { ok: before.state === 'ready', recovered: false, before };
    }
    const clicked = await this.channel.eval(`
      (() => {
        const button = [...document.querySelectorAll('[role="button"],button')].find((element) =>
          /^restart$/i.test(String(element.getAttribute('aria-label') || element.textContent || '').trim())
        );
        if (!button) return { ok: false, reason: 'restart-unavailable' };
        button.click();
        return { ok: true };
      })()
    `);
    if (!clicked?.ok) return { ok: false, recovered: false, before, clicked };
    await sleep(2000);
    const started = Date.now();
    let after = null;
    while (Date.now() - started < timeoutMs) {
      after = await this.readSyncHealth({ close: false, timeoutMs: 10_000 }).catch(() => null);
      if (after?.state === 'ready') break;
      await sleep(3000);
    }
    await this.closeOfflineStatusDrawer().catch(() => {});
    return { ok: after?.state === 'ready', recovered: true, before, after, elapsedMs: Date.now() - started };
  }

  async closeOfflineStatusDrawer() {
    return this.channel.eval(`
      (() => {
        const visible = (element) => {
          const rect = element?.getBoundingClientRect?.();
          return !!rect && rect.width > 2 && rect.height > 2 &&
            rect.right > 0 && rect.bottom > 0 &&
            rect.left < window.innerWidth && rect.top < window.innerHeight;
        };
        const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
        const button = [...document.querySelectorAll('[role="button"],button,[aria-label]')]
          .filter(visible)
          .find((element) => /^(close|fermer)$/i.test(
            norm(element.getAttribute('aria-label') || element.textContent)
          ));
        if (!button) return { ok: true, alreadyClosed: true };
        button.click();
        return { ok: true, closed: true };
      })()
    `);
  }

  waitForOfflineRecord(id, timeoutMs = 120000) {
    const normalizedId = String(id || '').replace(/[{}]/g, '').toLowerCase();
    return this.channel.waitFor(`
      (async () => {
        try {
          const row = await window.Xrm.WebApi.offline.retrieveRecord(
            'bookableresourcebooking',
            ${JSON.stringify(normalizedId)},
            '?$select=bookableresourcebookingid,name,starttime'
          );
          return {
            ok: true,
            id: (row.bookableresourcebookingid || '').replace(/[{}]/g, '').toLowerCase(),
            name: row.name || null,
            starttime: row.starttime || null,
          };
        } catch (error) {
          return { ok: false, error: String(error?.message || error) };
        }
      })()
    `, {
      predicate: (value) => value?.ok && value.id === normalizedId,
      timeoutMs,
      intervalMs: 1000,
    });
  }

  waitForOfflineBookingsByPrefix(prefix, {
    minCount = 2,
    timeoutMs = 120000,
    top = 100,
  } = {}) {
    const normalizedPrefix = String(prefix || '');
    return this.channel.waitFor(`
      (async () => {
        try {
          const result = await window.Xrm.WebApi.offline.retrieveMultipleRecords(
            'bookableresourcebooking',
            '?$select=bookableresourcebookingid,name,starttime&$orderby=starttime desc&$top=${Number(top)}'
          );
          const records = (result.entities || [])
            .map((row) => ({
              id: String(row.bookableresourcebookingid || '').replace(/[{}]/g, '').toLowerCase(),
              name: row.name || null,
              starttime: row.starttime || null,
            }))
            .filter((row) => row.id && row.name?.startsWith(${JSON.stringify(normalizedPrefix)}));
          return { ok: records.length >= ${Number(minCount)}, source: 'offline', records };
        } catch (error) {
          return { ok: false, source: 'offline', records: [], error: String(error?.message || error) };
        }
      })()
    `, {
      predicate: (value) => value?.ok && value.records?.length >= minCount,
      timeoutMs,
      intervalMs: 1000,
    });
  }

  async dismissUnavailableRecord() {
    return this.channel.eval(`
      (() => {
        const visible = (element) => {
          const rect = element?.getBoundingClientRect?.();
          return !!rect && rect.width > 2 && rect.height > 2;
        };
        const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
        const body = norm(document.body?.innerText || document.body?.textContent);
        if (!/record is unavailable|requested record was not found/i.test(body)) {
          return { ok: true, skipped: 'unavailable-record-not-present' };
        }
        const button = [...document.querySelectorAll('button,[role="button"]')]
          .filter(visible)
          .find((element) => /^(?:ok|close)$/i.test(norm(
            element.getAttribute('aria-label') || element.innerText || element.textContent
          )));
        if (!button) return { ok: false, reason: 'unavailable-record-dismiss-unavailable' };
        button.click();
        return { ok: true, action: norm(button.getAttribute('aria-label') || button.textContent) };
      })()
    `);
  }

  /**
   * Open the booking whose row aria-label contains `startText` (e.g. "07:00 AM").
   * Waits for the form to be Xrm-ready. Returns { ok, elapsedMs, id, title }.
   */
  async openBookingByStart(startText, timeoutMs = 45000) {
    const t0 = Date.now();
    const clicked = await this.channel.findByAria(startText);
    if (!clicked || !clicked.ok) return { ok: false, reason: 'row-not-found', startText };
    const ready = await this.waitForBookingFullyReady({ timeoutMs });
    return {
      ok: ready.ok,
      elapsedMs: Date.now() - t0,
      id: ready.value?.id ?? null,
      title: ready.value?.title ?? null,
      aria: clicked.aria,
    };
  }

  async openBookingByName(name, {
    expectedId = null,
    timeoutMs = 45000,
  } = {}) {
    const started = Date.now();
    const home = await this.ensureHome();
    if (!home.ok) {
      return { ok: false, reason: 'booking-list-unavailable', name, home };
    }
    const row = await this.channel.waitFor(`
      (() => {
        const expected = ${JSON.stringify(String(name || ''))};
        const visible = (element) => {
          const rect = element?.getBoundingClientRect?.();
          return !!rect && rect.width > 2 && rect.height > 2 &&
            rect.right > 0 && rect.bottom > 0 &&
            rect.left < window.innerWidth && rect.top < window.innerHeight;
        };
        const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
        const element = [...document.querySelectorAll('[role="button"][aria-label]')]
          .filter(visible)
          .find((candidate) => norm(candidate.getAttribute('aria-label')).includes(expected));
        return element
          ? { ok: true, aria: norm(element.getAttribute('aria-label')) }
          : { ok: false, reason: 'booking-row-not-visible' };
      })()
    `, {
      predicate: (value) => value?.ok,
      timeoutMs,
      intervalMs: 500,
    });
    if (!row.ok) {
      return {
        ok: false,
        reason: 'booking-row-not-visible',
        name,
        home,
        row,
        elapsedMs: Date.now() - started,
      };
    }
    const clicked = await this.channel.findByAria(name);
    if (!clicked?.ok) {
      return { ok: false, reason: 'booking-row-click-failed', name, row, clicked };
    }
    const ready = await this.waitForBookingFullyReady({
      expectedId,
      timeoutMs,
    });
    return {
      ok: ready.ok,
      reason: ready.ok ? null : 'booking-form-not-ready',
      route: 'booking-list-row',
      source: 'offline-ui',
      name,
      id: ready.value?.id ?? null,
      title: ready.value?.title ?? null,
      aria: clicked.aria,
      home,
      elapsedMs: Date.now() - started,
    };
  }

  async readVisibleBookingRows() {
    return this.channel.eval(`
      (() => {
        const visible = (element) => {
          const rect = element?.getBoundingClientRect?.();
          return !!rect && rect.width > 2 && rect.height > 2 &&
            rect.right > 0 && rect.bottom > 0 &&
            rect.left < window.innerWidth && rect.top < window.innerHeight;
        };
        return [...document.querySelectorAll('[role="button"][aria-label]')]
          .filter(visible)
          .filter((element) =>
            element.hasAttribute('data-testid') &&
            /AgendaCell__agendaItemContent/.test(element.className || '')
          )
          .map((element) => ({
            aria: element.getAttribute('aria-label'),
            testId: element.getAttribute('data-testid'),
          }));
      })()
    `);
  }

  async clickBookingRow(aria) {
    return this.channel.eval(`
      (() => {
        const expected = ${JSON.stringify(String(aria || ''))};
        const element = [...document.querySelectorAll('[role="button"][aria-label]')]
          .find((candidate) => candidate.getAttribute('aria-label') === expected);
        if (!element) return { ok: false, reason: 'booking-row-not-visible' };
        element.scrollIntoView({ block: 'center' });
        element.click();
        return { ok: true, aria: expected };
      })()
    `);
  }

  async selectBookingDate(starttime, timeoutMs = 15_000) {
    return this.channel.waitFor(`
      (() => {
        const target = new Date(${JSON.stringify(starttime)});
        if (!Number.isFinite(target.getTime())) return { ok: false, reason: 'invalid-booking-starttime' };
        const sameDay = (left, right) =>
          left.getFullYear() === right.getFullYear() &&
          left.getMonth() === right.getMonth() &&
          left.getDate() === right.getDate();
        const visible = (element) => {
          const rect = element?.getBoundingClientRect?.();
          return !!rect && rect.width > 2 && rect.height > 2;
        };
        const buttons = [...document.querySelectorAll('[role="button"][aria-label]')].filter(visible);
        let button = null;
        if (sameDay(target, new Date())) {
          button = buttons.find((element) => /^Today\\b/i.test(element.getAttribute('aria-label') || ''));
        }
        if (!button) {
          button = buttons.find((element) => {
            const aria = element.getAttribute('aria-label') || '';
            if (!/^Number of records:/i.test(aria)) return false;
            const parsed = new Date(aria.replace(/^Number of records:\\s*\\d+\\s*on\\s*/i, '').replace(/^(?:Today|Yesterday)\\s*-\\s*/i, ''));
            return Number.isFinite(parsed.getTime()) && sameDay(parsed, target);
          });
        }
        if (!button) return { ok: false, reason: 'booking-date-button-not-visible' };
        button.click();
        return { ok: true, aria: button.getAttribute('aria-label') };
      })()
    `, {
      predicate: (value) => value?.ok,
      timeoutMs,
      intervalMs: 300,
    });
  }

  async scrollBookingListNext() {
    return this.channel.eval(`
      (() => {
        const row = [...document.querySelectorAll('[role="button"][aria-label][data-testid]')]
          .find((element) => /AgendaCell__agendaItemContent/.test(element.className || ''));
        let container = row?.parentElement || null;
        while (container && container !== document.body) {
          if (container.scrollHeight > container.clientHeight + 10) break;
          container = container.parentElement;
        }
        if (!container || container === document.body) {
          return { ok: false, reason: 'booking-list-scroll-container-unavailable' };
        }
        const before = container.scrollTop;
        const max = Math.max(0, container.scrollHeight - container.clientHeight);
        container.scrollTop = Math.min(max, before + Math.max(200, Math.round(container.clientHeight * 0.8)));
        return {
          ok: container.scrollTop > before,
          before,
          after: container.scrollTop,
          max,
          done: container.scrollTop >= max,
        };
      })()
    `);
  }

  async openBookingFromListById(id, timeoutMs = 45000) {
    const started = Date.now();
    const normalizedId = String(id || '').replace(/[{}]/g, '').toLowerCase();
    const offline = await this.waitForOfflineRecord(normalizedId, timeoutMs);
    if (!offline.ok) {
      return {
        ok: false,
        reason: 'record-not-available-offline',
        source: 'offline-readiness',
        offline,
        elapsedMs: Date.now() - started,
      };
    }
    const home = await this.ensureHome();
    if (!home.ok) return { ok: false, reason: 'booking-list-unavailable', home, offline };
    let selectedDate = await this.selectBookingDate(offline.value.starttime);
    if (!selectedDate.ok) {
      const rows = await this.readVisibleBookingRows().catch(() => []);
      if (!rows?.length) {
        return { ok: false, reason: 'booking-date-not-visible', offline, home, selectedDate };
      }
      selectedDate = {
        ok: true,
        skipped: 'agenda-rows-already-rendered',
        selectionFailure: selectedDate,
      };
    }
    await sleep(500);

    const cachedAria = this.bookingRowAriaById.get(normalizedId);
    const attempts = [];
    const visibleRows = new Map();
    const candidateAttempts = new Map();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remainingMs = deadline - Date.now();
      const currentRows = await this.readVisibleBookingRows();
      for (const row of currentRows || []) visibleRows.set(row.aria, row);
      const candidate = cachedAria && (candidateAttempts.get(cachedAria) || 0) < 20
        ? { aria: cachedAria, cached: true }
        : (currentRows || []).find((row) =>
            (candidateAttempts.get(row.aria) || 0) < 3 &&
            ![...this.bookingRowAriaById.entries()]
              .some(([recordId, aria]) => recordId !== normalizedId && aria === row.aria)
          );
      if (!candidate) {
        const scroll = await this.scrollBookingListNext();
        attempts.push({ scroll });
        if (!scroll.ok || scroll.done) break;
        await sleep(300);
        continue;
      }
      candidateAttempts.set(candidate.aria, (candidateAttempts.get(candidate.aria) || 0) + 1);
      const clicked = await this.clickBookingRow(candidate.aria);
      if (!clicked.ok) {
        if (candidate.cached) this.bookingRowAriaById.delete(normalizedId);
        attempts.push({ aria: candidate.aria, clicked });
        if (candidate.cached) {
          await sleep(500);
          continue;
        }
        continue;
      }
      const ready = await this.waitForBookingFullyReady({
        timeoutMs: Math.min(15_000, remainingMs),
      });
      const observedId = ready.value?.id ?? null;
      attempts.push({ aria: candidate.aria, clicked, ready: ready.ok, observedId });
      if (ready.ok && observedId) {
        this.bookingRowAriaById.set(observedId, candidate.aria);
        candidateAttempts.set(candidate.aria, 3);
      }
      if (ready.ok && observedId === normalizedId) {
        return {
          ok: true,
          route: 'booking-list-row',
          source: 'offline-ui',
          id: observedId,
          name: offline.value.name,
          aria: candidate.aria,
          home,
          attempts,
          elapsedMs: Date.now() - started,
        };
      }
      const back = await this.backToHome(Math.min(30_000, Math.max(5_000, deadline - Date.now())));
      if (!back.ok) {
        return { ok: false, reason: 'booking-list-recovery-failed', offline, attempts, back };
      }
      await this.selectBookingDate(offline.value.starttime);
      await sleep(500);
    }
    return {
      ok: false,
      reason: 'offline-booking-not-rendered-in-list',
      offline,
      visibleRows: [...visibleRows.values()],
      attempts,
      elapsedMs: Date.now() - started,
    };
  }

  async primeBookingRows(ids, timeoutMs = 120000) {
    const mappings = [];
    for (const id of ids) {
      const opened = await this.openBookingFromListById(id, timeoutMs);
      if (!opened.ok) return { ok: false, mappings, failed: opened };
      mappings.push({ id: opened.id, aria: opened.aria, name: opened.name });
      const home = await this.backToHome(30_000);
      if (!home.ok) return { ok: false, mappings, failed: home };
    }
    return { ok: true, mappings };
  }

  /** Compatibility alias; navigation remains a rendered Booking-list click. */
  openBookingById(id, timeoutMs = 45000) {
    return this.openBookingFromListById(id, timeoutMs);
  }

  async waitForBookingFullyReady({
    expectedEntity = 'bookableresourcebooking',
    expectedId = null,
    timeoutMs = 45_000,
    stableProbes = 3,
    settleMs = 1500,
  } = {}) {
    const normalizedId = expectedId
      ? String(expectedId).replace(/[{}]/g, '').toLowerCase()
      : null;
    let lastCount = -1;
    let stable = 0;
    const ready = await this.channel.waitFor(FORM_FULLY_READY_EXPR, {
      predicate: (value) => {
        if (
          !value?.ready ||
          value.entity !== expectedEntity ||
          (normalizedId && value.id !== normalizedId)
        ) {
          stable = 0;
          lastCount = -1;
          return false;
        }
        if (value.attrs === lastCount) {
          stable++;
        } else {
          stable = 0;
          lastCount = value.attrs;
        }
        return stable >= stableProbes;
      },
      timeoutMs,
      intervalMs: 400,
    });
    if (ready.ok) await sleep(settleMs);
    return {
      ...ready,
      settleMs: ready.ok ? settleMs : 0,
    };
  }

  /** Current record id (lowercased, no braces) or null. */
  async recordId() {
    const v = await this.channel.eval(FORM_READY_EXPR);
    return v?.id ?? null;
  }

  /** Dirty the benign field to a rep-specific value. Returns {ok, dirty, value}. */
  dirtyBenignField(value) {
    return this.channel.eval(`
      (() => {
        const a = window.Xrm.Page.getAttribute(${JSON.stringify(BENIGN_FIELD)});
        if (!a) return { ok:false, reason:'no-attr' };
        const before = a.getValue();
        a.setValue(${JSON.stringify(value)});
        a.fireOnChange();
        return { ok:true, dirty: window.Xrm.Page.data.entity.getIsDirty(), before, value: a.getValue() };
      })()
    `);
  }

  /**
   * Inject an async OnSave handler that awaits `ms` before resolving. Stashed on
   * window so it can be removed later. Whether the platform AWAITS a
   * promise-returning OnSave is build-dependent — the experiment measures it.
   */
  injectOnSaveDelay(ms) {
    return this.channel.eval(`
      (() => {
        window.__upsyncDelay = ${JSON.stringify(ms)};
        window.__upsyncDelayHandler = async function (ctx) {
          await new Promise(r => setTimeout(r, window.__upsyncDelay));
        };
        window.Xrm.Page.data.entity.addOnSave(window.__upsyncDelayHandler);
        return { ok:true, ms: window.__upsyncDelay };
      })()
    `);
  }

  /** Remove the injected OnSave handler if present. */
  clearOnSaveDelay() {
    return this.channel.eval(`
      (() => {
        if (window.__upsyncDelayHandler) {
          try { window.Xrm.Page.data.entity.removeOnSave(window.__upsyncDelayHandler); } catch (e) {}
          window.__upsyncDelayHandler = null;
          return { ok:true, removed:true };
        }
        return { ok:true, removed:false };
      })()
    `);
  }

  /**
   * Save the form and measure save-return (ms) INSIDE the page via
   * performance.now() — this resolves after the LOCAL write (offline-first),
   * plus any awaited async OnSave work. Returns { ok, ms, error? }.
   */
  save(timeoutMs = 30000) {
    return this.channel.eval(`
      (async () => {
        const t0 = performance.now();
        const validationFailure = (error) => {
          const missingRequired = [];
          try {
            window.Xrm.Page.data.entity.attributes.forEach((attribute) => {
              if (attribute.getRequiredLevel?.() !== 'required') return;
              const value = attribute.getValue?.();
              const missing = value == null || value === '' || (Array.isArray(value) && value.length === 0);
              if (missing) missingRequired.push(attribute.getName?.() || null);
            });
          } catch {}
          return { error: String((error && error.message) || error), missingRequired };
        };
        const failures = [];
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            await window.Xrm.Page.data.save();
            return {
              ok:true,
              ms: Math.round(performance.now() - t0),
              attempts: attempt,
              transientValidationRetry: attempt > 1,
              failures,
            };
          } catch (error) {
            const failure = validationFailure(error);
            failures.push({ attempt, ...failure });
            const retryable =
              attempt === 1 &&
              failure.missingRequired.length === 0 &&
              /please make sure all the field requirements are met/i.test(failure.error);
            if (!retryable) {
              return {
                ok:false,
                ms: Math.round(performance.now() - t0),
                attempts: attempt,
                ...failure,
                failures,
              };
            }
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
        }
        return { ok:false, ms: Math.round(performance.now() - t0), error:'save-attempts-exhausted', failures };
      })()
    `, timeoutMs);
  }

  /** Tap Back until the home list is visible. Returns { ok, elapsedMs, backs }. */
  async backToHome(timeoutMs = 30000, maxBacks = 3) {
    const t0 = Date.now();
    let lastClick = null;
    const probeMs = Math.max(1000, Math.floor(timeoutMs / maxBacks / 2));
    const initialHome = await this.waitForHome(Math.min(1_000, probeMs));
    if (initialHome.ok) {
      return { ok: true, elapsedMs: Date.now() - t0, backs: 0, alreadyHome: true };
    }
    for (let i = 0; i < maxBacks; i++) {
      lastClick = await this.goBack();
      if (!lastClick?.ok) {
        const home = await this.waitForHome(Math.min(1_000, probeMs));
        if (home.ok) {
          return { ok: true, elapsedMs: Date.now() - t0, backs: i, alreadyHome: true };
        }
        return {
          ok: false,
          elapsedMs: Date.now() - t0,
          backs: i,
          reason: 'back-action-ambiguous',
          back: lastClick,
        };
      }
      await sleep(300);
      let home = await this.waitForHome(probeMs);
      if (home.ok) return { ok: true, elapsedMs: Date.now() - t0, backs: i + 1 };
      await this.dismissNavigationPrompts();
      home = await this.waitForHome(probeMs);
      if (home.ok) return { ok: true, elapsedMs: Date.now() - t0, backs: i + 1 };
    }
    return { ok: false, elapsedMs: Date.now() - t0, backs: maxBacks, reason: lastClick?.reason || 'home-not-ready' };
  }
}

export { BENIGN_FIELD, BACK_SELECTOR };

const LEAVE_PAGE_OK_EXPR = `
  (() => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return !!rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
    const dialog = [...document.querySelectorAll(
      '[role="dialog"],[role="alertdialog"],[id^="modalDialogRoot_"],[id^="DialogContainer__"]'
    )]
      .filter(visible)
      .find((element) => /leave this page\\?/i.test(norm(
        element.getAttribute('aria-label') ||
        element.getAttribute('title') ||
        element.innerText ||
        element.textContent
      )));
    const button = dialog && [...dialog.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .find((element) => /^ok$/i.test(norm(
        element.getAttribute('aria-label') || element.innerText || element.textContent
      )));
    if (!button) return { ok: false, reason: 'leave-page-ok-unavailable' };
    button.click();
    return { ok: true, route: 'webview' };
  })()
`;

const TOP_DISCARD_EXPR = `
  (() => {
    const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
    const button = [...document.querySelectorAll('button,[role="button"]')]
      .filter((element) => {
        const rect = element?.getBoundingClientRect?.();
        return !!rect && rect.width > 2 && rect.height > 2 &&
          rect.top >= 0 && rect.top < window.innerHeight * 0.25 &&
          rect.right > 0 && rect.left < window.innerWidth;
      })
      .find((element) => /^discard(?: changes)?$/i.test(norm(
        element.getAttribute('aria-label') || element.innerText || element.textContent
      )));
    if (!button) return { ok: false, reason: 'top-discard-unavailable' };
    button.click();
    return { ok: true };
  })()
`;

const DATA_REFRESH_EXPR = `
  (() => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return !!rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
    const message = [...document.querySelectorAll('[data-id="global-notification-message"],div,span')]
      .filter(visible)
      .find((element) => /your data is up to date\\.\\s*please refresh to see updates/i.test(
        norm(element.innerText || element.textContent)
      ));
    if (!message) return { ok: false, skipped: 'data-refresh-not-present' };
    const button = [...document.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .find((element) => /^refresh$/i.test(norm(
        element.getAttribute('aria-label') || element.innerText || element.textContent
      )));
    if (!button) return { ok: false, reason: 'data-refresh-action-unavailable' };
    button.click();
    return { ok: true, action: 'Refresh' };
  })()
`;
