import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { trimTrailingSlashes } from '../core/text.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOKEN_SCRIPT = join(HERE, 'print-token.py');
const API_VERSION = 'v9.2';
const REQUEST_TIMEOUT_MS = 15_000;

export function normalizeOrgUrl(value) {
  const url = trimTrailingSlashes(String(value || '').trim());
  if (!url) throw new Error('Dataverse oracle requires orgUrl.');
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

export function normalizeRecordId(value) {
  return String(value || '').trim().replace(/[{}]/g, '').toLowerCase();
}

export function escapeOData(value) {
  return String(value || '').replace(/'/g, "''");
}

export function parseTokenOutput(stdout) {
  const token = String(stdout || '').trim().split(/\r?\n/).pop();
  if (!token || token.length < 100) throw new Error('print-token.py produced no token');
  return token;
}

export function buildDataverseEntityPath(entitySet, id) {
  return `${entitySet}(${normalizeRecordId(id)})`;
}

export function buildBookingByNamePrefixQuery(prefix) {
  const escaped = String(prefix).replace(/'/g, "''");
  return `bookableresourcebookings?$select=bookableresourcebookingid,name&$filter=startswith(name,'${encodeURIComponent(escaped)}')&$orderby=name asc&$top=1`;
}

export function buildBookingNotesQuery({
  bookingId,
  text = null,
  filename = null,
} = {}) {
  const filters = [`_objectid_value eq ${normalizeRecordId(bookingId)}`];
  if (text) filters.push(`contains(notetext,'${escapeOData(text)}')`);
  if (filename) filters.push(`filename eq '${escapeOData(filename)}'`);
  return 'annotations?' +
    '$select=annotationid,subject,notetext,filename,filesize,createdon,_objectid_value&' +
    `$filter=${encodeURIComponent(filters.join(' and '))}&` +
    '$orderby=createdon desc&$top=10';
}

export function getToken(prefer = 'msal') {
  const r = spawnSync('python', [TOKEN_SCRIPT, prefer], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`print-token.py failed (${r.status}): ${(r.stderr || '').slice(-300)}`);
  }
  return parseTokenOutput(r.stdout);
}

function requestDataverse(orgUrl, token, path, method = 'GET') {
  const url = new URL(`${normalizeOrgUrl(orgUrl)}/api/data/${API_VERSION}/${path}`);
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'OData-Version': '4.0',
        'OData-MaxVersion': '4.0',
      },
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode >= 400) {
          return reject(new Error(`HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
        }
        if (method === 'DELETE') {
          resolve({ ok: true, statusCode: res.statusCode });
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('dataverse timeout')));
    req.end();
  });
}

/** Read a booking's modifiedon + the benign field. Returns { modifiedOn, miles }. */
export async function readBooking(orgUrl, token, id) {
  const data = await requestDataverse(
    orgUrl,
    token,
    `${buildDataverseEntityPath('bookableresourcebookings', id)}?$select=modifiedon,msdyn_milestraveled`,
  );
  return { modifiedOn: data.modifiedon, miles: data.msdyn_milestraveled };
}

/** Read the server-side Booking Status lookup for reconnect diagnostics. */
export async function readBookingStatus(orgUrl, token, id) {
  const data = await requestDataverse(
    orgUrl,
    token,
    `${buildDataverseEntityPath('bookableresourcebookings', id)}?` +
      '$select=modifiedon,_bookingstatus_value,starttime,endtime,' +
      'msdyn_actualarrivaltime,msdyn_actualtravelduration',
  );
  return {
    modifiedOn: data.modifiedon,
    statusId: normalizeRecordId(data._bookingstatus_value) || null,
    statusLabel: data['_bookingstatus_value@OData.Community.Display.V1.FormattedValue'] || null,
    timing: {
      starttime: data.starttime ?? null,
      actualArrivalTime: data.msdyn_actualarrivaltime ?? null,
      endtime: data.endtime ?? null,
      actualTravelDuration: data.msdyn_actualtravelduration ?? null,
      modifiedon: data.modifiedon ?? null,
    },
  };
}

export async function waitForBookingStatus(orgUrl, token, id, expectedStatusId, {
  timeoutMs = 5 * 60_000,
  intervalMs = 2_000,
} = {}) {
  const expected = normalizeRecordId(expectedStatusId);
  const started = Date.now();
  let state = null;
  let error = null;
  let attempts = 0;
  while (Date.now() - started < timeoutMs) {
    attempts += 1;
    try {
      state = await readBookingStatus(orgUrl, token, id);
      error = null;
      if (state.statusId === expected) {
        return {
          ok: true,
          expectedStatusId: expected,
          state,
          attempts,
          elapsedMs: Date.now() - started,
        };
      }
    } catch (caught) {
      error = String(caught?.message || caught);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return {
    ok: false,
    reason: 'booking-server-status-timeout',
    expectedStatusId: expected,
    state,
    error,
    attempts,
    elapsedMs: Date.now() - started,
  };
}

export async function readWorkOrderProduct(orgUrl, token, id) {
  const data = await requestDataverse(
    orgUrl,
    token,
    `${buildDataverseEntityPath('msdyn_workorderproducts', id)}?` +
      '$select=msdyn_workorderproductid,msdyn_name,_msdyn_workorder_value,_msdyn_product_value,msdyn_quantity,statecode',
  );
  return {
    id: data.msdyn_workorderproductid,
    name: data.msdyn_name || null,
    workOrderId: data._msdyn_workorder_value || null,
    productId: data._msdyn_product_value || null,
    productName: data['_msdyn_product_value@OData.Community.Display.V1.FormattedValue'] || null,
    quantity: data.msdyn_quantity ?? null,
    stateCode: data.statecode ?? null,
  };
}

export async function findBookingNotes(orgUrl, token, bookingId, {
  text = null,
  filename = null,
} = {}) {
  const data = await requestDataverse(orgUrl, token, buildBookingNotesQuery({ bookingId, text, filename }));
  return (data.value || []).map((row) => ({
    id: row.annotationid,
    subject: row.subject || null,
    text: row.notetext || null,
    filename: row.filename || null,
    fileSize: row.filesize ?? null,
    createdOn: row.createdon || null,
    regardingId: row._objectid_value || null,
  }));
}

export async function waitForRelatedRecords(orgUrl, token, {
  bookingId,
  productId,
  noteText,
  filename,
  timeoutMs = 180_000,
  intervalMs = 2_000,
} = {}) {
  const started = Date.now();
  let attempts = 0;
  let state = null;
  while (Date.now() - started < timeoutMs) {
    attempts += 1;
    const [product, textNotes, fileNotes] = await Promise.all([
      productId
        ? readWorkOrderProduct(orgUrl, token, productId).catch((error) => ({
            error: String(error?.message || error),
          }))
        : Promise.resolve(null),
      noteText
        ? findBookingNotes(orgUrl, token, bookingId, { text: noteText }).catch((error) => [{
            error: String(error?.message || error),
          }])
        : Promise.resolve([]),
      filename
        ? findBookingNotes(orgUrl, token, bookingId, { filename }).catch((error) => [{
            error: String(error?.message || error),
          }])
        : Promise.resolve([]),
    ]);
    state = { product, textNotes, fileNotes };
    if ((!productId || (product && !product.error)) &&
        (!noteText || (textNotes.length > 0 && !textNotes[0]?.error)) &&
        (!filename || (fileNotes.length > 0 && !fileNotes[0]?.error))) {
      return {
        ok: true,
        elapsedMs: Date.now() - started,
        attempts,
        ...state,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return {
    ok: false,
    reason: 'related-records-timeout',
    elapsedMs: Date.now() - started,
    attempts,
    ...state,
  };
}

export async function deleteDataverseRecord(orgUrl, token, entitySet, id) {
  return requestDataverse(orgUrl, token, buildDataverseEntityPath(entitySet, id), 'DELETE');
}

/** Find the first booking whose name starts with the supplied prefix. */
export async function findBookingByNamePrefix(orgUrl, token, prefix) {
  const data = await requestDataverse(orgUrl, token, buildBookingByNamePrefixQuery(prefix));
  const row = data.value?.[0];
  if (!row) return null;
  return {
    id: row.bookableresourcebookingid,
    name: row.name,
  };
}

/**
 * Poll until the booking's server-side msdyn_milestraveled equals
 * `expectedMiles` — an unambiguous per-rep upsync confirmation (each rep writes
 * a unique value). Returns { ok, elapsedMs, attempts }.
 * `t0` is the wall-clock ms the save was initiated, for elapsed accounting.
 */
export async function waitForMiles(orgUrl, token, id, expectedMiles, t0, { timeoutMs = 180000, intervalMs = 2000 } = {}) {
  let attempts = 0;
  while (Date.now() - t0 < timeoutMs) {
    attempts++;
    try {
      const { miles } = await readBooking(orgUrl, token, id);
      if (miles != null && Number(miles) === Number(expectedMiles)) {
        return { ok: true, elapsedMs: Date.now() - t0, attempts };
      }
    } catch { /* transient; keep polling */ }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return { ok: false, elapsedMs: Date.now() - t0, attempts };
}
