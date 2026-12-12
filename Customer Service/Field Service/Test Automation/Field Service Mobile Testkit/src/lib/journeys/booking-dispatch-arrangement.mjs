import {
  dataverseRequest,
  getDataverseAccessToken,
} from '../discovery/offline-profile.mjs';

const SCHEDULED_STATUS_ID = 'f16d80d1-fd07-4237-8b69-187a11eb75f9';
const NON_INVENTORY_PRODUCT_TYPE = 690970001;

export async function arrangeBookingDispatch({
  orgUrl,
  tenantId,
  resourceId,
  statusId = SCHEDULED_STATUS_ID,
  startTime = new Date(Date.now() + 2 * 60_000),
  durationMinutes = 30,
  namePrefix = 'FSM M3',
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M3-dispatch-arrangement)',
  request = dataverseRequest,
} = {}) {
  requireGuid(resourceId, 'resourceId');
  requireGuid(statusId, 'statusId');
  if (!orgUrl) throw new Error('arrangeBookingDispatch requires orgUrl.');

  const client = {
    orgUrl,
    tenantId,
    auth,
    token: token || getDataverseAccessToken({ orgUrl, tenantId, auth }),
    userAgent,
    request,
  };
  const work = await selectWorkOrderFixture(client, { namePrefix });
  const product = await selectNonInventoryProduct(client);
  const start = new Date(startTime);
  if (Number.isNaN(start.getTime())) throw new Error(`Invalid startTime: ${startTime}`);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const name = `${namePrefix} ${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
  const booking = await client.request(
    client,
    '/bookableresourcebookings?$select=bookableresourcebookingid,name,createdon,starttime,endtime,_msdyn_workorder_value,_resource_value,_bookingstatus_value',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        name,
        starttime: start.toISOString(),
        endtime: end.toISOString(),
        duration: durationMinutes,
        'Resource@odata.bind': `/bookableresources(${cleanGuid(resourceId)})`,
        'BookingStatus@odata.bind': `/bookingstatuses(${cleanGuid(statusId)})`,
        'msdyn_workorder@odata.bind': `/msdyn_workorders(${work.id})`,
      },
    },
  );

  const bookingId = cleanGuid(booking?.bookableresourcebookingid);
  if (!bookingId) {
    throw new Error(`Booking creation returned no identity: ${JSON.stringify(booking)}`);
  }
  return {
    ok: true,
    booking: {
      id: bookingId,
      name: booking.name || name,
      createdon: booking.createdon || null,
      starttime: booking.starttime || start.toISOString(),
      endtime: booking.endtime || end.toISOString(),
      statusId: cleanGuid(booking._bookingstatus_value || statusId),
      resourceId: cleanGuid(booking._resource_value || resourceId),
    },
    workOrder: work,
    serviceTasks: work.serviceTasks,
    product,
  };
}

export async function deleteArrangedBooking({
  orgUrl,
  tenantId,
  bookingId,
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M3-dispatch-cleanup)',
  request = dataverseRequest,
} = {}) {
  requireGuid(bookingId, 'bookingId');
  if (!orgUrl) throw new Error('deleteArrangedBooking requires orgUrl.');
  await request(
    {
      orgUrl,
      tenantId,
      auth,
      token: token || getDataverseAccessToken({ orgUrl, tenantId, auth }),
      userAgent,
    },
    `/bookableresourcebookings(${cleanGuid(bookingId)})`,
    { method: 'DELETE' },
  );
  return { ok: true, bookingId: cleanGuid(bookingId) };
}

async function selectWorkOrderFixture(client, { namePrefix }) {
  const tasks = await client.request(
    client,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name,msdyn_percentcomplete,' +
      '_msdyn_workorder_value,_msdyn_tasktype_value,msdyn_inspectionenabled,' +
      '_msdyn_inspection_value,_msdyn_inspectiondefinitionid_value,' +
      '_msdyn_inspectionresponseid_value,statecode&' +
      '$filter=statecode eq 0 and _msdyn_workorder_value ne null and ' +
      'msdyn_inspectionenabled ne true&' +
      '$orderby=createdon desc&$top=200',
  );
  const grouped = groupIncompleteTasks(tasks?.value || []);
  const existing = [...grouped.entries()].find(([, rows]) => rows.length >= 2);
  if (existing) return readWorkOrder(client, existing[0], existing[1].slice(0, 2));

  const workOrderId = existing?.[0] || grouped.keys().next().value || await findActiveWorkOrderId(client);
  if (!workOrderId) throw new Error('No active Work Order is available for the M3 journey.');
  const existingTasks = grouped.get(workOrderId) || [];
  const taskTypeId =
    cleanGuid(existingTasks.find((task) => task.taskTypeId)?.taskTypeId) ||
    await findTaskTypeId(client);
  while (existingTasks.length < 2) {
    const index = existingTasks.length + 1;
    const created = await client.request(
      client,
      '/msdyn_workorderservicetasks?$select=msdyn_workorderservicetaskid,msdyn_name,msdyn_percentcomplete,_msdyn_workorder_value,_msdyn_tasktype_value',
      {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          msdyn_name: `${namePrefix} Service Task ${index} ${Date.now()}`,
          'msdyn_workorder@odata.bind': `/msdyn_workorders(${workOrderId})`,
          'msdyn_tasktype@odata.bind': `/msdyn_servicetasktypes(${taskTypeId})`,
        },
      },
    );
    existingTasks.push(mapTask(created));
  }
  return readWorkOrder(client, workOrderId, existingTasks.slice(0, 2));
}

async function readWorkOrder(client, id, serviceTasks) {
  const row = await client.request(
    client,
    `/msdyn_workorders(${cleanGuid(id)})?` +
      '$select=msdyn_workorderid,msdyn_name,_msdyn_pricelist_value,_msdyn_serviceaccount_value,statecode',
  );
  const serviceAccountId = cleanGuid(row._msdyn_serviceaccount_value) || null;
  const serviceAccount = serviceAccountId
    ? await client.request(client, `/accounts(${serviceAccountId})?$select=accountid,name`)
    : null;
  return {
    id: cleanGuid(row.msdyn_workorderid || id),
    name: row.msdyn_name || cleanGuid(id),
    priceListId: cleanGuid(row._msdyn_pricelist_value) || null,
    serviceAccount: serviceAccountId
      ? { id: serviceAccountId, name: serviceAccount?.name || serviceAccountId }
      : null,
    serviceTasks,
  };
}

async function findActiveWorkOrderId(client) {
  const rows = await client.request(
    client,
    '/msdyn_workorders?$select=msdyn_workorderid&$filter=statecode eq 0&$orderby=createdon desc&$top=1',
  );
  return cleanGuid(rows?.value?.[0]?.msdyn_workorderid) || null;
}

async function findTaskTypeId(client) {
  const rows = await client.request(
    client,
    '/msdyn_servicetasktypes?$select=msdyn_servicetasktypeid&$filter=statecode eq 0&$orderby=msdyn_name asc&$top=1',
  );
  const id = cleanGuid(rows?.value?.[0]?.msdyn_servicetasktypeid);
  if (!id) throw new Error('No active Service Task Type is available for fixture creation.');
  return id;
}

async function selectNonInventoryProduct(client) {
  const rows = await client.request(
    client,
    '/products?$select=productid,name,_defaultuomid_value,msdyn_fieldserviceproducttype&' +
      `$filter=statecode eq 0 and msdyn_fieldserviceproducttype eq ${NON_INVENTORY_PRODUCT_TYPE}&` +
      '$orderby=name asc&$top=1',
  );
  const row = rows?.value?.[0];
  if (!row?.productid) {
    throw new Error('No active Non-Inventory Field Service product is available for the M3 journey.');
  }
  return {
    id: cleanGuid(row.productid),
    name: row.name || cleanGuid(row.productid),
    unitId: cleanGuid(row._defaultuomid_value) || null,
    fieldServiceProductType: row.msdyn_fieldserviceproducttype,
  };
}

function groupIncompleteTasks(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const workOrderId = cleanGuid(row._msdyn_workorder_value);
    if (!workOrderId || Number(row.msdyn_percentcomplete || 0) >= 100) continue;
    const task = mapTask(row);
    if (task.inspectionEnabled || task.inspectionId || task.inspectionDefinitionId) continue;
    const current = grouped.get(workOrderId) || [];
    current.push(task);
    grouped.set(workOrderId, current);
  }
  return grouped;
}

function mapTask(row) {
  return {
    id: cleanGuid(row?.msdyn_workorderservicetaskid),
    name: row?.msdyn_name || cleanGuid(row?.msdyn_workorderservicetaskid),
    percentComplete: row?.msdyn_percentcomplete ?? null,
    taskTypeId: cleanGuid(row?._msdyn_tasktype_value) || null,
    inspectionEnabled: row?.msdyn_inspectionenabled === true,
    inspectionId: cleanGuid(row?._msdyn_inspection_value) || null,
    inspectionDefinitionId: cleanGuid(row?._msdyn_inspectiondefinitionid_value) || null,
    inspectionResponseId: cleanGuid(row?._msdyn_inspectionresponseid_value) || null,
  };
}

function requireGuid(value, name) {
  if (!cleanGuid(value)) throw new Error(`arrangeBookingDispatch requires a valid ${name}.`);
}

function cleanGuid(value) {
  const guid = String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
  return guid !== '00000000-0000-0000-0000-000000000000'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)
    ? guid
    : '';
}
