// f2-unavailable-record.spec.mjs — reusable oracle for the "Record is unavailable" state.
//
// This does not try to reproduce the condition. It proves the oracle is usable
// and that the current screen is not unexpectedly in the unavailable-record
// state. Scenario tests can call form.unavailableRecord() when they expect this
// negative case.

import { test, expect } from './fixtures.mjs';

test('current page is not unexpectedly showing Record is unavailable', async ({ fsm }, testInfo) => {
  const unavailable = await fsm.form.unavailableRecord();
  await testInfo.attach('unavailable-record-state', {
    body: JSON.stringify(unavailable, null, 2),
    contentType: 'application/json',
  });
  expect(unavailable.present, `unexpected unavailable-record state: ${JSON.stringify(unavailable)}`).toBeFalsy();
});
