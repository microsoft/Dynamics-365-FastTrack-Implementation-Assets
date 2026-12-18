import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  deleteArrangedInspectionDispatch,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  openInspectionTask,
  waitForInspectionResponse,
} from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('saves Date Time, Date-only, and Time-only Inspection answers', async ({ fsm }, testInfo) => {
  test.setTimeout(18 * 60_000);
  const marker = `Date/time baseline ${new Date().toISOString()}`;
  const evidence = {};
  let arrangement = null;
  let responseVerified = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const preflight = await triggerManualSync(fsm, 5 * 60_000);
    expect(preflight.ok, diagnostic(preflight)).toBeTruthy();
    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `FSM M4 DateTime ${new Date().toISOString().replace(/[:.]/g, '-')}`,
      templateKind: 'structured',
    });
    evidence.arrangement = arrangement;
    const hydrated = await triggerManualSync(fsm, 5 * 60_000);
    expect(hydrated.ok, diagnostic(hydrated)).toBeTruthy();
    const opened = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(opened.ok, diagnostic(opened)).toBeTruthy();

    await fsm.page.getByRole('textbox', { name: 'Single line text', exact: true }).fill(marker);
    await enterCommittedValue(
      fsm.page.getByRole('textbox', { name: 'Number', exact: true }),
      '77',
    );
    await enterCommittedValue(
      fsm.page.getByRole('region', { name: 'Date and time', exact: true })
        .getByRole('combobox', { name: 'Date', exact: true }),
      '8/21/2026',
    );
    await enterCommittedValue(
      fsm.page.getByRole('region', { name: 'Date and time', exact: true })
        .getByRole('combobox', { name: 'Time', exact: true }),
      '2:35 PM',
    );
    await enterCommittedValue(
      fsm.page.getByRole('region', { name: 'Date only', exact: true })
        .getByRole('combobox', { name: 'Date', exact: true }),
      '8/22/2026',
    );
    await enterCommittedValue(
      fsm.page.getByRole('region', { name: 'Time only', exact: true })
        .getByRole('combobox', { name: 'Time', exact: true }),
      '3:45 PM',
    );

    const saved = await fsm.form.save(90_000);
    expect(saved.ok, diagnostic(saved)).toBeTruthy();
    const response = await waitForInspectionResponse({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
      expected: { fsm_single_line: marker },
      timeoutMs: 90_000,
    });
    expect(response.ok, diagnostic(response)).toBeTruthy();
    expect(serialized(response.answers.fsm_date_time)).toContain('2026');
    expect(serialized(response.answers.fsm_date_time)).toMatch(/14:35|2:35/i);
    expect(serialized(response.answers.fsm_date)).toContain('2026');
    expect(serialized(response.answers.fsm_time)).toMatch(/15:45|3:45/i);
    responseVerified = true;
    evidence.result = { saved, response };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (arrangement && responseVerified) {
      evidence.cleanup = await deleteArrangedInspectionDispatch({
        orgUrl: fixture.org?.url,
        tenantId: fixture.org?.tenantId,
        bookingId: arrangement.booking.id,
        serviceTaskId: arrangement.serviceTask.id,
      }).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
      if (!evidence.cleanup.ok && !primaryError) {
        throw new Error(`Date/time fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    } else {
      evidence.cleanup = {
        ok: false,
        skipped: true,
        reason: 'response-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-datetime', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function enterCommittedValue(locator, value) {
  await locator.click();
  await locator.press('Control+A');
  await locator.pressSequentially(value, { delay: 75 });
  await locator.press('Tab');
}

function serialized(value) {
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
}

async function triggerManualSync(fsm, timeoutMs) {
  const routed = await fsm.sync.route({ surface: 'offline-status' });
  if (!routed.ok) return routed;
  const triggered = await routed.handler.checkForUpdates({
    waitForReady: true,
    timeoutMs,
  });
  const closed = await routed.handler.close();
  return triggered.ok && closed.ok
    ? { ok: true, triggered, closed }
    : { ok: false, reason: 'manual-sync-failed', triggered, closed };
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}
