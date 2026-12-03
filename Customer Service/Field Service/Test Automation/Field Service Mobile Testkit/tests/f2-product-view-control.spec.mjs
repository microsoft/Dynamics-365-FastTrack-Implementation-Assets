// f2-product-view-control.spec.mjs — Product View Control closeout.

import { test } from './fixtures.mjs';
import {
  BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS,
  runConcreteSpecialistControlCloseout,
} from '../src/lib/index.mjs';

test.setTimeout(300_000);

test('Product View Control routes, opens a row, and recovers', async ({ fsm }, testInfo) => {
  await runConcreteSpecialistControlCloseout({
    fsm,
    testInfo,
    control: BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS.productView,
  });
});
