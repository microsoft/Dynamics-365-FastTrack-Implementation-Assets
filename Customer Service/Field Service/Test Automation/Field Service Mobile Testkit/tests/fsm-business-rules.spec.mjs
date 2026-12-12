

import { test, expect } from './fixtures.mjs';
import { shot } from '../src/lib/evidence/reporting.mjs';

async function attachJson(testInfo, name, obj) {
  await testInfo.attach(name, { body: JSON.stringify(obj, null, 2), contentType: 'application/json' });
}

test('business rule: forcing end-before-start surfaces a form notification', async ({ fsm }, testInfo) => {
  const { device, page, form, controls, dialog, native } = fsm;

  // Preconditions: we must be on a booking form.
  const ctx = await test.step('on a booking form', async () => {
    const c = await form.context();
    expect(c.ok, 'a booking form is loaded (open a booking before running)').toBeTruthy();
    expect(c.entity).toBe('bookableresourcebooking');
    testInfo.annotations.push({ type: 'record', description: `id=${c.id}` });
    return c;
  });

  // Ensure the General tab (where start/end/duration render) is active.
  await test.step('navigate to the General tab', async () => {
    await page.locator('[data-id="tablist-fstab_general"]').first().click({ force: true, timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1200);
  });

  // Capture originals to restore later.
  const orig = await test.step('capture original start/end (for restore)', async () => {
    const start = (await form.getAttribute('starttime')).value;
    const end = (await form.getAttribute('endtime')).value;
    const duration = (await form.getAttribute('duration')).value;
    await attachJson(testInfo, 'original-values', { starttime: start, endtime: end, duration });
    return { start, end, duration };
  });

  // ACTION (UI-first, native OS date picker): set the END date BEFORE the start date.
  await test.step('drive the native date picker: set end date before start date', async () => {
    const startDate = new Date(orig.start);
    const badEnd = new Date(startDate);
    badEnd.setDate(badEnd.getDate() - 2); // two days before start -> invalid
    const res = await native.setDate('endtime', badEnd);
    await attachJson(testInfo, 'native-setDate-result', res);
    expect(res.ok, 'native date picker drove endtime').toBeTruthy();
    await shot(device, testInfo, '01-end-before-start');
  });

  // ORACLE: the business-rule notification must be present.
  await test.step('assert the notification oracle surfaces the business-rule warning', async () => {
    const notifications = await form.notifications();
    await attachJson(testInfo, 'form-notifications', notifications);
    // A time-related form notification must be present (warning or error).
    const timeRule = [...notifications.form].find((n) => /earlier|end time|start time|before/i.test(n.message));
    expect(timeRule, 'a time-rule notification is shown').toBeTruthy();
    testInfo.annotations.push({ type: 'business-rule', description: `${timeRule.level}: ${timeRule.message}` });
    // convenience oracle agrees
    expect(await form.hasNotification({ messageMatch: 'time' })).toBeTruthy();
  });

  // ORACLE: no unexpected modal dialog is blocking (dialog oracle wired).
  await test.step('no blocking modal dialog is present', async () => {
    const d = await dialog.read();
    await attachJson(testInfo, 'dialog-state', d);
    expect(d.present, 'no modal dialog blocking the form').toBeFalsy();
  });

  // ACTION (UI-first, standard combobox): drive duration by typing and by dropdown.
  await test.step('drive duration by typing and dropdown selection, then verify', async () => {
    const before = (await form.getAttribute('duration')).value;
    const typed = await controls.typeText('duration', '5 hours');
    const afterTyping = (await form.getAttribute('duration')).value;
    const dropdown = await controls.pickOption('duration', /1 hour|60 minutes|1 h/);
    const afterDropdown = (await form.getAttribute('duration')).value;
    await attachJson(testInfo, 'duration-change', {
      before,
      typed,
      afterTyping,
      expectedAfterTyping: 300,
      dropdown,
      afterDropdown,
      expectedAfterDropdown: 60,
    });
    expect(typed.ok, 'duration accepted typed UI value').toBeTruthy();
    expect(afterTyping, 'duration changed via UI typing').toBe(300);
    expect(dropdown.ok, 'duration dropdown option selected').toBeTruthy();
    expect(afterDropdown, 'duration changed via dropdown selection').toBe(60);
  });

  // RESTORE originals (non-destructive).
  await test.step('restore original values', async () => {
    await form.setAttribute('starttime', orig.start);
    await form.setAttribute('endtime', orig.end);
    await form.setAttribute('duration', orig.duration);
    await shot(device, testInfo, '02-restored');
  });
});
