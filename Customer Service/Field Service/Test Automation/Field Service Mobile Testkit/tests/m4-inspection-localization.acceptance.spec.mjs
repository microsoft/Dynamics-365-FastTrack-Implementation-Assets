import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  deleteArrangedInspectionDispatch,
  navigateInspectionPage,
  readDataverseLanguageContext,
  readFixtureConfig,
  readInspectionSurveyState,
  setDataverseUserLanguage,
  triggerSyncViaDeepLink,
  waitForSyncIdle,
} from '../src/lib/index.mjs';
import { openInspectionTask } from '../src/lib/handlers/field-service/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
});

const ENGLISH = 1033;
const FRENCH = 1036;
let fixture;

test.use({
  fsmAttachMetadata: false,
  fsmTraceSnapshots: false,
});

test('renders translated Inspection content and default-language fallbacks', async ({ fsm }, testInfo) => {
  test.setTimeout(25 * 60_000);
  const evidence = {};
  let arrangement = null;
  let originalLanguage = null;
  let languageChanged = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    const cleanup = await fsm.cleanupDirtyFormBeforeNavigation();
    expect(cleanup.ok, diagnostic(cleanup)).toBeTruthy();
    originalLanguage = await readDataverseLanguageContext({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
    });
    expect(originalLanguage.availableLanguageIds).toContain(ENGLISH);
    expect(originalLanguage.availableLanguageIds).toContain(FRENCH);
    expect(originalLanguage.uiLanguageId).toBe(ENGLISH);
    evidence.originalLanguage = originalLanguage;

    arrangement = await arrangeInspectionDispatch({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      resourceId: fixture.resource?.id,
      namePrefix: `FSM M4.5 Localization ${new Date().toISOString().replace(/[:.]/g, '-')}`,
      templateKind: 'localized',
    });
    evidence.arrangement = arrangement;
    const hydrated = await triggerManualSync(fsm, 5 * 60_000);
    expect(hydrated.ok, diagnostic(hydrated)).toBeTruthy();

    const changed = await setDataverseUserLanguage({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      userId: originalLanguage.userId,
      languageId: FRENCH,
      localeId: FRENCH,
    });
    languageChanged = true;
    evidence.changedLanguage = changed;

    const terminated = await fsm.app.terminate();
    expect(terminated.ok, diagnostic(terminated)).toBeTruthy();
    const launched = await fsm.app.launch({ delayBeforeMs: 5_000, timeoutMs: 120_000 });
    expect(launched.ok, diagnostic(launched)).toBeTruthy();
    await expect.poll(async () => fsm.page.evaluate(() => {
      const buttons = [...document.querySelectorAll('[data-id="offlineButton"]')];
      return buttons.some((button) => {
        const rect = button.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      });
    }), {
      timeout: 120_000,
      intervals: [1_000, 2_000, 5_000],
    }).toBeTruthy();
    const frenchHydrated = await triggerManualSync(fsm, 5 * 60_000, {
      waitForReady: false,
    });
    expect(frenchHydrated.ok, diagnostic(frenchHydrated)).toBeTruthy();
    await fsm.page.waitForTimeout(10_000);

    const opened = await openInspectionTask({
      fsm,
      bookingId: arrangement.booking.id,
      serviceTaskId: arrangement.serviceTask.id,
      serviceTaskName: arrangement.serviceTask.name,
    });
    expect(opened.ok, diagnostic(opened)).toBeTruthy();

    await expect(fsm.page.getByText('Contrôles de localisation', { exact: true }))
      .toBeVisible({ timeout: 60_000 });
    await expect(fsm.page.getByText(
      'Afficher la question de suivi traduite ?',
      { exact: true },
    )).toBeVisible();
    await expect(fsm.page.getByText('Fallback question', { exact: true })).toBeVisible();
    await expect(fsm.page.getByText('Localization checks', { exact: true })).toBeHidden();

    await fsm.page.getByRole('radio', { name: 'Oui', exact: true }).check();
    await expect(fsm.page.getByText('Suivi traduit', { exact: true })).toBeVisible();

    const reading = fsm.page.getByRole('textbox', {
      name: 'Mesure inférieure à cent',
      exact: true,
    });
    await reading.click();
    await reading.pressSequentially('100', { delay: 75 });
    await reading.press('Tab');
    await expect(fsm.page.getByText(
      'La mesure doit être inférieure à 100',
      { exact: true },
    )).toBeVisible();
    await reading.press('Control+A');
    await reading.pressSequentially('99', { delay: 75 });
    await reading.press('Tab');
    await expect(fsm.page.getByText(
      'La mesure doit être inférieure à 100',
      { exact: true },
    )).toBeHidden();

    await fsm.page.locator('select[aria-label="Choix de navigation"]')
      .selectOption({ label: 'Passer à la page finale' });
    await expect.poll(async () => (await readInspectionSurveyState(fsm.page)).pageTitle, {
      timeout: 30_000,
    }).toBe('Page finale localisée');
    await expect(fsm.page.getByText('Cible finale localisée', { exact: true })).toBeVisible();

    const previous = await navigateInspectionPage(fsm.page, 'previous');
    expect(previous.ok, diagnostic(previous)).toBeTruthy();
    expect(previous.after.pageTitle).toBe('Contrôles de localisation');
    expect(previous.after.navigation.some((item) => item.kind === 'next')).toBeTruthy();

    evidence.mobile = {
      terminated,
      launched,
      hydrated,
      frenchHydrated,
      opened,
      finalState: await readInspectionSurveyState(fsm.page),
      previous,
    };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (languageChanged && originalLanguage) {
      evidence.restoredLanguage = await setDataverseUserLanguage({
        orgUrl: fixture.org?.url,
        tenantId: fixture.org?.tenantId,
        userId: originalLanguage.userId,
        languageId: originalLanguage.uiLanguageId,
        localeId: originalLanguage.localeId,
      }).catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
      if (evidence.restoredLanguage?.ok !== false) {
        evidence.restoreHydrated = await forceOfflineDataRefresh(fsm).catch((error) => ({
          ok: false,
          error: String(error?.message || error),
        }));
        evidence.restoreRestart = await restartApp(fsm)
          .then(() => ({ ok: true }))
          .catch((error) => ({ ok: false, error: String(error?.message || error) }));
        evidence.restoredClientLanguage = await readClientLanguage(fsm.page)
          .catch((error) => ({ ok: false, error: String(error?.message || error) }));
      }
      if (evidence.restoredLanguage?.ok === false && !primaryError) {
        throw new Error(`Language restore failed: ${diagnostic(evidence.restoredLanguage)}`);
      }
      if (evidence.restoreHydrated?.ok === false && !primaryError) {
        throw new Error(`Restored language sync failed: ${diagnostic(evidence.restoreHydrated)}`);
      }
      if (evidence.restoreRestart?.ok === false && !primaryError) {
        throw new Error(`Restored app restart failed: ${diagnostic(evidence.restoreRestart)}`);
      }
      if (
        evidence.restoredClientLanguage?.languageId !== originalLanguage.uiLanguageId &&
        !primaryError
      ) {
        throw new Error(
          `Client language restore failed: ${diagnostic(evidence.restoredClientLanguage)}`,
        );
      }
    }
    if (arrangement) {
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
        throw new Error(`Localization fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    }
    await testInfo.attach('m4-inspection-localization', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function triggerManualSync(fsm, timeoutMs, {
  waitForReady = true,
} = {}) {
  const routed = await fsm.sync.route({ surface: 'offline-status' });
  if (!routed.ok) return routed;
  const triggered = await routed.handler.checkForUpdates({
    waitForReady,
    timeoutMs,
  });
  const closed = await routed.handler.close();
  return triggered.ok && closed.ok
    ? { ok: true, triggered, closed }
    : { ok: false, reason: 'manual-sync-failed', triggered, closed };
}

async function forceOfflineDataRefresh(fsm) {
  const triggered = triggerSyncViaDeepLink(fsm.device, {
    orgUrl: fixture.org.url.replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    appId: fixture.org.appId,
    tenantId: fixture.org.tenantId,
  });
  await fsm.reacquire({ timeoutMs: 120_000, delayBeforeMs: 5_000 });
  const idle = await waitForSyncIdle(fsm.device, { timeoutMs: 5 * 60_000 });
  return { ok: true, triggered, idle };
}

async function restartApp(fsm) {
  const terminated = await fsm.app.terminate();
  if (!terminated.ok) throw new Error(`App terminate failed: ${diagnostic(terminated)}`);
  const launched = await fsm.app.launch({ delayBeforeMs: 3_000, timeoutMs: 120_000 });
  if (!launched.ok) throw new Error(`App launch failed: ${diagnostic(launched)}`);
}

async function readClientLanguage(page) {
  return page.evaluate(() => ({
    ok: true,
    languageId: window.Xrm?.Utility?.getGlobalContext?.()?.userSettings?.languageId ?? null,
    title: document.title,
  }));
}

function diagnostic(value) {
  return JSON.stringify(value, null, 2);
}
