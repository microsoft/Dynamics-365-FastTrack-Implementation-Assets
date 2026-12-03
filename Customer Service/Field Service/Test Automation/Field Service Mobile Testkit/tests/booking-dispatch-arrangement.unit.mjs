import assert from 'node:assert/strict';
import {
  arrangeBookingDispatch,
  deleteArrangedBooking,
} from '../src/lib/index.mjs';

assert.equal(typeof arrangeBookingDispatch, 'function');
assert.equal(typeof deleteArrangedBooking, 'function');
await assert.rejects(
  () => arrangeBookingDispatch({ orgUrl: 'https://contoso.crm.dynamics.com' }),
  /valid resourceId/,
);

const calls = [];
const resourceId = '11111111-1111-4111-8111-111111111111';
await assert.rejects(() => arrangeBookingDispatch({
  orgUrl: 'https://testing.crm.dynamics.com',
  resourceId,
  statusId: '00000000-0000-0000-0000-000000000000',
}), /valid statusId/);
const workOrderId = '22222222-2222-4222-8222-222222222222';
const productId = '33333333-3333-4333-8333-333333333333';
const unitId = '44444444-4444-4444-8444-444444444444';
const bookingId = '55555555-5555-4555-8555-555555555555';
const request = async (_client, path, options = {}) => {
  calls.push({ path, options });
  if (path.startsWith('/msdyn_workorderservicetasks?')) {
    return {
      value: [
        {
          msdyn_workorderservicetaskid: '88888888-8888-4888-8888-888888888888',
          msdyn_name: 'Inspection task',
          msdyn_percentcomplete: 0,
          msdyn_inspectionenabled: true,
          _msdyn_inspection_value: '99999999-9999-4999-8999-999999999999',
          _msdyn_workorder_value: workOrderId,
        },
        {
          msdyn_workorderservicetaskid: '66666666-6666-4666-8666-666666666666',
          msdyn_name: 'Task 1',
          msdyn_percentcomplete: 0,
          _msdyn_workorder_value: workOrderId,
        },
        {
          msdyn_workorderservicetaskid: '77777777-7777-4777-8777-777777777777',
          msdyn_name: 'Task 2',
          msdyn_percentcomplete: 0,
          _msdyn_workorder_value: workOrderId,
        },
      ],
    };
  }
  if (path.startsWith(`/msdyn_workorders(${workOrderId})`)) {
    return {
      msdyn_workorderid: workOrderId,
      msdyn_name: 'WO-1',
      statecode: 0,
    };
  }
  if (path.startsWith('/products?')) {
    return {
      value: [{
        productid: productId,
        name: 'Test product',
        _defaultuomid_value: unitId,
        msdyn_fieldserviceproducttype: 690970001,
      }],
    };
  }
  if (path.startsWith('/bookableresourcebookings?')) {
    return {
      bookableresourcebookingid: bookingId,
      name: 'FSM M3 test',
      starttime: options.body.starttime,
      endtime: options.body.endtime,
      _resource_value: resourceId,
    };
  }
  throw new Error(`Unexpected request: ${path}`);
};
const arranged = await arrangeBookingDispatch({
  orgUrl: 'https://contoso.crm.dynamics.com',
  resourceId,
  token: 'test-token',
  startTime: '2026-08-17T08:00:00.000Z',
  request,
});
assert.equal(arranged.booking.id, bookingId);
assert.equal(arranged.booking.starttime, '2026-08-17T08:00:00.000Z');
assert.equal(arranged.booking.endtime, '2026-08-17T08:30:00.000Z');
assert.deepEqual(
  arranged.serviceTasks.map((task) => task.id),
  [
    '66666666-6666-4666-8666-666666666666',
    '77777777-7777-4777-8777-777777777777',
  ],
);
assert.equal(calls.find((call) => call.path.startsWith('/bookableresourcebookings?')).options.body.duration, 30);

const cleanupCalls = [];
const cleanup = await deleteArrangedBooking({
  orgUrl: 'https://contoso.crm.dynamics.com',
  bookingId,
  token: 'test-token',
  request: async (_client, path, options) => cleanupCalls.push({ path, options }),
});
assert.deepEqual(cleanup, { ok: true, bookingId });
assert.deepEqual(cleanupCalls, [{
  path: `/bookableresourcebookings(${bookingId})`,
  options: { method: 'DELETE' },
}]);

console.log('booking dispatch arrangement unit checks passed');
