import assert from 'node:assert/strict';
import { FsmBookingPage } from '../src/lib/core/fsm-booking-page.mjs';

let home = false;
let discarded = false;
let leaveAccepted = false;
const channel = {
  async waitFor() {
    return { ok: home, value: { ready: home, count: home ? 2 : 0 } };
  },
  async click() {
    return { ok: true };
  },
  async eval() {
    if (arguments[0].includes('getIsDirty')) {
      return { ready: true, dirty: false };
    }
    if (!discarded) return { ok: false, reason: 'leave-page-ok-unavailable' };
    leaveAccepted = true;
    home = true;
    return { ok: true, route: 'webview' };
  },
};
const nativeDialogAdapter = {
  async read() {
    return discarded
      ? { present: false }
      : { present: true, kind: 'unsaved-changes' };
  },
  async act(action, { match }) {
    assert.equal(action, 'confirm');
    assert.match('Discard changes', match);
    discarded = true;
    return { ok: true };
  },
};

const booking = new FsmBookingPage(channel, { nativeDialogAdapter });
const result = await booking.ensureHome({ maxBacks: 1, perTryMs: 10 });
assert.deepEqual(result, { ok: true, backs: 1 });
assert.equal(discarded, true);
assert.equal(leaveAccepted, true);

{
  const ambiguousBackPage = new FsmBookingPage({
    eval: async () => ({ ok: false }),
    waitFor: async () => ({ ok: false }),
    click: async () => ({ ok: false, reason: 'CDP Runtime.evaluate timeout after 17000ms' }),
  });
  const ensured = await ambiguousBackPage.ensureHome({ maxBacks: 3, perTryMs: 10 });
  assert.equal(ensured.ok, false);
  assert.equal(ensured.reason, 'back-action-ambiguous');
  assert.equal(ensured.backs, 0);
  const returned = await ambiguousBackPage.backToHome(100, 3);
  assert.equal(returned.ok, false);
  assert.equal(returned.reason, 'back-action-ambiguous');
  assert.equal(returned.backs, 0);
}

{
  const alreadyHomePage = new FsmBookingPage({
    waitFor: async () => ({ ok: true, value: { ready: true } }),
    click: async () => {
      throw new Error('Back should not be clicked when already home.');
    },
  });
  const returned = await alreadyHomePage.backToHome(100, 3);
  assert.equal(returned.ok, true);
  assert.equal(returned.alreadyHome, true);
  assert.equal(returned.backs, 0);
}

let probes = 0;
channel.waitFor = async (_expr, { predicate }) => {
  let value = null;
  while (probes < 4) {
    probes++;
    value = {
      ready: true,
      formType: 2,
      entity: 'bookableresourcebooking',
      id: 'booking-a',
      attrs: 42,
    };
    if (predicate(value)) return { ok: true, value };
  }
  return { ok: false, value };
};
const fullyReady = await booking.waitForBookingFullyReady({
  expectedId: 'booking-a',
  stableProbes: 2,
  settleMs: 0,
});
assert.equal(fullyReady.ok, true);
assert.equal(probes, 3);

{
  const offlinePage = new FsmBookingPage({
    waitFor: async (_expression, { predicate }) => {
      const value = { ok: true, id: 'booking-a', name: 'Booking A' };
      return { ok: predicate(value), value };
    },
  });
  const offline = await offlinePage.waitForOfflineRecord('BOOKING-A');
  assert.equal(offline.ok, true);
  assert.equal(offline.value.name, 'Booking A');
}

{
  const offlinePage = new FsmBookingPage({
    waitFor: async (_expression, { predicate }) => {
      const value = {
        ok: true,
        source: 'offline',
        records: [
          { id: 'booking-a', name: 'M1-UPSYNC-20260916-01' },
          { id: 'booking-b', name: 'M1-UPSYNC-20260916-02' },
        ],
      };
      return { ok: predicate(value), value };
    },
  });
  const fixtures = await offlinePage.waitForOfflineBookingsByPrefix('M1-UPSYNC-20260916-');
  assert.equal(fixtures.ok, true);
  assert.equal(fixtures.value.records.length, 2);
}

{
  let waitOptions = null;
  const calendarPage = new FsmBookingPage({
    waitFor: async (_expression, options) => {
      waitOptions = options;
      const value = { ok: true, aria: 'Today Wednesday 16' };
      return { ok: options.predicate(value), value };
    },
  });
  const selected = await calendarPage.selectBookingDate('2026-09-16T07:00:00Z', 12_000);
  assert.equal(selected.ok, true);
  assert.equal(selected.value.aria, 'Today Wednesday 16');
  assert.equal(waitOptions.timeoutMs, 12_000);
  assert.equal(waitOptions.intervalMs, 300);
}

{
  let evalCalls = 0;
  const syncPage = new FsmBookingPage({
    eval: async () => {
      evalCalls++;
      return evalCalls === 1
        ? { ok: true, aria: 'Device Status: Pending changes to upload' }
        : { ok: true, closed: true };
    },
    waitFor: async (_expression, { predicate }) => {
      const value = { ok: true, label: 'Check for updates' };
      return { ok: predicate(value), value };
    },
  });
  const triggered = await syncPage.triggerCheckForUpdates();
  assert.equal(triggered.ok, true);
  assert.equal(triggered.route, 'offline-status-drawer');
  const closed = await syncPage.closeOfflineStatusDrawer();
  assert.equal(closed.closed, true);
}

{
  const states = [
    { text: 'Download couldn\'t finish', errorCode: '2006', restart: true },
    { text: 'Ready', errorCode: null, restart: false },
  ];
  let restartClicked = false;
  const healPage = new FsmBookingPage({
    eval: async (expression) => {
      if (/restart-unavailable/.test(expression)) {
        restartClicked = true;
        return { ok: true };
      }
      return { ok: true, closed: true };
    },
    waitFor: async () => ({ ok: true, value: states[restartClicked ? 1 : 0] }),
  });
  const healed = await healPage.recoverSyncError({ timeoutMs: 10_000 });
  assert.equal(restartClicked, true);
  assert.equal(healed.recovered, true);
  assert.equal(healed.before.state, 'error');
  assert.equal(healed.before.errorCode, '2006');
  assert.equal(healed.ok, true);
  assert.equal(healed.after.state, 'ready');
}

{
  let opened = null;
  class UiOnlyBookingPage extends FsmBookingPage {
    async openBookingFromListById(id, timeoutMs) {
      opened = { id, timeoutMs };
      return { ok: true, route: 'booking-list-row', id };
    }
  }
  const uiOnly = new UiOnlyBookingPage({});
  const openedById = await uiOnly.openBookingById('booking-a');
  assert.equal(openedById.ok, true);
  assert.equal(openedById.route, 'booking-list-row');
  assert.deepEqual(opened, {
    id: 'booking-a',
    timeoutMs: 45000,
  });
}

{
  class AgendaFallbackPage extends FsmBookingPage {
    async waitForOfflineRecord() {
      return {
        ok: true,
        value: {
          id: 'booking-a',
          name: 'Booking A',
          starttime: '2026-09-16T07:00:00Z',
        },
      };
    }
    async ensureHome() {
      return { ok: true, backs: 0 };
    }
    async selectBookingDate() {
      return { ok: false, reason: 'booking-date-button-not-visible' };
    }
    async readVisibleBookingRows() {
      return [{ aria: 'Booking A, Scheduled', testId: 'booking-a' }];
    }
    async clickBookingRow() {
      return { ok: true };
    }
    async waitForBookingFullyReady() {
      return { ok: true, value: { id: 'booking-a' } };
    }
  }
  const fallback = new AgendaFallbackPage({});
  const opened = await fallback.openBookingFromListById('booking-a', 100);
  assert.equal(opened.ok, true);
  assert.equal(opened.route, 'booking-list-row');
}

console.log('fsm booking page unit checks passed');
