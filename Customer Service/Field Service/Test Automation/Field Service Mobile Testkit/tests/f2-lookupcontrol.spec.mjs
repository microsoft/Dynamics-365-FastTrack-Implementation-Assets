// f2-lookupcontrol.spec.mjs — configured LookupControl coverage.

import { test, expect } from './fixtures.mjs';
import { shot, attachJson } from '../src/lib/evidence/reporting.mjs';
import {
  BOOKING_DISABLED_CLICKTHROUGH_CANDIDATES,
  findRenderedLookupTargets,
} from '../src/lib/core/record-navigation.mjs';

test('routes Booking resource LookupControl with disabled click-through', async ({ fsm }, testInfo) => {
  const { device, page, form, controls } = fsm;

  await test.step('open a Booking form', async () => {
    await controls.handleUnsavedChanges('discard');
    await controls.closeDrawerLookupSurface();
    const opened = await fsm.recordNavigator.openByQuery(
      'bookableresourcebooking',
      '?$select=bookableresourcebookingid,name,starttime&$orderby=starttime desc&$top=10',
    );
    await attachJson(testInfo, 'booking-open-result', opened);
    expect(opened.ok, `Booking form opens: ${JSON.stringify(opened)}`).toBeTruthy();
    await page.waitForTimeout(1000);
    await fsm.expectNoBlockingDialog('after opening Booking for disabled lookup coverage');
    await shot(device, testInfo, 'f2-lookup-disabled-01-booking');
  });

  await test.step('detect resource LookupControl configuration before probing click-through capability', async () => {
    const targets = await findRenderedLookupTargets(form, controls, BOOKING_DISABLED_CLICKTHROUGH_CANDIDATES, { requireValue: true });
    await attachJson(testInfo, 'booking-valued-lookup-targets', targets);
    expect(targets.ok, `Booking exposes at least one rendered valued lookup: ${JSON.stringify(targets)}`).toBeTruthy();

    const detections = [];
    let routed = null;
    for (const target of targets.targets) {
      const controlRoute = await fsm.controlRouter.forField(target.field);
      const detection = controlRoute.detection;
      detections.push({ target, route: controlRoute.route, detection });
      if (controlRoute.ok && controlRoute.route === 'lookup-control' && detection.configured?.disableLookupClickthrough === true) {
        routed = { target, detection, route: controlRoute.route, handler: controlRoute.handler };
        break;
      }
    }

    await attachJson(testInfo, 'booking-lookup-control-type-detections', {
      detections,
      routed: routed ? { target: routed.target, detection: routed.detection, route: routed.route } : null,
    });
    expect(routed, `A rendered valued Booking lookup is configured as LookupControl with click-through disabled: ${JSON.stringify({ detections })}`).toBeTruthy();
    expect(routed.target.lookup?.id, `Detected LookupControl target is set: ${JSON.stringify(routed)}`).toBeTruthy();
    testInfo.annotations.push({ type: 'disabled-lookup-field', description: `${routed.target.field} (${routed.detection.configured?.implementationName})` });

    const disabled = {
      family: routed.detection.family,
      field: routed.target.field,
      probe: await routed.handler.probeClickThrough(),
    };

    await attachJson(testInfo, 'booking-disabled-clickthrough-probe', disabled);
    expect(disabled.probe.ok, `LookupControl click-through probe completes: ${JSON.stringify(disabled)}`).toBeTruthy();
    expect(disabled.probe.navigated, `Disabled lookup did not navigate: ${JSON.stringify(disabled)}`).toBeFalsy();
    await fsm.expectNoBlockingDialog('after disabled lookup click-through probe');
  });
});
