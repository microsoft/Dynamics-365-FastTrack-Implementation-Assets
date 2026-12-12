import { test, expect } from './fixtures.mjs';
import {
  readDataverseLanguageContext,
  readFixtureConfig,
  readGridInventory,
  setDataverseUserLanguage,
  triggerSyncViaDeepLink,
  waitForSyncIdle,
} from '../src/lib/index.mjs';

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

test('keeps the Power Apps Grid functional in French', async ({ fsm }, testInfo) => {
  test.setTimeout(12 * 60_000);
  const evidence = {};
  let originalLanguage = null;
  let languageChanged = false;
  let primaryError = null;

  try {
    expect((await fsm.network.goOnline()).ok).toBeTruthy();
    expect((await fsm.cleanupDirtyFormBeforeNavigation()).ok).toBeTruthy();

    originalLanguage = await readDataverseLanguageContext({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
    });
    expect(originalLanguage.availableLanguageIds).toContain(ENGLISH);
    expect(originalLanguage.availableLanguageIds).toContain(FRENCH);
    expect(originalLanguage.uiLanguageId).toBe(ENGLISH);
    evidence.originalLanguage = originalLanguage;

    evidence.changedLanguage = await setDataverseUserLanguage({
      orgUrl: fixture.org?.url,
      tenantId: fixture.org?.tenantId,
      userId: originalLanguage.userId,
      languageId: FRENCH,
      localeId: FRENCH,
    });
    languageChanged = true;

    await restartApp(fsm);
    const opened = await fsm.list.openSitemapTable('contact');
    evidence.opened = summarizeRoute(opened);
    expect(opened.ok, diagnostic(opened)).toBeTruthy();
    expect(opened.route).toBe('powerapps-grid-control');

    const inventory = await waitForGridInventory(fsm.page);
    evidence.inventory = inventory;
    const grid = inventory.grids.find((candidate) =>
      candidate.helperRoute === 'powerapps-grid-helper' && candidate.capabilities?.hasRows);
    expect(grid, diagnostic(inventory)).toBeTruthy();

    const localizedText = `${inventory.title || ''} ${grid.text || ''}`;
    expect(localizedText).toMatch(/\b(Contacts actifs|Nom complet|Adresse de messagerie|Trier)\b/i);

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
    await testInfo.attach('m4-grid-localization', {
      body: JSON.stringify(evidence, null, 2),
      contentType: 'application/json',
    });
  }
});

async function restartApp(fsm) {
  const terminated = await fsm.app.terminate();
  expect(terminated.ok, diagnostic(terminated)).toBeTruthy();
  const launched = await fsm.app.launch({ delayBeforeMs: 5_000, timeoutMs: 120_000 });
  expect(launched.ok, diagnostic(launched)).toBeTruthy();
  await waitForAppReady(fsm);
}

async function waitForAppReady(fsm) {
  await expect.poll(async () => fsm.page.evaluate(async () => {
    const offlineButton = [...document.querySelectorAll('[data-id="offlineButton"]')]
      .find((button) => {
        const rect = button.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      });
    const app = await window.Xrm?.Utility?.getGlobalContext?.()?.getCurrentAppProperties?.()
      .catch(() => null);
    return Boolean(offlineButton && (app?.appId || app?.AppId || app?.id));
  }), {
    timeout: 120_000,
    intervals: [1_000, 2_000, 5_000],
  }).toBeTruthy();
}

async function waitForGridInventory(page, timeoutMs = 60_000) {
  const started = Date.now();
  let inventory = null;
  while (Date.now() - started < timeoutMs) {
    inventory = await readGridInventory(page, []).catch(() => null);
    if (inventory?.grids?.some((grid) =>
      grid.helperRoute === 'powerapps-grid-helper' && grid.capabilities?.hasRows)) {
      return inventory;
    }
    await page.waitForTimeout(750);
  }
  throw new Error(`French Power Apps Grid did not become ready: ${diagnostic(inventory)}`);
}

async function forceOfflineDataRefresh(fsm) {
  const triggered = triggerSyncViaDeepLink(fsm.device, {
    orgUrl: fixture.org.url.replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
    appId: fixture.org.appId,
    tenantId: fixture.org.tenantId,
  });
  await fsm.reacquire({ timeoutMs: 120_000, delayBeforeMs: 5_000 });
  await waitForAppReady(fsm);
  const idle = await waitForSyncIdle(fsm.device, { timeoutMs: 5 * 60_000 });
  return { ok: true, triggered, idle };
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

function summarizeRoute(result) {
  return {
    ok: result?.ok ?? false,
    reason: result?.reason || null,
    table: result?.table || null,
    route: result?.route || null,
    family: result?.family || null,
    mode: result?.mode || null,
    registration: result?.registration?.key || result?.registration?.name || null,
  };
}
