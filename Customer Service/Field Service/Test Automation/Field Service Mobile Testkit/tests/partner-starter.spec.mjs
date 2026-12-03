import { test, expect } from './fixtures.mjs';
import { assertResultOk, shot } from '../src/lib/index.mjs';

const BOOKING_TABLE = 'bookableresourcebooking';

test('partner starter opens a booking and recovers after going offline', async ({ fsm, fsmStep }, testInfo) => {
  test.setTimeout(8 * 60_000);

  await fsmStep('open a synced booking through the rendered list', async () => {
    const list = await fsm.list.route({ table: BOOKING_TABLE });
    assertResultOk(list, 'Start on the rendered Bookings list before running the starter');
    const rows = typeof list.handler.agenda === 'function' ? list.handler.agenda() : list.handler;
    const opened = await rows.openRow();
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    await expect.poll(async () => (await fsm.form.context()).entity, {
      timeout: 45_000,
    }).toBe(BOOKING_TABLE);
    await fsm.form.assertRecordAvailable();
    await shot(fsm.device, testInfo, 'partner-booking');
  });

  await fsmStep('focus the rendered Duration control without changing its value', async () => {
    const routed = await fsm.controlRouter.forField('duration');
    assertResultOk(routed, 'Duration control routing failed');
    const before = await routed.handler.read();
    assertResultOk(before, 'Reading Duration before focus failed');
    const focused = await routed.handler.focus();
    expect(focused.ok, JSON.stringify(focused)).toBeTruthy();
    expect(focused.focusedDataId, 'the rendered Duration input received focus')
      .toBe('duration.fieldControl-duration-combobox-text');
    const after = await routed.handler.read();
    assertResultOk(after, 'Reading Duration after focus failed');
    expect(after.value, 'focusing Duration did not edit the booking').toBe(before.value);
    expect((await fsm.form.context()).dirty, 'the booking remains unchanged').toBe(false);
  });

  try {
    await fsmStep('disconnect the dedicated device and verify its network state', async () => {
      const offline = await fsm.network.goOffline();
      expect(offline.ok, JSON.stringify(offline)).toBeTruthy();
      expect(offline.state.activeDefaultNetwork).toBeNull();
      await fsm.reacquire();
      await fsm.form.assertRecordAvailable();
      expect((await fsm.form.context()).entity).toBe(BOOKING_TABLE);
      await shot(fsm.device, testInfo, 'partner-offline');
    });
  } finally {
    const restored = await fsm.network.restore();
    expect(restored.android.ok, JSON.stringify(restored)).toBeTruthy();
  }

  await fsmStep('confirm FSM reconnects and return to the booking list', async () => {
    await expect.poll(async () => {
      await fsm.reacquire();
      return fsm.booking.connectivity();
    }, { timeout: 120_000 }).toMatch(/Connected/i);
    const returned = await fsm.list.returnToList({ table: BOOKING_TABLE });
    assertResultOk(returned, 'Returning to the booking list failed');
    await shot(fsm.device, testInfo, 'partner-reconnected');
  });
});
