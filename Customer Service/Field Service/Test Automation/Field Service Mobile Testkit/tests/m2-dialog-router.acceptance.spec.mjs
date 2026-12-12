import { test, expect } from './fixtures.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

async function closeAcceptanceDialogs(fsm) {
  for (let index = 0; index < 6; index++) {
    const routed = await fsm.dialogs.route();
    if (!routed.ok) return;
    const closed = await routed.handler.close();
    if (!closed.ok) return;
    await fsm.page.waitForTimeout(300).catch(() => {});
  }
}

test.afterEach(async ({ fsm }) => {
  await closeAcceptanceDialogs(fsm).catch(() => {});
});

test('routes WebView and native dialog families with explicit safe actions', async ({ fsm }, testInfo) => {
  test.setTimeout(5 * 60 * 1_000);
  const evidence = [];
  await closeAcceptanceDialogs(fsm);

  await test.step('route and cancel a standard confirm dialog', async () => {
    await fsm.page.evaluate(() => {
      window.__fsmDialogAcceptance = window.Xrm.Navigation.openConfirmDialog({
        title: 'DialogRouter acceptance',
        text: 'Verify explicit confirmation handling.',
        confirmButtonLabel: 'Yes',
        cancelButtonLabel: 'No',
      });
    });
    const routed = await fsm.dialogs.route();
    expect(routed.ok).toBeTruthy();
    expect(routed.route).toBe('dialog-confirm');
    const capabilities = await routed.handler.capabilities();
    expect(capabilities.actions).toContain('confirm');
    expect(capabilities.actions).toContain('cancel');
    const closed = await routed.handler.act('cancel');
    expect(closed.ok).toBeTruthy();
    evidence.push({ family: 'confirm', routed: routed.evidence, capabilities, closed });
  });

  await test.step('route, capture, and close a script error dialog', async () => {
    await fsm.page.evaluate(() => {
      window.__fsmDialogAcceptance = window.Xrm.Navigation.openErrorDialog({
        message: 'DialogRouter acceptance error.',
        details: 'Synthetic acceptance detail; no customer data.',
      });
    });
    const routed = await fsm.dialogs.route();
    expect(routed.ok).toBeTruthy();
    expect(routed.route).toBe('dialog-script-error');
    expect(routed.evidence.dialog.message).toMatch(/DialogRouter acceptance error/i);
    const closed = await routed.handler.act('ok');
    expect(closed.ok).toBeTruthy();
    evidence.push({ family: 'script-error', routed: routed.evidence, closed });
  });

  await test.step('route a non-actionable progress dialog and wait for closure', async () => {
    await fsm.page.evaluate(() => {
      window.Xrm.Utility.showProgressIndicator('DialogRouter progress acceptance');
      window.setTimeout(() => window.Xrm.Utility.closeProgressIndicator(), 8000);
    });
    await fsm.page.waitForTimeout(500);
    const routed = await fsm.dialogs.route();
    expect(routed.ok).toBeTruthy();
    expect(routed.route).toBe('dialog-progress');
    const capabilities = await routed.handler.capabilities();
    expect(capabilities.actions).toEqual([]);
    const closed = await routed.handler.close();
    expect(closed.ok).toBeTruthy();
    evidence.push({ family: 'progress', routed: routed.evidence, capabilities, closed });
  });

  await test.step('route and cancel the Android native date picker', async () => {
    const list = await fsm.list.openSitemapTable('bookableresourcebooking');
    expect(list.ok, JSON.stringify(list)).toBeTruthy();
    const booking = await list.handler.openRow();
    expect(booking.ok, JSON.stringify(booking)).toBeTruthy();
    const context = await fsm.form.context();
    expect(context.entity).toBe('bookableresourcebooking');
    await fsm.page.locator('[data-id="tablist-fstab_general"]').first()
      .click({ force: true, timeout: 5_000 }).catch(() => {});
    await fsm.page.waitForTimeout(1_200);
    const opened = await fsm.native._openPicker('starttime', 'date');
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    const routed = await fsm.dialogs.route();
    expect(routed.ok).toBeTruthy();
    expect(routed.route).toBe('dialog-native-date-picker');
    const capabilities = await routed.handler.capabilities();
    expect(capabilities.actions).toContain('cancel');
    const closed = await routed.handler.close();
    expect(closed.ok).toBeTruthy();
    evidence.push({ family: 'native-date-picker', routed: routed.evidence, capabilities, closed });
  });

  await testInfo.attach('dialog-router', {
    body: JSON.stringify(evidence, null, 2),
    contentType: 'application/json',
  });
});
