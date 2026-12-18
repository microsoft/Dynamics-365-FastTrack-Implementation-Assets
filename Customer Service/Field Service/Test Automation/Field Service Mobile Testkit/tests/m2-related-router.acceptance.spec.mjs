import { test, expect } from './fixtures.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('routes the form Related menu and its selected list', async ({ fsm }, testInfo) => {
  test.setTimeout(6 * 60 * 1_000);

  let parent;
  await test.step('open an Account and inventory its Related choices', async () => {
    await fsm.cleanupDirtyFormBeforeNavigation({ action: 'discard' });
    const list = await fsm.list.openSitemapTable('account');
    await attach(testInfo, 'account-list-route', summarizeRoute(list));
    expect(list.ok, JSON.stringify(list.evidence)).toBeTruthy();
    const rows = await list.handler.rows();
    expect(rows.ok, JSON.stringify(rows)).toBeTruthy();
    const target = rows.rows[Math.min(1, rows.rows.length - 1)];
    const match = String(target?.aria || target?.text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .slice(-4)
      .join(' ');
    expect(match).toBeTruthy();
    const opened = await list.handler.openRow(match);
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    await expect.poll(async () => fsm.page.evaluate(() => {
      const form = document.querySelector('[data-id="editFormRoot"]');
      const related = document.querySelector('[role="tab"][aria-label="Related"]');
      const rect = form?.getBoundingClientRect?.();
      return Boolean(rect && rect.width > 2 && rect.height > 2 && related);
    }), {
      timeout: 45_000,
    }).toBe(true);
    parent = await fsm.form.context();
    expect(parent.entity).toBe('account');

    const inventory = await fsm.related.inventory();
    await attach(testInfo, 'account-related-inventory', inventory);
    expect(inventory.ok, JSON.stringify(inventory)).toBeTruthy();
    expect(inventory.choices).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'navContacts',
        label: 'Contacts',
      }),
    ]));
  });

  await test.step('open Contacts through Related and delegate its list', async () => {
    const related = await fsm.related.open({ id: 'navContacts' }, { table: 'contact' });
    await attach(testInfo, 'account-related-contacts-route', summarizeRoute(related));
    expect(related.ok, JSON.stringify(related.evidence)).toBeTruthy();
    expect(related.route).toBe('readonly-grid-control');
    expect(related.choice.id).toBe('navContacts');
    expect(related.evidence.related.opened.scope.dataId).toMatch(/^dataSetRoot_/);

    const rows = await related.handler.rows();
    await attach(testInfo, 'account-related-contact-rows', rows);
    expect(rows.ok, JSON.stringify(rows)).toBeTruthy();
    expect(rows.count).toBeGreaterThan(0);

    const closed = await related.handler.close();
    await attach(testInfo, 'account-related-return', closed);
    expect(closed.ok, JSON.stringify(closed)).toBeTruthy();
    const returned = await fsm.form.context();
    expect(returned.entity).toBe(parent.entity);
    expect(returned.id).toBe(parent.id);
  });

  await test.step('report Related as unavailable on Booking', async () => {
    let list = await fsm.list.openSitemapTable('bookableresourcebooking');
    if (!['agenda-control', 'booking-calendar-control'].includes(list.route)) {
      list = await fsm.list.switchRenderer('Booking Calendar Control', {
        table: 'bookableresourcebooking',
      });
    }
    expect(list.ok, JSON.stringify(list.evidence)).toBeTruthy();
    const opener = list.route === 'agenda-control'
      ? list.handler
      : list.handler.agenda();
    const calendar = await opener.inventory();
    if (calendar.mode !== 'agenda') {
      const agenda = await opener.selectView('agenda');
      expect(agenda.ok, JSON.stringify(agenda)).toBeTruthy();
    }
    const opened = await opener.openRow();
    expect(opened.ok, JSON.stringify(opened)).toBeTruthy();
    await expect.poll(async () => (await fsm.form.context()).entity, {
      timeout: 45_000,
    }).toBe('bookableresourcebooking');
    const inventory = await fsm.related.inventory();
    await attach(testInfo, 'booking-related-inventory', inventory);
    expect(inventory.ok).toBeFalsy();
    expect(inventory.reason).toBe('related-tab-unavailable');
  });
});

function summarizeRoute(result) {
  return {
    ok: result.ok,
    route: result.route,
    family: result.family,
    table: result.table,
    reason: result.reason,
    choice: result.choice,
    handler: result.handler?.constructor?.name || null,
    surface: result.evidence?.surface || null,
    related: result.evidence?.related || null,
  };
}

async function attach(testInfo, name, value) {
  await testInfo.attach(name, {
    body: JSON.stringify(value, null, 2),
    contentType: 'application/json',
  });
}
