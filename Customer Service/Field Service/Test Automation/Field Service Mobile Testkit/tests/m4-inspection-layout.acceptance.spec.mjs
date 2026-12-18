import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  deleteArrangedInspectionDispatch,
  navigateInspectionPage,
  readFixtureConfig,
  waitForInspectionSurveyState,
} from '../src/lib/index.mjs';
import { openInspectionTask } from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('renders Comfortable Inspection density with question numbers shown', async ({ fsm }, testInfo) => {
  test.setTimeout(15 * 60_000);
  const evidence = {};
  let arrangement = null;
  let completed = false;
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
      namePrefix: `FSM M4 Comfortable ${new Date().toISOString().replace(/[:.]/g, '-')}`,
      templateKind: 'behavior',
      templateOptions: {
        name: 'FSM Testkit - Inspection Pages Comfortable',
        description: 'Comfortable density with visible question numbers.',
        density: 'comfortable',
        showQuestionNumbers: true,
      },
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

    const ready = await waitForInspectionSurveyState(fsm.page);
    expect(ready.ok, diagnostic(ready)).toBeTruthy();
    const initial = ready.state;
    expect(initial.pageTitle).toBe('Start page');
    expect(initial.density).toBe('comfortable');
    expect(initial.questionNumbersVisible).toBeTruthy();
    expect(initial.questions[0].title).toBe('Show conditional page?');
    expect(initial.questions[0].questionNumber).toBeTruthy();

    await fsm.page.getByRole('radio', { name: 'No', exact: true }).first().check();
    await fsm.page.getByRole('radio', { name: 'No', exact: true }).nth(1).check();
    const next = await navigateInspectionPage(fsm.page, 'next');
    expect(next.ok, diagnostic(next)).toBeTruthy();
    expect(next.after.pageTitle).toBe('Final page');

    evidence.layout = { ready, next };
    completed = true;
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (arrangement && completed) {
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
        throw new Error(`Layout fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    } else {
      evidence.cleanup = {
        ok: false,
        skipped: true,
        reason: 'layout-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-layout', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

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
