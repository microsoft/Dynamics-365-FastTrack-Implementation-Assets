// f2-service-view-control.spec.mjs — Service View Control closeout.

import { test } from './fixtures.mjs';
import {
  BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS,
  runConcreteSpecialistControlCloseout,
} from '../src/lib/index.mjs';

test.setTimeout(300_000);

test('Service View Control routes, opens a row, and recovers', async ({ fsm }, testInfo) => {
  await runConcreteSpecialistControlCloseout({
    fsm,
    testInfo,
    control: BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.serviceView,
  });
});
