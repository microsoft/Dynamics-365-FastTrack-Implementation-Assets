import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { cleanupDirtyFormBeforeNavigation } from '../../core/playwright-mobile-overlays.mjs';
import { captureMobileScriptErrorDialog } from '../dialogs/mobile-script-error.mjs';
import { arrangeBookingDispatch } from '../../journeys/booking-dispatch-arrangement.mjs';
import { triggerSyncViaDeepLink } from '../sync/sync-trigger.mjs';

const BOOKING = 'bookableresourcebooking';

export class BookingJourneyHandler {
  constructor({
    page,
    form,
    list,
    chrome,
    fixture,
    notifications,
    dialogs,
    lifecycle,
    workOrder,
  }) {
    this.fixture = fixture || {};
    this.notifications = notifications;
    this.dialogs = dialogs;
    this.lifecycle = lifecycle;
    this.workOrder = workOrder;
    this.bindRuntime({ page, form, list, chrome });
  }

  async dispatch({
    namePrefix = this.fixture.journey?.bookingNamePrefix || 'FSM M3',
    pushTimeoutMs = 15 * 60_000,
  } = {}) {
    if (!this.notifications) return actionFailure('notification-controller-unavailable');
    const dispatchBoundaryMs = Date.now();
    const staleNotifications = (await this.notifications.inventory())
      .filter(isDispatchNotification)
      .map(summarizeNotification);
    const prepared = await this.arrange({ namePrefix });
    if (!prepared.ok) return prepared;
    const arrangement = prepared.arrangement;
    const elapsedMs = Date.now() - dispatchBoundaryMs;
    let payload;
    try {
      payload = await this.notifications.waitForPayload({
        bookingId: arrangement.booking.id,
      }, {
        afterMs: dispatchBoundaryMs,
        timeoutMs: Math.max(1, pushTimeoutMs - elapsedMs),
      });
    } catch (error) {
      return actionFailure('booking-dispatch-payload-timeout', {
        arrangement,
        error: String(error?.message || error),
        observed: error?.observed || [],
      });
    }
    let notification;
    try {
      notification = await this.notifications.waitForPush(
        /you(?:'|’)ve been booked on a work order/i,
        {
          includeExisting: true,
          afterMs: Math.max(dispatchBoundaryMs, (payload.observedAtMs || dispatchBoundaryMs) - 2_000),
          timeoutMs: Math.max(1, pushTimeoutMs - (Date.now() - dispatchBoundaryMs)),
        },
      );
    } catch (error) {
      return actionFailure('booking-dispatch-notification-timeout', {
        arrangement,
        payload,
        error: String(error?.message || error),
        observed: error?.observed || [],
      });
    }
    return actionSuccess({
      arrangement,
      notification,
      notificationCorrelation: {
        dispatchBoundaryMs,
        staleNotifications,
        payload,
      },
      booking: new BookingJourneyRecord({
        journey: this,
        lifecycle: this.lifecycle,
        workOrder: this.workOrder,
        notification,
        notificationCorrelation: {
          dispatchBoundaryMs,
          staleNotifications,
          payload,
        },
        arrangement,
      }),
    });
  }

  async arrange({
    namePrefix = this.fixture.journey?.bookingNamePrefix || 'FSM M3',
  } = {}) {
    let arrangement;
    const arrangementAttempts = [];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        arrangement = await arrangeBookingDispatch({
          orgUrl: this.fixture.org?.url,
          tenantId: this.fixture.org?.tenantId,
          resourceId: this.fixture.resource?.id,
          statusId: this.fixture.statuses?.Scheduled,
          namePrefix,
        });
        break;
      } catch (error) {
        const message = String(error?.message || error);
        arrangementAttempts.push({ attempt, error: message });
        const transient = /fetch failed|network|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(message);
        if (!transient || attempt === 3) {
          return actionFailure('booking-dispatch-arrangement-failed', {
            error: message,
            attempts: arrangementAttempts,
          });
        }
        await this.page.waitForTimeout(attempt * 2_000);
      }
    }
    return actionSuccess({
      arrangement,
      booking: new BookingJourneyRecord({
        journey: this,
        lifecycle: this.lifecycle,
        workOrder: this.workOrder,
        arrangement,
      }),
    });
  }

  bindRuntime({
    page = this.page,
    form = this.form,
    list = this.list,
    chrome = this.chrome,
  } = {}) {
    this.page = page;
    this.form = form;
    this.list = list;
    this.chrome = chrome;
    return this;
  }

  async openFromAgenda({
    id,
    customer = null,
    status = null,
    starttime = null,
    timeoutMs = 45_000,
    settleMs = 1_000,
    forceHydration = false,
  } = {}) {
    const expectedId = normalizeId(id);
    if (!expectedId) return actionFailure('booking-id-required');
    if (forceHydration) {
      const local = await this.lifecycle?.readOfflineRecord?.(expectedId);
      const forcedHydration = local?.ok
        ? actionSuccess({ required: false, local })
        : await this.#forceHydrateBooking(expectedId);
      if (!forcedHydration.ok) {
        return actionFailure('booking-force-hydration-failed', {
          expectedId,
          local,
          forcedHydration,
        });
      }
      const exact = await this.#openHydratedBookingById(expectedId, {
        status,
        timeoutMs,
        settleMs,
      });
      return exact.ok
        ? actionSuccess({
          ...exact,
          forcedHydration,
          exactIdRecovery: true,
        })
        : actionFailure('booking-exact-id-recovery-failed', {
          expectedId,
          local,
          forcedHydration,
          exact,
        });
    }
    let rootRecovery = null;
    let agenda = await this.#openAgenda();
    if (!agenda.ok) {
      rootRecovery = await this.returnHome();
      if (rootRecovery.ok) agenda = await this.#openAgenda();
    }
    if (!agenda.ok) {
      return actionFailure(agenda.reason, {
        ...agenda,
        rootRecovery,
      });
    }
    if (starttime && typeof agenda.handler.selectDate === 'function') {
      const selectedDate = await agenda.handler.selectDate(starttime);
      if (!selectedDate.ok) return actionFailure('agenda-booking-date-unavailable', {
        reason: selectedDate.reason,
        starttime,
      });
    } else if (typeof agenda.handler.today === 'function') {
      const today = await agenda.handler.today();
      if (!today.ok) return actionFailure('agenda-today-unavailable', { reason: today.reason });
    }
    let exactRecovery = null;
    if (this.lifecycle?.waitForOfflineRecord) {
      exactRecovery = await this.#openHydratedBookingById(expectedId, {
        status,
        timeoutMs: Math.min(90_000, timeoutMs),
        settleMs,
      });
      if (exactRecovery.ok) {
        return actionSuccess({
          ...exactRecovery,
          agenda: agenda.route,
          rootRecovery,
          exactIdRecovery: true,
        });
      }
      const restored = await this.#backToAgenda();
      exactRecovery = {
        ...exactRecovery,
        agendaRestore: summarizeAgendaRecovery(restored),
      };
      if (!restored.ok) {
        return actionFailure('agenda-exact-id-recovery-failed', {
          expectedId,
          exactRecovery,
        });
      }
      agenda = restored.agenda;
    }
    const rows = await agenda.handler.rows({ timeoutMs });
    if (!rows.ok) return actionFailure('agenda-rows-unavailable', {
      route: agenda.route,
      exactRecovery,
      rows: {
        reason: rows.reason,
        count: rows.count,
        elapsedMs: rows.elapsedMs,
      },
    });
    const candidates = rankRows(rows.rows, { customer, status, starttime });
    const attempts = [];
    for (const row of candidates) {
      if (starttime && typeof agenda.handler.selectDate === 'function') {
        const resetDate = await agenda.handler.selectDate(starttime);
        if (!resetDate.ok) {
          attempts.push({ row, resetDate });
          continue;
        }
      }
      const before = await this.form.context();
      const opened = await agenda.handler.openRow(row.aria || row.text, { timeoutMs });
      if (!opened.ok) {
        attempts.push({ row, opened });
        continue;
      }
      const context = await this.#waitForOpenedRecord({
        beforeId: before.ok ? before.id : null,
        expectedId,
        timeoutMs,
      });
      if (context.ok && normalizeId(context.id) === expectedId) {
        let interactive = await waitForBookingInteractive(this.page, {
          timeoutMs: Math.min(2 * 60_000, timeoutMs),
          expectedStatus: status,
          allowStatusTextOnly: /in progress/i.test(status || ''),
        });
        if (!interactive.ok) {
          const hydrationRecovery = await this.#backToAgenda();
          attempts.push({
            row,
            opened,
            context,
            interactive,
            hydrationRecovery: summarizeAgendaRecovery(hydrationRecovery),
          });
          if (hydrationRecovery.ok) {
            if (starttime && typeof agenda.handler.selectDate === 'function') {
              const resetDate = await agenda.handler.selectDate(starttime);
              if (!resetDate.ok) {
                return actionFailure('booking-form-hydration-timeout', {
                  expectedId,
                  attempts,
                  interactive,
                });
              }
            }
            const reopened = await agenda.handler.openRow(row.aria || row.text, { timeoutMs });
            const reopenedContext = reopened.ok
              ? await this.#waitForOpenedRecord({
                beforeId: null,
                expectedId,
                timeoutMs,
              })
              : actionFailure('agenda-row-reopen-failed');
            if (reopenedContext.ok && normalizeId(reopenedContext.id) === expectedId) {
              interactive = await waitForBookingInteractive(this.page, {
                timeoutMs: Math.min(2 * 60_000, timeoutMs),
                expectedStatus: status,
                allowStatusTextOnly: /in progress/i.test(status || ''),
              });
              attempts.push({ row, reopened, context: reopenedContext, interactive });
              if (interactive.ok) {
                await this.page.waitForTimeout(settleMs);
                return actionSuccess({
                  row,
                  context: reopenedContext,
                  interactive,
                  attempts,
                  agenda: agenda.route,
                  rootRecovery,
                  settleMs,
                  hydrationRecovered: true,
                });
              }
            } else {
              attempts.push({ row, reopened, context: reopenedContext });
            }
          }
          return actionFailure('booking-form-hydration-timeout', {
            expectedId,
            attempts,
            interactive,
          });
        }
        await this.page.waitForTimeout(settleMs);
        return actionSuccess({
          row,
          context,
          interactive,
          attempts,
          agenda: agenda.route,
          rootRecovery,
          settleMs,
        });
      }
      attempts.push({ row, opened, context });
      const returned = await this.#backToAgenda();
      if (!returned.ok) {
        return actionFailure('agenda-candidate-recovery-failed', {
          expectedId,
          attempts,
          returned,
        });
      }
    }
    return actionFailure('booking-not-found-in-agenda', {
      expectedId,
      customer,
      status,
      exactRecovery,
      attempts,
      availableRows: rows.rows.slice(0, 50),
    });
  }

  async returnHome() {
    const cleanup = await cleanupDirtyFormBeforeNavigation(this.page, {
      nativeDialogAdapter: this.dialogs?.native,
    });
    if (!cleanup.ok) {
      return actionFailure('dirty-form-cleanup-failed', { cleanup });
    }
    const routed = await this.chrome.route({ surface: 'header' });
    if (!routed.ok) {
      const fallback = await this.#returnHomeWithDirectBack();
      return fallback.ok
        ? actionSuccess({ fallback, routed })
        : actionFailure('header-route-unavailable', { routed, fallback });
    }
    const home = await routed.handler.backHome();
    return home.ok
      ? actionSuccess({ home })
      : actionFailure('app-home-return-failed', { home });
  }

  async #openAgenda() {
    const list = await this.list.openSitemapTable(BOOKING);
    if (!list.ok) return actionFailure('booking-list-unavailable', {
      list: summarizeListRoute(list),
    });
    if (!['agenda-control', 'booking-calendar-control'].includes(list.route)) {
      if (
        typeof list.handler?.rows === 'function' &&
        typeof list.handler?.openRow === 'function'
      ) {
        return actionSuccess({
          route: list.route,
          handler: list.handler,
          configuredSurface: true,
        });
      }
      return actionFailure('booking-list-row-navigation-unavailable', {
        list: summarizeListRoute(list),
      });
    }
    const handler = list.route === 'agenda-control' ? list.handler : list.handler.agenda();
    const inventory = await waitForAgendaInventory(this.page, handler);
    if (!inventory.ok) return actionFailure('booking-agenda-unavailable', {
      list: summarizeListRoute(list),
      inventory,
    });
    if (inventory.mode !== 'agenda') {
      const selected = await handler.selectView('agenda');
      if (!selected.ok) return actionFailure('agenda-view-selection-failed', {
        list: summarizeListRoute(list),
        selected,
      });
    }
    return actionSuccess({ route: list.route, handler });
  }

  async #waitForOpenedRecord({
    beforeId = null,
    expectedId,
    timeoutMs,
  }) {
    const started = Date.now();
    const normalizedBefore = normalizeId(beforeId);
    do {
      const context = await this.form.context();
      const activeId = normalizeId(context?.id);
      if (
        context?.ok &&
        activeId &&
        (activeId === expectedId || activeId !== normalizedBefore)
      ) {
        return context;
      }
      await this.page.waitForTimeout(250);
    } while (Date.now() - started < timeoutMs);
    return actionFailure('booking-record-context-timeout', {
      expectedId,
      beforeId: normalizedBefore,
      elapsedMs: Date.now() - started,
    });
  }

  async #backToAgenda() {
    const cleanup = await cleanupDirtyFormBeforeNavigation(this.page, {
      nativeDialogAdapter: this.dialogs?.native,
    });
    if (!cleanup.ok) {
      return actionFailure('dirty-form-cleanup-failed', { cleanup });
    }
    const routed = await this.chrome.route({ surface: 'header' });
    const back = routed.ok
      ? await routed.handler.back()
      : actionFailure('header-route-unavailable', { routed });
    const agenda = back.ok ? await this.#openAgenda() : actionFailure('header-back-failed', { back });
    if (agenda.ok) return actionSuccess({ routed, back, agenda });

    const home = await this.returnHome();
    const recoveredAgenda = home.ok
      ? await this.#openAgenda()
      : actionFailure('app-home-return-failed', { home });
    return recoveredAgenda.ok
      ? actionSuccess({
        routed,
        back,
        initialAgenda: agenda,
        home,
        agenda: recoveredAgenda,
        recoveredViaHome: true,
      })
      : actionFailure('agenda-return-failed', {
        routed,
        back,
        initialAgenda: agenda,
        home,
        recoveredAgenda,
      });
  }

  async #openHydratedBookingById(expectedId, {
    status = null,
    timeoutMs,
    settleMs,
  }) {
    const started = Date.now();
    const hydration = await this.lifecycle.waitForOfflineRecord(expectedId, {
      timeoutMs: Math.max(1, timeoutMs),
      intervalMs: 1_000,
    });
    if (!hydration.ok) {
      return actionFailure('booking-offline-hydration-timeout', {
        expectedId,
        hydration,
        elapsedMs: Date.now() - started,
      });
    }

    const navigation = await this.page.evaluate(async ({ entityName, entityId }) => {
      try {
        await window.Xrm.Navigation.openForm({ entityName, entityId });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: String(error?.message || error) };
      }
    }, { entityName: BOOKING, entityId: expectedId });
    if (!navigation.ok) {
      return actionFailure('booking-exact-id-navigation-failed', {
        expectedId,
        hydration,
        navigation,
        elapsedMs: Date.now() - started,
      });
    }

    const context = await this.#waitForOpenedRecord({
      beforeId: null,
      expectedId,
      timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
    });
    if (!context.ok || normalizeId(context.id) !== expectedId) {
      return actionFailure('booking-exact-id-context-failed', {
        expectedId,
        hydration,
        navigation,
        context,
        elapsedMs: Date.now() - started,
      });
    }

    const interactive = await waitForBookingInteractive(this.page, {
      timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
      expectedStatus: status,
      allowStatusTextOnly: /in progress/i.test(status || ''),
    });
    if (!interactive.ok) {
      return actionFailure('booking-form-hydration-timeout', {
        expectedId,
        hydration,
        navigation,
        context,
        interactive,
        elapsedMs: Date.now() - started,
      });
    }
    await this.page.waitForTimeout(settleMs);
    return actionSuccess({
      hydration,
      navigation,
      context,
      interactive,
      settleMs,
      elapsedMs: Date.now() - started,
    });
  }

  async #forceHydrateBooking(expectedId) {
    const device = this.workOrder?.device;
    const org = this.fixture?.org;
    if (
      !device ||
      !org?.url ||
      !org?.appId ||
      !org?.tenantId ||
      typeof this.lifecycle?.reacquire !== 'function'
    ) {
      return actionFailure('booking-force-hydration-unavailable', {
        deviceAvailable: Boolean(device),
        orgUrlAvailable: Boolean(org?.url),
        appIdAvailable: Boolean(org?.appId),
        tenantIdAvailable: Boolean(org?.tenantId),
        reacquireAvailable: typeof this.lifecycle?.reacquire === 'function',
      });
    }
    let triggered;
    try {
      triggered = triggerSyncViaDeepLink(device, {
        orgUrl: org.url,
        appId: org.appId,
        tenantId: org.tenantId,
        record: {
          etn: BOOKING,
          pagetype: 'entityrecord',
          id: expectedId,
        },
      });
    } catch (error) {
      return actionFailure('booking-force-hydration-trigger-failed', {
        expectedId,
        error: String(error?.message || error),
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    try {
      const page = await this.lifecycle.reacquire();
      return actionSuccess({
        expectedId,
        triggered,
        pageReacquired: Boolean(page),
      });
    } catch (error) {
      return actionFailure('booking-force-hydration-reacquire-failed', {
        expectedId,
        triggered,
        error: String(error?.message || error),
      });
    }
  }

  async #returnHomeWithDirectBack({ maxAttempts = 3 } = {}) {
    const controls = this.chrome?.controls;
    if (!controls?.longPressBackButton) {
      return actionFailure('long-press-back-unavailable');
    }
    const attempts = [];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const pressed = await controls.longPressBackButton(1_000);
      attempts.push(pressed);
      if (!pressed.ok) {
        return actionFailure(pressed.reason, { attempts });
      }
      const root = await this.page.evaluate(() => {
        const nav = document.querySelector('[data-id="navbutton"]');
        const form = document.querySelector('[data-id="editFormRoot"]');
        const visible = (element) => {
          if (!element) return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 2 && rect.height > 2 &&
            rect.bottom > 0 && rect.right > 0 &&
            rect.top < window.innerHeight && rect.left < window.innerWidth;
        };
        return {
          navVisible: visible(nav),
          formVisible: visible(form),
        };
      }).catch(() => ({ navVisible: false, formVisible: true }));
      if (root.navVisible && !root.formVisible) {
        return actionSuccess({ attempts, root });
      }
    }
    return actionFailure('direct-back-home-timeout', { attempts });
  }
}

class BookingJourneyRecord {
  constructor({
    journey,
    lifecycle,
    workOrder,
    notification,
    notificationCorrelation,
    arrangement,
  }) {
    this.journey = journey;
    this.lifecycle = lifecycle;
    this.notification = notification;
    this.notificationCorrelation = notificationCorrelation;
    this.arrangement = arrangement;
    this.id = arrangement.booking.id;
    this.name = arrangement.booking.name;
    this.workOrder = {
      id: arrangement.workOrder.id,
      name: arrangement.workOrder.name,
      serviceTasks: {
        complete: (count = 2, options = {}) => workOrder.serviceTasks.complete({
          count,
          tasks: options.tasks || arrangement.serviceTasks,
          timeoutMs: options.timeoutMs,
        }),
      },
      products: {
        add: (options = {}) => workOrder.products.add({
          workOrderId: arrangement.workOrder.id,
          ...options,
        }),
      },
      notes: {
        addText: (text, options = {}) => workOrder.notes.addText(text, options),
        addFile: (options = {}) => workOrder.notes.addFile(options),
      },
    };
    this.status = {
      set: (status, options = {}) => lifecycle.transition(status, options),
      read: () => lifecycle.readLocal(),
      waitForServer: (status, options = {}) => lifecycle.waitForServerStatus(status, options),
    };
    this.offline = {
      read: (options = {}) => lifecycle.readOfflineRecord(this.id, options),
      waitForHydration: (options = {}) => lifecycle.waitForOfflineRecord(this.id, options),
    };
  }

  async openFromNotification({
    timeoutMs = 15 * 60_000,
    preTapDwellMs = 0,
  } = {}) {
    const started = Date.now();
    const attempts = [];
    const attemptedNotifications = [];
    let notification = this.notification;
    let state = null;

    while (Date.now() - started < timeoutMs) {
      attemptedNotifications.push(notification);
      const opened = await notification.open({ preTapDwellMs });
      if (!opened.ok) {
        return actionFailure('booking-notification-open-failed', { opened, attempts });
      }

      const openedAt = Date.now();
      const exactPayload =
        normalizeId(this.notificationCorrelation?.payload?.bookingId) === this.id;
      let stableWrongRecordReads = 0;
      let unavailableAt = null;
      while (Date.now() - started < timeoutMs) {
        const expectedScriptError = await this.#captureExpectedScriptError();
        if (expectedScriptError) {
          attempts.push({
            attempt: attempts.length + 1,
            notification: summarizeNotification(notification),
            activeBookingId: null,
            activeBookingName: null,
            event: 'expected-script-error',
            dialog: expectedScriptError,
          });
          await this.journey.page.waitForTimeout(500);
          continue;
        }
        const unavailable = unavailableAt ? null : await this.#captureUnavailableRecordDialog();
        if (unavailable) {
          attempts.push({
            attempt: attempts.length + 1,
            notification: summarizeNotification(notification),
            activeBookingId: null,
            activeBookingName: null,
            event: 'record-unavailable',
            dialog: unavailable,
          });
          unavailableAt = Date.now();
          await this.journey.page.waitForTimeout(500);
          continue;
        }
        state = await this.lifecycle.readLocal();
        const activeId = normalizeId(state?.context?.id);
        if (state.ok && activeId === this.id) {
          const interactive = await waitForBookingInteractive(this.journey.page, {
            timeoutMs: Math.min(
              2 * 60_000,
              Math.max(1, timeoutMs - (Date.now() - started)),
            ),
          });
          if (!interactive.ok) {
            attempts.push({
              attempt: attempts.length + 1,
              notification: summarizeNotification(notification),
              activeBookingId: activeId,
              activeBookingName: state?.context?.formLabel || null,
              event: 'booking-form-hydration-timeout',
              interactive,
            });
            break;
          }
          this.notification = notification;
          await this.journey.page.waitForTimeout(1_000);
          state = await this.lifecycle.readLocal();
          return actionSuccess({
            opened,
            state,
            attempts,
            interactive,
            settleMs: 1_000,
            elapsedMs: Date.now() - started,
          });
        }
        if (state.ok && activeId && activeId !== this.id) {
          stableWrongRecordReads += 1;
          if (stableWrongRecordReads >= 4) break;
        } else {
          stableWrongRecordReads = 0;
        }
        if (unavailableAt && Date.now() - unavailableAt >= 3 * 60_000) break;
        if (exactPayload && Date.now() - openedAt >= 60_000) break;
        await this.journey.page.waitForTimeout(500);
      }

      if (attempts.at(-1)?.notification?.instanceKey !== summarizeNotification(notification).instanceKey) {
        attempts.push({
          attempt: attempts.length + 1,
          notification: summarizeNotification(notification),
          activeBookingId: normalizeId(state?.context?.id) || null,
          activeBookingName: state?.context?.formLabel || null,
        });
      }

      if (exactPayload) {
        const recovery = await this.journey.openFromAgenda({
          id: this.id,
          customer: this.arrangement.workOrder?.serviceAccount?.name || null,
          status: 'Scheduled',
          starttime: this.arrangement.booking?.starttime || null,
          timeoutMs: Math.min(5 * 60_000, Math.max(1, timeoutMs - (Date.now() - started))),
          forceHydration: true,
        });
        if (!recovery.ok) {
          return actionFailure('booking-push-agenda-recovery-failed', {
            expectedId: this.id,
            opened,
            attempts,
            recovery,
          });
        }
        state = await this.lifecycle.readLocal();
        const interactive = await waitForBookingInteractive(this.journey.page, {
          timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
        });
        if (!interactive.ok) {
          return actionFailure('booking-form-hydration-timeout', {
            expectedId: this.id,
            state,
            attempts,
            interactive,
            recovery,
          });
        }
        this.notification = notification;
        await this.journey.page.waitForTimeout(1_000);
        state = await this.lifecycle.readLocal();
        return actionSuccess({
          opened,
          state,
          attempts,
          interactive,
          settleMs: 1_000,
          routeRecovery: {
            required: true,
            reason: 'push-opened-agenda-without-record',
            recovery,
          },
          elapsedMs: Date.now() - started,
        });
      }

      try {
        notification = await this.journey.notifications.waitForPush(
          /you(?:'|’)ve been booked on a work order/i,
          {
            includeExisting: true,
            afterMs: notification.postedAtMs || this.notificationCorrelation?.dispatchBoundaryMs,
            exclude: attemptedNotifications,
            timeoutMs: Math.max(1, timeoutMs - (Date.now() - started)),
          },
        );
      } catch (error) {
        return actionFailure('matching-booking-notification-timeout', {
          expectedId: this.id,
          attempts,
          state,
          error: String(error?.message || error),
        });
      }

    }

    return actionFailure('notification-opened-wrong-booking', {
      expectedId: this.id,
      state,
      attempts,
    });
  }

  async #captureExpectedScriptError() {
    if (!this.journey.dialogs) return null;
    const info = await this.journey.dialogs.current().catch(() => ({ present: false }));
    if (!info.present || info.route !== 'dialog-script-error') return null;

    const capture = await captureMobileScriptErrorDialog(this.journey.page, {
      showDetails: true,
      downloadLog: false,
    }).catch(() => null);
    const structured = capture?.afterDetails?.present
      ? capture.afterDetails
      : capture?.before;
    if (!structured?.present) return null;
    const evidence = {
      route: info.route,
      title: structured.title || info.title || null,
      message: structured.message || info.message || null,
      details: structured.details || [],
      page: structured.page || null,
      form: structured.form || null,
    };

    const current = await this.journey.dialogs.current().catch(() => info);
    const dismissed = await (current.adapter || info.adapter).act('ok');
    if (!dismissed.ok) {
      throw new Error(`Could not dismiss known Booking onload script error: ${JSON.stringify(dismissed)}`);
    }
    return {
      capturedAt: new Date().toISOString(),
      evidence,
      dismissed,
    };
  }

  async #captureUnavailableRecordDialog() {
    if (!this.journey.dialogs) return null;
    const info = await this.journey.dialogs.current().catch(() => ({ present: false }));
    if (!info.present) return null;
    const text = `${info.title || ''} ${info.message || ''}`;
    if (
      info.route !== 'dialog-alert' ||
      !/record is unavailable/i.test(text) ||
      !/requested record was not found/i.test(text)
    ) {
      return null;
    }
    const before = {
      route: info.route,
      title: info.title || null,
      message: info.message || null,
    };
    const showDetails = this.journey.page
      .locator('button,[role="button"]')
      .filter({ hasText: /show details/i })
      .last();
    if (await showDetails.count()) {
      await showDetails.click({ force: true, timeout: 5_000 }).catch(() => {});
      await this.journey.page.waitForTimeout(300);
    }
    const details = await this.journey.page.evaluate(() => {
      const dialog =
        document.querySelector('[role="dialog"],[role="alertdialog"]') ||
        document.querySelector('[data-id$="dialog"],[data-id*="Dialog"]');
      if (!dialog) return { text: null, entries: [] };
      const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      return {
        text: normalize(dialog.textContent).slice(0, 4000),
        entries: [...dialog.querySelectorAll('[data-id]')]
          .map((element) => ({
            dataId: element.getAttribute('data-id'),
            text: normalize(element.textContent).slice(0, 1000),
          }))
          .filter((entry) => entry.text)
          .slice(0, 50),
      };
    }).catch(() => ({ text: null, entries: [] }));
    const identifiers = extractDialogIdentifiers([
      before.title,
      before.message,
      details.text,
      ...details.entries.map((entry) => entry.text),
    ].filter(Boolean).join('\n'));
    const current = await this.journey.dialogs.current().catch(() => info);
    const dismissed = await (current.adapter || info.adapter).act('ok');
    if (!dismissed.ok) {
      throw new Error(`Could not dismiss stale notification record-unavailable alert: ${JSON.stringify(dismissed)}`);
    }
    return {
      capturedAt: new Date().toISOString(),
      before,
      details,
      identifiers,
      dismissed,
    };
  }

  openFromAgenda({ status = null, timeoutMs = 45_000 } = {}) {
    return this.journey.openFromAgenda({
      id: this.id,
      customer: this.arrangement.workOrder.serviceAccount?.name,
      status,
      starttime: this.arrangement.booking?.starttime || null,
      timeoutMs,
    });
  }

  goHome() {
    return this.journey.returnHome();
  }

  save(options = {}) {
    return this.lifecycle.save(options);
  }
}

async function waitForBookingInteractive(page, {
  timeoutMs,
  expectedStatus = null,
  allowStatusTextOnly = false,
}) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    state = await page.evaluate(() => {
      const visible = (element) => {
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const blocker = [...document.querySelectorAll('#screenReaderContainer *')].find((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 300 &&
          rect.height > 300 &&
          getComputedStyle(element).pointerEvents !== 'none'
        );
      });
      const status = document.querySelector('[data-id="bookingstatus.fieldControl_container"]');
      const statusValue = window.Xrm?.Page?.getAttribute?.('bookingstatus')?.getValue?.();
      const starttime = window.Xrm?.Page?.getAttribute?.('starttime')?.getValue?.();
      const endtime = window.Xrm?.Page?.getAttribute?.('endtime')?.getValue?.();
      const statusId = Array.isArray(statusValue)
        ? String(statusValue[0]?.id || '').replace(/[{}]/g, '').toLowerCase()
        : '';
      return {
        blockingOverlay: Boolean(blocker),
        statusControlVisible: visible(status),
        statusText: status?.textContent?.replace(/\s+/g, ' ').trim() || null,
        statusId: statusId || null,
        starttime: starttime?.toISOString?.() || starttime || null,
        endtime: endtime?.toISOString?.() || endtime || null,
        bookingValuesHydrated: Boolean(statusId && starttime && endtime),
      };
    }).catch((error) => ({
      error: String(error?.message || error),
      blockingOverlay: true,
      statusControlVisible: false,
    }));
    if (
      !state.blockingOverlay &&
      state.statusControlVisible &&
      state.bookingValuesHydrated
    ) {
      return actionSuccess({ state, elapsedMs: Date.now() - started });
    }
    await page.waitForTimeout(500);
  }
  if (
    allowStatusTextOnly &&
    !state?.blockingOverlay &&
    state?.statusControlVisible &&
    (!expectedStatus || String(state.statusText || '').toLowerCase().includes(String(expectedStatus).toLowerCase()))
  ) {
    return actionSuccess({
      state,
      elapsedMs: Date.now() - started,
      degraded: true,
      reason: 'booking-client-api-values-not-hydrated',
    });
  }
  return actionFailure('booking-form-not-interactive', {
    state,
    elapsedMs: Date.now() - started,
  });
}

function summarizeAgendaRecovery(recovery) {
  if (!recovery) return null;
  return {
    ok: recovery.ok,
    reason: recovery.reason || null,
    back: recovery.back || null,
    agenda: recovery.agenda ? {
      ok: recovery.agenda.ok,
      reason: recovery.agenda.reason || null,
      route: recovery.agenda.route || null,
    } : null,
  };
}

function isDispatchNotification(notification) {
  return /you(?:'|’)ve been booked on a work order/i.test([
    notification?.title,
    notification?.text,
    notification?.bigText,
  ].filter(Boolean).join('\n'));
}

async function waitForAgendaInventory(page, handler, {
  timeoutMs = 30_000,
  intervalMs = 500,
} = {}) {
  const started = Date.now();
  let inventory = null;
  while (Date.now() - started < timeoutMs) {
    inventory = await handler.inventory().catch((error) => ({
      ok: false,
      reason: 'agenda-inventory-read-failed',
      error: String(error?.message || error),
    }));
    if (inventory.ok) {
      return {
        ...inventory,
        elapsedMs: Date.now() - started,
      };
    }
    await page.waitForTimeout(intervalMs);
  }
  return {
    ...(inventory || { ok: false, reason: 'agenda-inventory-unavailable' }),
    elapsedMs: Date.now() - started,
  };
}

function summarizeListRoute(list) {
  return {
    ok: list?.ok,
    reason: list?.reason,
    route: list?.route,
    family: list?.family,
    source: list?.source,
    evidence: list?.evidence,
  };
}

function summarizeNotification(notification) {
  return {
    instanceKey: notification?.instanceKey || `${notification?.key || ''}@${notification?.postedAtMs || 0}`,
    key: notification?.key || null,
    postedAtMs: notification?.postedAtMs || null,
    title: notification?.title || null,
    text: notification?.text || null,
    bigText: notification?.bigText || null,
  };
}

function extractDialogIdentifiers(text) {
  const value = String(text || '');
  return {
    activityId: readGuidLabel(value, 'Activity\\s*Id'),
    sessionId: readGuidLabel(value, 'Session\\s*Id'),
    correlationId: readGuidLabel(value, 'Correlation\\s*Id'),
  };
}

function readGuidLabel(text, label) {
  return text.match(new RegExp(
    `${label}\\s*:?\\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})`,
    'i',
  ))?.[1]?.toLowerCase() || null;
}

function rankRows(rows, { customer, status, starttime }) {
  const customerNeedle = String(customer || '').trim().toLowerCase();
  const statusNeedle = String(status || '').trim().toLowerCase();
  const expectedStartMs = Date.parse(starttime || '');
  return [...rows]
    .map((row, index) => {
      const hay = `${row.aria || ''} ${row.text || ''}`.toLowerCase();
      const rowStartMs = parseAgendaStart(row.aria || row.text);
      const timeScore =
        Number.isFinite(expectedStartMs) && Number.isFinite(rowStartMs)
          ? Math.max(0, 80 - Math.round(Math.abs(rowStartMs - expectedStartMs) / 60_000))
          : 0;
      return {
        row,
        index,
        score:
          (customerNeedle && hay.includes(customerNeedle) ? 100 : 0) +
          (statusNeedle && hay.includes(statusNeedle) ? 50 : 0) +
          timeScore,
      };
    })
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ row }) => row);
}

function parseAgendaStart(value) {
  const match = String(value || '').replace(/\s+/g, ' ').match(/\bfrom\s+(.+?)\s+to\s+/i);
  return match ? Date.parse(match[1]) : Number.NaN;
}

function normalizeId(value) {
  const id = String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    ? id
    : '';
}
