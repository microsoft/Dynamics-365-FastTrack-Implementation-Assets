import { test, expect } from './fixtures.mjs';
import {
  attachJson,
  dataverseRequest,
  deleteDataverseRecordWithRetry,
  readCreateFormCapability,
  readFixtureConfig,
} from '../src/lib/index.mjs';

test.beforeAll(() => {
  ({ fixture } = readFixtureConfig());
  (dataverse = {
  orgUrl: fixture.org.url,
  tenantId: fixture.org.tenantId,
  userAgent: 'FieldServiceMobile-PlaywrightTestkit-0.1 (time-off-request)',
});
});

const ENTITY = 'msdyn_timeoffrequest';
const ENTITY_SET = 'msdyn_timeoffrequests';
let fixture;
let dataverse;

test.setTimeout(11 * 60_000);

test('creates a Time Off Request through the mobile form', async ({ fsm, fsmStep, fsmModal }, testInfo) => {
  const start = new Date();
  start.setDate(start.getDate() + 2);
  start.setHours(9, 0, 0, 0);
  const end = new Date(start);
  end.setHours(10, 0, 0, 0);
  let createdId = null;

  try {
    await fsmStep('open Time Off Requests from the sitemap', async () => {
      await fsm.cleanupDirtyFormBeforeNavigation();
      const routed = await fsm.list.openSitemapTable(ENTITY);
      await attachJson(testInfo, 'time-off-list-route', routed);
      expect(routed.ok, JSON.stringify(routed, null, 2)).toBeTruthy();
    });

    await fsmStep('open a new Time Off Request through the list command bar', async () => {
      const routed = await fsm.commands.route({ context: 'list' });
      await attachJson(testInfo, 'time-off-list-commands', routed);
      expect(routed.ok, JSON.stringify(routed, null, 2)).toBeTruthy();
      const opened = await routed.handler.execute(/^New$/i);
      await attachJson(testInfo, 'time-off-new-command', opened);
      expect(opened.ok, JSON.stringify(opened, null, 2)).toBeTruthy();
      await expect.poll(async () => (await fsm.form.context()).entity, {
        timeout: 45_000,
        message: 'Time Off Request create form should open',
      }).toBe(ENTITY);
    });

    await fsmStep('validate the Time Off Request create form contract', async () => {
      const capability = await readCreateFormCapability(fsm.page);
      await attachJson(testInfo, 'time-off-create-form', capability);
      expect(capability.ok, JSON.stringify(capability, null, 2)).toBeTruthy();
      expect(capability.entity).toBe(ENTITY);
      expect(capability.id).toBe('');
      for (const field of ['msdyn_resource', 'msdyn_starttime', 'msdyn_endtime']) {
        expect(
          capability.attrs.some((attribute) => attribute.name === field),
          `Time Off Request form should contain ${field}`
        ).toBeTruthy();
      }
    });

    await fsmModal('fill the Time Off Request through routed field handlers', {
      routes: ['dialog-native-date-picker', 'dialog-native-time-picker'],
    }, async ({ step }) => {
      await step('set the requested time range', async () => {
        const results = {
          start: await fsm.field.set('msdyn_starttime', start),
          end: await fsm.field.set('msdyn_endtime', end),
        };
        const capability = await readCreateFormCapability(fsm.page);
        const resource = capability.attrs.find((attribute) => attribute.name === 'msdyn_resource');
        if (!resource?.value?.length) {
          results.resource = await fsm.field.set('msdyn_resource', fixture.resource.name);
        }
        const after = await readCreateFormCapability(fsm.page);
        const startValue = after.attrs.find((attribute) => attribute.name === 'msdyn_starttime')?.value;
        const endValue = after.attrs.find((attribute) => attribute.name === 'msdyn_endtime')?.value;
        await attachJson(testInfo, 'time-off-field-results', { results, startValue, endValue });
        for (const [field, result] of Object.entries(results)) {
          expect(result.ok, `${field}: ${JSON.stringify(result, null, 2)}`).toBeTruthy();
        }
        expect(
          new Date(endValue).getTime(),
          `End Time must be later than Start Time: ${JSON.stringify({ startValue, endValue, results }, null, 2)}`
        ).toBeGreaterThan(new Date(startValue).getTime());
      });
    });

    await fsmStep('save the Time Off Request through the form command bar', async () => {
      const routed = await fsm.commands.route({ context: 'form' });
      await attachJson(testInfo, 'time-off-form-commands', routed);
      expect(routed.ok, JSON.stringify(routed, null, 2)).toBeTruthy();
      const saved = await routed.handler.save();
      await attachJson(testInfo, 'time-off-save', saved);
      expect(saved.ok, JSON.stringify(saved, null, 2)).toBeTruthy();
      await expect.poll(async () => (await fsm.form.context()).id, {
        timeout: 45_000,
        message: 'Saved Time Off Request should expose its record ID',
      }).toMatch(/^[0-9a-f-]{36}$/);
      createdId = (await fsm.form.context()).id;
    });

    await fsmStep('verify the Time Off Request in Dataverse', async () => {
      const record = await expect.poll(async () => dataverseRequest(
        dataverse,
        `/${ENTITY_SET}(${createdId})?` +
          '$select=msdyn_timeoffrequestid,msdyn_name,msdyn_starttime,msdyn_endtime,msdyn_duration,statuscode,_msdyn_resource_value',
      ).catch(() => null), {
        timeout: 60_000,
        intervals: [1_000, 2_000, 5_000],
        message: 'Created Time Off Request should reach Dataverse',
      }).not.toBeNull();
      void record;
      const server = await dataverseRequest(
        dataverse,
        `/${ENTITY_SET}(${createdId})?` +
          '$select=msdyn_timeoffrequestid,msdyn_name,msdyn_starttime,msdyn_endtime,msdyn_duration,statuscode,_msdyn_resource_value',
      );
      await attachJson(testInfo, 'time-off-server-record', server);
      expect(server.msdyn_timeoffrequestid).toBe(createdId);
      expect(server.msdyn_name).toBeTruthy();
      expect(server.msdyn_starttime).toBeTruthy();
      expect(server.msdyn_endtime).toBeTruthy();
      expect(new Date(server.msdyn_endtime).getTime()).toBeGreaterThan(
        new Date(server.msdyn_starttime).getTime()
      );
      expect(Number(server.msdyn_duration)).toBeGreaterThanOrEqual(0);
      expect(server._msdyn_resource_value).toBeTruthy();
      expect(server.statuscode).toBe(2);
    });
  } finally {
    if (createdId) {
      const cleanup = await deleteDataverseRecordWithRetry(
        dataverse,
        `/${ENTITY_SET}(${createdId})`,
      );
      const result = { ...cleanup, id: createdId };
      await attachJson(testInfo, 'time-off-cleanup', result);
      expect(result.ok, JSON.stringify(result, null, 2)).toBeTruthy();
    } else {
      const cleanup = await fsm.cleanupDirtyFormBeforeNavigation().catch((error) => ({
        ok: false,
        error: String(error?.message || error),
      }));
      await attachJson(testInfo, 'time-off-ui-cleanup', cleanup);
    }
  }
});
