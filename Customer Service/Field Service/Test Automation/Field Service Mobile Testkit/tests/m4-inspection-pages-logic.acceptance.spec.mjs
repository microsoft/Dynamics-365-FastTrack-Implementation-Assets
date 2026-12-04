import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  dataverseRequest,
  deleteArrangedBooking,
  deleteArrangedInspectionDispatch,
  navigateInspectionPage,
  readFixtureConfig,
  readInspectionQuestionState,
  readInspectionSurveyState,
  toggleServiceTaskCompletionByCircle,
  waitForInspectionSurveyState,
} from '../src/lib/index.mjs';
import { normalizeId, openInspectionTask } from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('navigates Inspection pages and validates rendered logic state', async ({ fsm }, testInfo) => {
  test.setTimeout(18 * 60_000);
  const evidence = {};
  let arrangement = null;
  let completed = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    const cleanup = await settleStaleLogicForm(fsm);
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const preflight = await triggerManualSync(fsm, 5 * 60_000);
    expect(preflight.ok, diagnostic(preflight)).toBeTruthy();
    const staleCleanup = await cleanupStaleFixtures();
    evidence.preflight = { sync: preflight, staleCleanup };
    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `FSM M4 Logic ${new Date().toISOString().replace(/[:.]/g, '-')}`,
      templateKind: 'behavior',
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
    expect(initial.density).toBe('compact');
    expect(initial.questionNumbersVisible).toBeFalsy();
    const initiallyHidden = await readInspectionQuestionState(
      fsm.page,
      'Conditionally shown follow-up',
    );
    expect(initiallyHidden.visible).toBeFalsy();
    const initiallyOptional = await readInspectionQuestionState(
      fsm.page,
      'Conditionally required follow-up',
    );
    expect(initiallyOptional.visible).toBeTruthy();
    expect(initiallyOptional.question.required).toBeFalsy();

    await fsm.page.getByRole('radio', { name: 'No', exact: true }).first().check();
    await fsm.page.getByRole('radio', { name: 'No', exact: true }).nth(1).check();
    const skippedHiddenPage = await navigateInspectionPage(fsm.page, 'next');
    expect(skippedHiddenPage.ok, diagnostic(skippedHiddenPage)).toBeTruthy();
    expect(skippedHiddenPage.after.pageTitle).toBe('Final page');
    const backToStart = await navigateInspectionPage(fsm.page, 'previous');
    expect(backToStart.ok, diagnostic(backToStart)).toBeTruthy();
    expect(backToStart.after.pageTitle).toBe('Start page');

    await fsm.page.getByRole('radio', { name: 'Yes', exact: true }).first().check();
    const conditionalPage = await navigateInspectionPage(fsm.page, 'next');
    expect(conditionalPage.ok, diagnostic(conditionalPage)).toBeTruthy();
    expect(conditionalPage.after.pageTitle).toBe('Conditional page');
    const finalPage = await navigateInspectionPage(fsm.page, 'next');
    expect(finalPage.ok, diagnostic(finalPage)).toBeTruthy();
    expect(finalPage.after.pageTitle).toBe('Final page');
    const previousConditional = await navigateInspectionPage(fsm.page, 'previous');
    expect(previousConditional.ok, diagnostic(previousConditional)).toBeTruthy();
    expect(previousConditional.after.pageTitle).toBe('Conditional page');
    const previousStart = await navigateInspectionPage(fsm.page, 'previous');
    expect(previousStart.ok, diagnostic(previousStart)).toBeTruthy();
    expect(previousStart.after.pageTitle).toBe('Start page');

    await fsm.page.getByRole('radio', { name: 'Yes', exact: true }).nth(1).check();
    const shownFollowUp = await readInspectionQuestionState(
      fsm.page,
      'Conditionally shown follow-up',
    );
    expect(shownFollowUp.visible).toBeTruthy();
    const requiredFollowUp = await readInspectionQuestionState(
      fsm.page,
      'Conditionally required follow-up',
    );
    expect(requiredFollowUp.visible).toBeTruthy();
    expect(requiredFollowUp.question.required).toBeTruthy();

    const emptyInitially = await readInspectionQuestionState(
      fsm.page,
      'Visible while source is empty',
    );
    const notEmptyInitially = await readInspectionQuestionState(
      fsm.page,
      'Visible while source is not empty',
    );
    expect(emptyInitially.visible).toBeTruthy();
    expect(notEmptyInitially.visible).toBeFalsy();
    const operatorText = fsm.page.getByRole('textbox', {
      name: 'Operator text source',
      exact: true,
    });
    await fillCommittedValue(operatorText, 'alpha');
    const textAlpha = await expectOperatorVisibility(fsm.page, {
      'Visible while source is empty': false,
      'Visible while source is not empty': true,
      'Visible when source equals alpha': true,
      'Visible when source is not alpha': false,
      'Visible when source contains alp': true,
      'Visible when source does not contain alp': false,
    });
    await fillCommittedValue(operatorText, 'beta');
    const textBeta = await expectOperatorVisibility(fsm.page, {
      'Visible while source is empty': false,
      'Visible while source is not empty': true,
      'Visible when source equals alpha': false,
      'Visible when source is not alpha': true,
      'Visible when source contains alp': false,
      'Visible when source does not contain alp': true,
    });
    await clearCommittedValue(operatorText);
    const textEmpty = await expectOperatorVisibility(fsm.page, {
      'Visible while source is empty': true,
      'Visible while source is not empty': false,
    });

    const comparison = fsm.page.getByRole('textbox', {
      name: 'Comparison number',
      exact: true,
    });
    await enterCommittedValue(comparison, '10');
    const comparisonAtBoundary = await expectOperatorVisibility(fsm.page, {
      'Visible when number is greater than ten': false,
      'Visible when number is less than ten': false,
      'Visible when number is ten or above': true,
      'Visible when number is ten or below': true,
    });
    await enterCommittedValue(comparison, '11');
    const comparisonAbove = await expectOperatorVisibility(fsm.page, {
      'Visible when number is greater than ten': true,
      'Visible when number is less than ten': false,
      'Visible when number is ten or above': true,
      'Visible when number is ten or below': false,
    });
    await enterCommittedValue(comparison, '9');
    const comparisonBelow = await expectOperatorVisibility(fsm.page, {
      'Visible when number is greater than ten': false,
      'Visible when number is less than ten': true,
      'Visible when number is ten or above': false,
      'Visible when number is ten or below': true,
    });

    await fsm.page.getByRole('radio', { name: 'No', exact: true }).first().check();
    const next = fsm.page.locator('input[value="Next"]').first();
    await next.scrollIntoViewIfNeeded();
    await next.click();
    await fsm.page.waitForTimeout(500);
    const requiredNextState = await readInspectionSurveyState(fsm.page);
    expect(requiredNextState.pageTitle).toBe('Final page');
    const partialSave = await fsm.form.save(90_000);
    expect(partialSave.ok, diagnostic(partialSave)).toBeTruthy();
    const blockedCompletion = await attemptServiceTaskCompletion(fsm, arrangement);
    expect(blockedCompletion.toggle.ok, diagnostic(blockedCompletion)).toBeFalsy();

    const reopenedForRequired = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(reopenedForRequired.ok, diagnostic(reopenedForRequired)).toBeTruthy();
    const returnedToRequired = await ensureInspectionStartPage(fsm.page);
    expect(returnedToRequired.ok, diagnostic(returnedToRequired)).toBeTruthy();
    await fillCommittedValue(fsm.page.getByRole('textbox', {
      name: 'Conditionally required follow-up',
      exact: true,
    }), 'Required answer supplied');

    await fsm.page.locator('select[aria-label="Navigation choice"]')
      .selectOption({ label: 'Skip to final' });
    await expect.poll(async () => (await readInspectionSurveyState(fsm.page)).pageTitle, {
      timeout: 30_000,
    }).toBe('Final page');
    const afterSkip = await readInspectionSurveyState(fsm.page);
    expect(afterSkip.currentQuestion).toBe('Final target question');
    const recoveredSave = await fsm.form.save(90_000);
    expect(recoveredSave.ok, diagnostic(recoveredSave)).toBeTruthy();
    const recoveredContext = await fsm.form.context();
    expect(recoveredContext.dirty).toBeFalsy();
    const successfulCompletion = await attemptServiceTaskCompletion(fsm, arrangement);
    expect(successfulCompletion.toggle.ok, diagnostic(successfulCompletion)).toBeTruthy();

    evidence.behavior = {
      initial,
      initiallyHidden,
      initiallyOptional,
      skippedHiddenPage,
      backToStart,
      conditionalPage,
      finalPage,
      previousConditional,
      previousStart,
      shownFollowUp,
      requiredFollowUp,
      emptyInitially,
      notEmptyInitially,
      textAlpha,
      textBeta,
      textEmpty,
      comparisonAtBoundary,
      comparisonAbove,
      comparisonBelow,
      requiredNextState,
      partialSave,
      blockedCompletion,
      reopenedForRequired,
      returnedToRequired,
      afterSkip,
      recoveredSave,
      recoveredContext,
      successfulCompletion,
    };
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
        throw new Error(`Logic fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    } else {
      evidence.cleanup = {
        ok: false,
        skipped: true,
        reason: 'behavior-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-pages-logic', {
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

async function fillCommittedValue(locator, value) {
  await locator.fill(value);
  await locator.press('Tab');
}

async function attemptServiceTaskCompletion(fsm, arrangement) {
  const home = await fsm.booking.ensureHome();
  const booking = await fsm.booking.openBookingById(arrangement.booking.id, 90_000);
  if (!booking.ok) return { ok: false, reason: 'booking-open-failed', home, booking };
  const serviceTab = await fsm.form.openTab('fstab_service');
  if (!serviceTab.ok) {
    return { ok: false, reason: 'service-tab-open-failed', home, booking, serviceTab };
  }
  const toggle = await toggleServiceTaskCompletionByCircle(fsm.page, {
    recordId: arrangement.serviceTask.id,
    taskName: arrangement.serviceTask.name,
    timeoutMs: 20_000,
    readyTimeoutMs: 20_000,
  });
  const dialog = await fsm.dialogs.route().catch(() => ({ ok: false, reason: 'no-dialog' }));
  const closed = dialog.ok
    ? await dialog.handler.close().catch((error) => ({
      ok: false,
      error: String(error?.message || error),
    }))
    : null;
  return { ok: true, home, booking, serviceTab, toggle, dialog, closed };
}

async function ensureInspectionStartPage(page) {
  let state = await readInspectionSurveyState(page);
  const transitions = [];
  for (let attempt = 1; state.ok && state.pageTitle !== 'Start page' && attempt <= 3; attempt += 1) {
    const previous = await navigateInspectionPage(page, 'previous');
    transitions.push(previous);
    if (!previous.ok) return { ok: false, reason: 'start-page-navigation-failed', state, transitions };
    state = previous.after;
  }
  return state.ok && state.pageTitle === 'Start page'
    ? { ok: true, state, transitions }
    : { ok: false, reason: 'start-page-unavailable', state, transitions };
}

async function settleStaleLogicForm(fsm) {
  const initial = await fsm.cleanupDirtyFormBeforeNavigation();
  if (initial.ok) return { ok: true, initial };
  const context = await fsm.form.context().catch(() => null);
  if (
    context?.entity !== 'msdyn_workorderservicetask' ||
    !/FSM M4 Logic/i.test(initial?.before?.title || '')
  ) {
    return { ok: false, reason: 'unrelated-dirty-form', initial, context };
  }
  const filled = [];
  for (const title of [
    'Conditionally required follow-up',
    'Conditional required follow-up',
  ]) {
    const input = fsm.page.getByRole('textbox', { name: title, exact: true });
    if (await input.isVisible().catch(() => false)) {
      await input.fill('Stale fixture recovery');
      filled.push(title);
    }
  }
  const saved = await fsm.form.save(90_000);
  if (!saved.ok) return { ok: false, reason: 'stale-form-save-failed', initial, context, filled, saved };
  const home = await fsm.booking.ensureHome();
  return home.ok
    ? { ok: true, initial, context, filled, saved, home }
    : { ok: false, reason: 'stale-form-home-failed', initial, context, filled, saved, home };
}

async function clearCommittedValue(locator) {
  await locator.click();
  await locator.press('Control+A');
  await locator.press('Backspace');
  await locator.press('Tab');
}

async function expectOperatorVisibility(page, expected) {
  for (const [title, visible] of Object.entries(expected)) {
    await expect.poll(async () => (
      await readInspectionQuestionState(page, title)
    ).visible, {
      message: `Expected Inspection logic target "${title}" visibility to be ${visible}`,
    }).toBe(visible);
  }
  const result = {};
  for (const title of Object.keys(expected)) {
    result[title] = await readInspectionQuestionState(page, title);
  }
  return result;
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

async function cleanupStaleFixtures() {
  const opts = {
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-logic-stale-cleanup)',
  };
  const tasks = await dataverseRequest(
    opts,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name&' +
      "$filter=startswith(msdyn_name,'FSM M4 Logic ')&$top=100",
  );
  const deletedTasks = [];
  for (const row of tasks?.value || []) {
    const id = normalizeId(row.msdyn_workorderservicetaskid);
    if (!id) continue;
    await dataverseRequest(opts, `/msdyn_workorderservicetasks(${id})`, { method: 'DELETE' });
    deletedTasks.push(id);
  }
  const bookings = await dataverseRequest(
    opts,
    '/bookableresourcebookings?' +
      '$select=bookableresourcebookingid,name&' +
      "$filter=startswith(name,'FSM M4 Logic ')&$top=100",
  );
  const deletedBookings = [];
  for (const row of bookings?.value || []) {
    const id = normalizeId(row.bookableresourcebookingid);
    if (!id) continue;
    await deleteArrangedBooking({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      bookingId: id,
      userAgent: opts.userAgent,
    });
    deletedBookings.push(id);
  }
  return { ok: true, deletedTasks, deletedBookings };
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}
