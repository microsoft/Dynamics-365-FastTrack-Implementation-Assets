import { writeFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  dataverseRequest,
  pickAndroidDocument,
  readFixtureConfig,
} from '../src/lib/index.mjs';
import {
  normalizeId,
  openInspectionTask,
  readInspectionResponseServer,
  waitForInspectionResponse,
} from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

let fixture;
const PREFIX = 'FSM M4 File ';
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nXQAAAAASUVORK5CYII=',
  'base64',
);

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('selects and saves an Inspection file attachment through Android DocumentsUI', async ({
  fsm,
}, testInfo) => {
  test.setTimeout(18 * 60_000);
  const runKey = new Date().toISOString().replace(/[:.]/g, '-');
  const marker = `File baseline ${runKey}`;
  const filename = `m4-inspection-file-${runKey}.png`;
  const filePath = testInfo.outputPath(filename);
  const remotePath = `/sdcard/Download/${filename}`;
  writeFileSync(filePath, PNG_1X1);

  const evidence = { filename, filePath, remotePath };
  let arrangement = null;
  let responseVerified = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    evidence.staleCleanup = await cleanupStaleFileFixtures();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const preflight = await triggerManualSync(fsm, 5 * 60_000);
    expect(preflight.ok, diagnostic(preflight)).toBeTruthy();

    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `${PREFIX}${runKey}`,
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
      '55',
    );
    fsm.device.adbCmd(['push', filePath, remotePath]);
    const chooseFile = fsm.page.getByRole('button', { name: 'Choose file(s)', exact: true });
    await chooseFile.scrollIntoViewIfNeeded();
    await chooseFile.click();
    const picked = await pickAndroidDocument(fsm.device, filename, 60_000);
    expect(picked.ok, diagnostic(picked)).toBeTruthy();
    evidence.picked = picked;
    await expect(fsm.page.getByText(filename, { exact: false }).first()).toBeVisible({
      timeout: 30_000,
    });

    const saved = await fsm.form.save(90_000);
    expect(saved.ok, diagnostic(saved)).toBeTruthy();
    const response = await waitForInspectionResponse({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
      expected: { fsm_single_line: marker },
      timeoutMs: 90_000,
    });
    expect(response.ok, diagnostic(response)).toBeTruthy();
    const fileAnswer = serialized(response.answers.fsm_file);
    expect(response.answers.fsm_file).toEqual([]);
    const attachments = await waitForInspectionAttachments({
      responseId: response.responseId,
      questionName: 'fsm_file',
      filename,
      timeoutMs: 90_000,
    });
    expect(attachments.ok, diagnostic(attachments)).toBeTruthy();
    responseVerified = true;
    evidence.result = { saved, response, fileAnswer, attachments };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (arrangement && responseVerified) {
      evidence.cleanup = await cleanupInspectionFixture(arrangement);
      if (!evidence.cleanup.ok && !primaryError) {
        throw new Error(`File fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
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
    await testInfo.attach('m4-inspection-file', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

test('persists an Inspection file offline and upsynces its attachment chain', async ({
  fsm,
}, testInfo) => {
  test.setTimeout(25 * 60_000);
  const runKey = new Date().toISOString().replace(/[:.]/g, '-');
  const marker = `Offline file baseline ${runKey}`;
  const filename = `m4-inspection-offline-file-${runKey}.png`;
  const filePath = testInfo.outputPath(filename);
  const remotePath = `/sdcard/Download/${filename}`;
  writeFileSync(filePath, PNG_1X1);

  const evidence = { filename, filePath, remotePath };
  let arrangement = null;
  let responseVerified = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    evidence.staleCleanup = await cleanupStaleFileFixtures();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    const preflight = await triggerManualSync(fsm, 5 * 60_000);
    expect(preflight.ok, diagnostic(preflight)).toBeTruthy();

    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `${PREFIX}Offline ${runKey}`,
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
    const baseline = await readInspectionResponseServer({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
    });
    evidence.baseline = baseline;

    fsm.device.adbCmd(['push', filePath, remotePath]);
    const offline = await fsm.network.goOffline();
    expect(offline.ok, diagnostic(offline)).toBeTruthy();
    const disconnected = await waitForFsmOfflineState(fsm, 60_000);
    expect(disconnected.ok, diagnostic(disconnected)).toBeTruthy();
    await fsm.page.getByRole('textbox', { name: 'Single line text', exact: true }).fill(marker);
    await enterCommittedValue(
      fsm.page.getByRole('textbox', { name: 'Number', exact: true }),
      '44',
    );
    const chooseFile = fsm.page.getByRole('button', { name: 'Choose file(s)', exact: true });
    await chooseFile.scrollIntoViewIfNeeded();
    await chooseFile.click();
    const picked = await pickAndroidDocument(fsm.device, filename, 60_000);
    expect(picked.ok, diagnostic(picked)).toBeTruthy();
    await expect(fsm.page.getByText(filename, { exact: false }).first()).toBeVisible({
      timeout: 30_000,
    });
    const saved = await fsm.form.save(90_000);
    expect(saved.ok, diagnostic(saved)).toBeTruthy();

    const serverWhileOffline = await readInspectionResponseServer({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
    });
    const attachmentsWhileOffline = serverWhileOffline.responseId
      ? await readInspectionAttachments(serverWhileOffline.responseId, 'fsm_file')
      : [];
    expect(serialized(serverWhileOffline.answers.fsm_single_line)).not.toContain(marker);
    expect(
      attachmentsWhileOffline.some((row) =>
        row.documents.some((document) => document.filename === filename)
      ),
    ).toBeFalsy();
    evidence.offlineSave = {
      offline,
      disconnected,
      picked,
      saved,
      serverWhileOffline,
      attachmentsWhileOffline,
    };

    const terminated = await fsm.app.terminate();
    const launched = await fsm.app.launch({ timeoutMs: 90_000 });
    expect(launched.ok, diagnostic(launched)).toBeTruthy();
    const stillDisconnected = await waitForFsmOfflineState(fsm, 60_000);
    expect(stillDisconnected.ok, diagnostic(stillDisconnected)).toBeTruthy();
    const reopened = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(reopened.ok, diagnostic(reopened)).toBeTruthy();
    await expect(fsm.page.getByText(filename, { exact: false }).first()).toBeVisible({
      timeout: 30_000,
    });
    evidence.relaunchPersistence = { terminated, launched, stillDisconnected, reopened };

    const online = await fsm.network.goOnline();
    expect(online.ok, diagnostic(online)).toBeTruthy();
    const upsync = await triggerManualSync(fsm, 10 * 60_000);
    expect(upsync.ok, diagnostic(upsync)).toBeTruthy();
    const response = await waitForInspectionResponse({
      fixture,
      serviceTaskId: arrangement.serviceTask.id,
      expected: { fsm_single_line: marker },
      timeoutMs: 3 * 60_000,
    });
    expect(response.ok, diagnostic(response)).toBeTruthy();
    expect(response.answers.fsm_file).toEqual([]);
    const attachments = await waitForInspectionAttachments({
      responseId: response.responseId,
      questionName: 'fsm_file',
      filename,
      timeoutMs: 3 * 60_000,
    });
    expect(attachments.ok, diagnostic(attachments)).toBeTruthy();
    responseVerified = true;
    evidence.upsync = { online, upsync, response, attachments };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    evidence.networkRestore = await fsm.network.goOnline().catch((error) => ({
      ok: false,
      error: String(error?.message || error),
    }));
    if (arrangement && responseVerified) {
      evidence.cleanup = await cleanupInspectionFixture(arrangement);
      if (!evidence.cleanup.ok && !primaryError) {
        throw new Error(`Offline file fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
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
    await testInfo.attach('m4-inspection-file-offline', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function waitForInspectionAttachments({
  responseId,
  questionName,
  filename,
  timeoutMs,
}) {
  const started = Date.now();
  let rows = [];
  let transientReadError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      rows = await readInspectionAttachments(responseId, questionName);
      transientReadError = null;
    } catch (error) {
      transientReadError = String(error?.message || error);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      continue;
    }
    if (rows.some((row) =>
      row.documents.some((document) =>
        document.filename === filename &&
        document.mimetype === 'image/png' &&
        Number(document.filesize) === PNG_1X1.length
      )
    )) {
      return { ok: true, rows, elapsedMs: Date.now() - started };
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return {
    ok: false,
    reason: 'inspection-attachment-timeout',
    responseId,
    questionName,
    filename,
    rows,
    transientReadError,
    elapsedMs: Date.now() - started,
  };
}

async function readInspectionAttachments(responseId, questionName) {
  const escapedQuestion = questionName.replace(/'/g, "''");
  const client = dataverseClient('M4-inspection-file-oracle');
  const rows = (await dataverseRequest(
    client,
    '/msdyn_inspectionattachments?' +
      '$select=msdyn_inspectionattachmentid,msdyn_name,msdyn_inspectionquestionname,' +
      '_msdyn_inspectionresponseid_value,createdon&' +
      `$filter=_msdyn_inspectionresponseid_value eq ${normalizeId(responseId)} and ` +
      `msdyn_inspectionquestionname eq '${escapedQuestion}'`,
  )).value || [];
  return Promise.all(rows.map(async (row) => {
    const attachmentId = normalizeId(row.msdyn_inspectionattachmentid);
    const documents = attachmentId
      ? (await dataverseRequest(
        client,
        '/annotations?' +
          '$select=annotationid,filename,mimetype,filesize,isdocument,_objectid_value,createdon&' +
          `$filter=_objectid_value eq ${attachmentId} and isdocument eq true`,
      )).value || []
      : [];
    return { ...row, documents };
  }));
}

async function cleanupStaleFileFixtures() {
  const client = dataverseClient('M4-inspection-file-cleanup');
  const escapedPrefix = PREFIX.replace(/'/g, "''");
  const tasks = await dataverseRequest(
    client,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name&' +
      `$filter=startswith(msdyn_name,'${escapedPrefix}')&$top=100`,
  );
  const deletedTasks = [];
  for (const row of tasks?.value || []) {
    const id = normalizeId(row.msdyn_workorderservicetaskid);
    if (!id) continue;
    await dataverseRequest(client, `/msdyn_workorderservicetasks(${id})`, { method: 'DELETE' });
    deletedTasks.push({ id, name: row.msdyn_name || null });
  }
  const bookings = await dataverseRequest(
    client,
    '/bookableresourcebookings?' +
      '$select=bookableresourcebookingid,name&' +
      `$filter=startswith(name,'${escapedPrefix}')&$top=100`,
  );
  const deletedBookings = [];
  for (const row of bookings?.value || []) {
    const id = normalizeId(row.bookableresourcebookingid);
    if (!id) continue;
    await dataverseRequest(client, `/bookableresourcebookings(${id})`, { method: 'DELETE' });
    deletedBookings.push({ id, name: row.name || null });
  }
  return { ok: true, deletedTasks, deletedBookings };
}

async function cleanupInspectionFixture(arrangement) {
  const client = dataverseClient('M4-inspection-file-cleanup');
  const serviceTaskId = normalizeId(arrangement?.serviceTask?.id);
  const bookingId = normalizeId(arrangement?.booking?.id);
  const serviceTask = serviceTaskId
    ? await deleteRecordWithRetry(
      client,
      `/msdyn_workorderservicetasks(${serviceTaskId})`,
    )
    : { ok: true, skipped: true };
  const booking = bookingId
    ? await deleteRecordWithRetry(
      client,
      `/bookableresourcebookings(${bookingId})`,
    )
    : { ok: true, skipped: true };
  return {
    ok: serviceTask.ok && booking.ok,
    serviceTaskId: serviceTaskId || null,
    bookingId: bookingId || null,
    serviceTask,
    booking,
  };
}

async function deleteRecordWithRetry(client, path) {
  let error = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await dataverseRequest(client, path, { method: 'DELETE' });
      return { ok: true, attempt };
    } catch (current) {
      error = String(current?.message || current);
      if (/\(404 Not Found\)/i.test(error)) {
        return { ok: true, attempt, alreadyDeleted: true };
      }
      if (attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
      }
    }
  }
  return { ok: false, error };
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

async function enterCommittedValue(locator, value) {
  await locator.click();
  await locator.press('Control+A');
  await locator.pressSequentially(value, { delay: 75 });
  await locator.press('Tab');
}

function dataverseClient(purpose) {
  return {
    orgUrl: fixture.org?.url,
    tenantId: fixture.org?.tenantId,
    userAgent: `FieldServiceMobile-PlaywrightTestkit-0.1 (${purpose})`,
  };
}

function serialized(value) {
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
}

async function waitForFsmOfflineState(fsm, timeoutMs) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    if (fsm.page?.isClosed?.()) {
      try {
        await fsm.reacquire({ timeoutMs: 30_000, delayBeforeMs: 1_000 });
      } catch (error) {
        state = { error: String(error?.message || error) };
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
    }
    try {
      state = await fsm.sync.read();
    } catch (error) {
      state = { error: String(error?.message || error) };
      try {
        await fsm.reacquire({ timeoutMs: 30_000, delayBeforeMs: 1_000 });
      } catch (reacquireError) {
        state.reacquireError = String(reacquireError?.message || reacquireError);
      }
    }
    if (
      !state?.error &&
      ['not-connected', 'pending-changes'].includes(state?.connectivityStatus)
    ) {
      return { ok: true, state, elapsedMs: Date.now() - started };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return {
    ok: false,
    reason: 'offline-state-timeout',
    state,
    elapsedMs: Date.now() - started,
  };
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}
