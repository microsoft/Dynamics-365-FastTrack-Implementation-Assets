import { test, expect } from './fixtures.mjs';

test.use({
  fsmAttachMetadata: false,
  fsmTraceEnabled: false,
  fsmTraceSnapshots: false,
});

test('inventories FSM notifications without treating its foreground service as a push', async ({ fsm }, testInfo) => {
  const all = await fsm.notifications.inventory({
    includeService: true,
    includeGroupSummaries: true,
  });
  const push = await fsm.notifications.inventory();

  expect(all.every((notification) =>
    notification.package === 'com.microsoft.crm.crmphone.fieldServices'
  )).toBeTruthy();
  expect(push.every((notification) => !notification.service)).toBeTruthy();
  expect(push.every((notification) => !notification.groupSummary)).toBeTruthy();
  expect(all.filter((notification) => notification.service).length).toBeGreaterThanOrEqual(1);

  await testInfo.attach('notification-inventory', {
    body: JSON.stringify({ all, push }, null, 2),
    contentType: 'application/json',
  });
});
