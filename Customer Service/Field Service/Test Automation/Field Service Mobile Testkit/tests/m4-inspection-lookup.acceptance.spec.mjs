import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  dataverseRequest,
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
const ACCOUNT_NAME = 'Pearl River Restaurants';

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('selects and saves an Inspection Entity Lookup answer', async ({ fsm }, testInfo) => {
  test.setTimeout(18 * 60_000);
  const marker = `Lookup baseline ${new Date().toISOString()}`;
  const evidence = {};
  let arrangement = null;
  let responseVerified = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    const account = await findAccount();
    expect(account.id, diagnostic(account)).toBeTruthy();
    evidence.account = account;
    evidence.staleCleanup = await cleanupStaleLookupFixtures();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const preflight = await triggerManualSync(fsm, 5 * 60_000);
    expect(preflight.ok, diagnostic(preflight)).toBeTruthy();
    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `FSM M4 Lookup ${new Date().toISOString().replace(/[:.]/g, '-')}`,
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
      '66',
    );
    const lookup = fsm.page.getByRole('textbox', { name: 'Account lookup', exact: true });
    await lookup.fill(ACCOUNT_NAME);
    const option = fsm.page
      .locator('.Simple-Lookup__menu .Simple-Lookup__option')
      .filter({ hasText: ACCOUNT_NAME })
      .first();
    await option.waitFor({ state: 'visible', timeout: 30_000 });
    await option.click();
    const committedLookup = fsm.page.locator('.Simple-Lookup__control').filter({ has: lookup });
    await expect(committedLookup).toContainText(ACCOUNT_NAME);

    const saved = await fsm.form.save(90_000);
    expect(saved.ok, diagnostic(saved)).toBeTruthy();
    const response = await waitForInspectionResponse({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
      expected: { fsm_single_line: marker },
      timeoutMs: 90_000,
    });
    expect(response.ok, diagnostic(response)).toBeTruthy();
    const lookupAnswer = serialized(response.answers.fsm_account_lookup);
    expect(lookupAnswer).toMatch(new RegExp(ACCOUNT_NAME, 'i'));
    responseVerified = true;
    evidence.result = {
      saved,
      response,
      lookupAnswer,
      canonicalShape: 'display-name-only',
      selectedAccountId: account.id,
    };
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
        throw new Error(`Lookup fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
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
    await testInfo.attach('m4-inspection-lookup', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function findAccount() {
  const escaped = ACCOUNT_NAME.replace(/'/g, "''");
  const result = await dataverseRequest(
    {
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-lookup-oracle)',
    },
    `/accounts?$select=accountid,name&$filter=name eq '${escaped}'&$top=1`,
  );
  const row = result?.value?.[0] || null;
  return {
    id: String(row?.accountid || '').toLowerCase(),
    name: row?.name || null,
  };
}

async function cleanupStaleLookupFixtures() {
  const client = {
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-lookup-cleanup)',
  };
  const escapedPrefix = 'FSM M4 Lookup'.replace(/'/g, "''");
  const tasks = await dataverseRequest(
    client,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name&' +
      `$filter=startswith(msdyn_name,'${escapedPrefix}')`,
  );
  const bookings = await dataverseRequest(
    client,
    '/bookableresourcebookings?' +
      '$select=bookableresourcebookingid,name&' +
      `$filter=startswith(name,'${escapedPrefix}')`,
  );
  const deletedTasks = [];
  for (const row of tasks?.value || []) {
    const id = String(row.msdyn_workorderservicetaskid || '').toLowerCase();
    if (!id) continue;
    await dataverseRequest(client, `/msdyn_workorderservicetasks(${id})`, {
      method: 'DELETE',
    });
    deletedTasks.push({ id, name: row.msdyn_name || null });
  }
  const deletedBookings = [];
  for (const row of bookings?.value || []) {
    const id = String(row.bookableresourcebookingid || '').toLowerCase();
    if (!id) continue;
    await dataverseRequest(client, `/bookableresourcebookings(${id})`, {
      method: 'DELETE',
    });
    deletedBookings.push({ id, name: row.name || null });
  }
  return {
    ok: true,
    deletedTasks,
    deletedBookings,
  };
}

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
  let last = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const routed = await fsm.sync.route({ surface: 'offline-status' });
    if (routed.ok) {
      const triggered = await routed.handler.checkForUpdates({
        waitForReady: true,
        timeoutMs,
      });
      const closed = await routed.handler.close();
      last = { attempt, routed, triggered, closed };
      if (triggered.ok && closed.ok) return { ok: true, triggered, closed, attempt };
    } else {
      last = { attempt, routed };
    }
    await fsm.cleanupDirtyFormBeforeNavigation().catch(() => null);
    await fsm.booking.ensureHome().catch(() => null);
    await fsm.page.waitForTimeout(1_000);
  }
  return { ok: false, reason: 'manual-sync-failed', last };
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}
