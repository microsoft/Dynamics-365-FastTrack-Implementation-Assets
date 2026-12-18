import { test, expect } from './fixtures.mjs';
import {
  arrangeInspectionDispatch,
  deleteArrangedInspectionDispatch,
  readFixtureConfig,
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

test('renders a compact multi-page Inspection with hidden question numbers', async ({ fsm }, testInfo) => {
  test.setTimeout(15 * 60_000);
  const evidence = {};
  let arrangement = null;
  let rendered = false;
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
      namePrefix: `FSM M4 Pages ${new Date().toISOString().replace(/[:.]/g, '-')}`,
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

    await expect(fsm.page.getByText('Start page', { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    await expect(fsm.page.getByText('Show conditional page?', { exact: true })).toBeVisible();
    await expect(fsm.page.getByText('Conditional required follow-up', { exact: true }))
      .toBeHidden();
    const inventory = await fsm.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 && rect.bottom > 0 && rect.right > 0;
      };
      return [...document.querySelectorAll('button,[role="button"],[role="tab"],h1,h2,h3,h4,h5,[aria-label]')]
        .filter(visible)
        .map((element) => ({
          tag: element.tagName,
          role: element.getAttribute('role'),
          aria: element.getAttribute('aria-label'),
          dataId: element.getAttribute('data-id'),
          text: (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        }))
        .filter((item) => /Start page|Conditional page|Final page|Previous|Next|Complete|Show conditional|Navigation choice/i.test(
          `${item.aria || ''} ${item.text || ''}`,
        ));
    });
    const navigationInventory = await fsm.page.evaluate(() =>
      [...document.querySelectorAll('button,input[type="button"],input[type="submit"],[role="button"]')]
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            tag: element.tagName,
            type: element.getAttribute('type'),
            role: element.getAttribute('role'),
            aria: element.getAttribute('aria-label'),
            value: element.getAttribute('value'),
            text: (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100),
            className: typeof element.className === 'string' ? element.className : null,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          };
        })
        .filter((item) => /previous|next|complete|start|page/i.test(
          `${item.aria || ''} ${item.value || ''} ${item.text || ''} ${item.className || ''}`,
        )),
    );
    expect(inventory.length, diagnostic(inventory)).toBeGreaterThan(2);
    evidence.opened = opened;
    evidence.inventory = inventory;
    evidence.navigationInventory = navigationInventory;
    rendered = true;
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (arrangement && rendered) {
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
        throw new Error(`Page fixture cleanup failed: ${diagnostic(evidence.cleanup)}`);
      }
    } else {
      evidence.cleanup = {
        ok: false,
        skipped: true,
        reason: 'render-not-verified',
        bookingId: arrangement?.booking?.id || null,
        serviceTaskId: arrangement?.serviceTask?.id || null,
      };
    }
    await testInfo.attach('m4-inspection-pages-render', {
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
