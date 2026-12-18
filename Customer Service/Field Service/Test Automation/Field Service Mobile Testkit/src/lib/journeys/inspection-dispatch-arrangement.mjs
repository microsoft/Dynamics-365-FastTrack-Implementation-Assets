import {
  dataverseRequest,
  getDataverseAccessToken,
} from '../discovery/offline-profile.mjs';
import {
  arrangeBookingDispatch,
  deleteArrangedBooking,
} from './booking-dispatch-arrangement.mjs';
import {
  DEFAULT_INSPECTION_TEMPLATE_NAME,
  ensureBasicMobileInspectionTemplate,
  ensureInspectionBehaviorTemplate,
  ensureLocalizedInspectionTemplate,
  ensureStructuredInspectionTemplate,
} from './inspection-template-fixture.mjs';

export async function arrangeInspectionDispatch({
  orgUrl,
  tenantId,
  resourceId,
  startTime = new Date(Date.now() + 5 * 60_000),
  durationMinutes = 45,
  namePrefix = 'FSM M4 Inspection',
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-arrangement)',
  request = dataverseRequest,
  templateKind = 'basic',
  templateOptions = {},
} = {}) {
  if (!orgUrl) throw new Error('arrangeInspectionDispatch requires orgUrl.');
  if (!cleanGuid(resourceId)) {
    throw new Error('arrangeInspectionDispatch requires a valid resourceId.');
  }
  const accessToken = token || getDataverseAccessToken({ orgUrl, tenantId, auth });
  const client = { orgUrl, tenantId, auth, token: accessToken, userAgent };
  const ensureTemplate = templateKind === 'structured'
    ? ensureStructuredInspectionTemplate
    : templateKind === 'behavior'
      ? ensureInspectionBehaviorTemplate
      : templateKind === 'localized'
        ? ensureLocalizedInspectionTemplate
        : ensureBasicMobileInspectionTemplate;
  const inspection = await ensureTemplate({
    orgUrl,
    tenantId,
    ...templateOptions,
    token: accessToken,
    auth,
    userAgent,
    request,
  });
  const taskType = await ensureInspectionTaskType(client, {
    inspectionId: inspection.template.id,
    name: inspection.template.name,
    request,
  });
  const dispatch = await arrangeBookingDispatch({
    orgUrl,
    tenantId,
    resourceId,
    startTime,
    durationMinutes,
    namePrefix,
    token: accessToken,
    auth,
    userAgent,
    request,
  });
  const serviceTask = await request(
    client,
    '/msdyn_workorderservicetasks?' +
      '$select=msdyn_workorderservicetaskid,msdyn_name,msdyn_inspectionenabled,' +
      '_msdyn_inspection_value,_msdyn_inspectiondefinitionid_value,' +
      '_msdyn_tasktype_value,_msdyn_workorder_value,msdyn_percentcomplete',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: {
        msdyn_name: `${namePrefix} - ${inspection.template.name}`,
        msdyn_inspectionenabled: true,
        'msdyn_workorder@odata.bind': `/msdyn_workorders(${dispatch.workOrder.id})`,
        'msdyn_tasktype@odata.bind': `/msdyn_servicetasktypes(${taskType.id})`,
        'msdyn_Inspection@odata.bind': `/msdyn_inspections(${inspection.template.id})`,
        'msdyn_inspectiondefinitionid@odata.bind':
          `/msdyn_inspectiondefinitions(${inspection.version.id})`,
      },
    },
  );
  const serviceTaskId = cleanGuid(serviceTask?.msdyn_workorderservicetaskid);
  if (!serviceTaskId) {
    await deleteArrangedBooking({
      orgUrl,
      tenantId,
      bookingId: dispatch.booking.id,
      token: accessToken,
      auth,
      userAgent,
      request,
    });
    throw new Error(`Inspection Service Task creation returned no identity: ${JSON.stringify(serviceTask)}`);
  }

  return {
    ok: true,
    inspection,
    taskType,
    booking: dispatch.booking,
    workOrder: dispatch.workOrder,
    serviceTask: {
      id: serviceTaskId,
      name: serviceTask.msdyn_name,
      inspectionEnabled: serviceTask.msdyn_inspectionenabled,
      inspectionId: cleanGuid(serviceTask._msdyn_inspection_value),
      inspectionVersionId: cleanGuid(serviceTask._msdyn_inspectiondefinitionid_value),
      taskTypeId: cleanGuid(serviceTask._msdyn_tasktype_value),
      workOrderId: cleanGuid(serviceTask._msdyn_workorder_value),
      percentComplete: serviceTask.msdyn_percentcomplete ?? null,
    },
  };
}

export async function deleteArrangedInspectionDispatch({
  orgUrl,
  tenantId,
  bookingId,
  serviceTaskId,
  token,
  auth,
  userAgent = 'FieldServiceMobile-PlaywrightTestkit-0.1 (M4-inspection-cleanup)',
  request = dataverseRequest,
} = {}) {
  if (!orgUrl) throw new Error('deleteArrangedInspectionDispatch requires orgUrl.');
  const accessToken = token || getDataverseAccessToken({ orgUrl, tenantId, auth });
  const client = { orgUrl, tenantId, auth, token: accessToken, userAgent };
  if (cleanGuid(serviceTaskId)) {
    await request(client, `/msdyn_workorderservicetasks(${cleanGuid(serviceTaskId)})`, {
      method: 'DELETE',
    });
  }
  if (cleanGuid(bookingId)) {
    await deleteArrangedBooking({
      orgUrl,
      tenantId,
      bookingId,
      token: accessToken,
      auth,
      userAgent,
      request,
    });
  }
  return {
    ok: true,
    bookingId: cleanGuid(bookingId) || null,
    serviceTaskId: cleanGuid(serviceTaskId) || null,
  };
}

async function ensureInspectionTaskType(client, { inspectionId, name, request }) {
  const taskTypeName = name || DEFAULT_INSPECTION_TEMPLATE_NAME;
  const escapedName = taskTypeName.replace(/'/g, "''");
  const rows = await request(
    client,
    '/msdyn_servicetasktypes?' +
      '$select=msdyn_servicetasktypeid,msdyn_name,msdyn_inspectionenabled,' +
      '_msdyn_inspection_value,statecode,statuscode&' +
      `$filter=msdyn_name eq '${escapedName}' and statecode eq 0&$top=1`,
  );
  let row = rows?.value?.[0] || null;
  let created = false;
  const current =
    row?.msdyn_inspectionenabled === true &&
    cleanGuid(row?._msdyn_inspection_value) === inspectionId;
  if (!row) {
    row = await request(
      client,
      '/msdyn_servicetasktypes?' +
        '$select=msdyn_servicetasktypeid,msdyn_name,msdyn_inspectionenabled,' +
        '_msdyn_inspection_value,statecode,statuscode',
      {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: {
          msdyn_name: taskTypeName,
          msdyn_inspectionenabled: true,
          'msdyn_Inspection@odata.bind': `/msdyn_inspections(${inspectionId})`,
        },
      },
    );
    created = true;
  } else if (!current) {
    await request(client, `/msdyn_servicetasktypes(${cleanGuid(row.msdyn_servicetasktypeid)})`, {
      method: 'PATCH',
      body: {
        msdyn_inspectionenabled: true,
        'msdyn_Inspection@odata.bind': `/msdyn_inspections(${inspectionId})`,
      },
    });
  }
  const id = cleanGuid(row?.msdyn_servicetasktypeid);
  if (!id) throw new Error(`Inspection Service Task Type returned no identity: ${JSON.stringify(row)}`);
  const verified = await request(
    client,
    `/msdyn_servicetasktypes(${id})?` +
      '$select=msdyn_servicetasktypeid,msdyn_name,msdyn_inspectionenabled,' +
      '_msdyn_inspection_value,statecode,statuscode',
  );
  if (
    verified?.msdyn_inspectionenabled !== true ||
    cleanGuid(verified?._msdyn_inspection_value) !== inspectionId
  ) {
    throw new Error(`Inspection Service Task Type ${id} did not verify after upsert.`);
  }
  return {
    id,
    name: verified.msdyn_name,
    inspectionEnabled: verified.msdyn_inspectionenabled,
    inspectionId: cleanGuid(verified._msdyn_inspection_value),
    created,
    updated: !created && !current,
  };
}

function cleanGuid(value) {
  const guid = String(value || '').replace(/[{}]/g, '').trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)
    ? guid
    : '';
}
