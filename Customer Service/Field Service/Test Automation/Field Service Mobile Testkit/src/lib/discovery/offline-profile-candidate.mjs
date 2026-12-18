import { randomUUID } from 'node:crypto';
import {
  dataverseRequest,
  deleteDataverseRecordWithRetry,
  getDataverseAccessToken,
} from './offline-profile.mjs';

const ITEM_SELECT = [
  'mobileofflineprofileitemid',
  'name',
  'selectedentitytypecode',
  'recorddistributioncriteria',
  'selectedcolumns',
  'profileitementityfilter',
  'viewquery',
  'relationshipdata',
  'getrelatedentityrecords',
  'syncintervalinminutes',
  'isvisibleingrid',
  'recordsownedbyme',
  'recordsownedbymybusinessunit',
  'recordsownedbymyteam',
  'canbefollowed',
  'ismanaged',
  '_profileitemrule_value',
].join(',');

const COMPARABLE_ITEM_FIELDS = [
  'name',
  'selectedentitytypecode',
  'recorddistributioncriteria',
  'selectedcolumns',
  'profileitementityfilter',
  'viewquery',
  'relationshipdata',
  'getrelatedentityrecords',
  'syncintervalinminutes',
  'isvisibleingrid',
  'recordsownedbyme',
  'recordsownedbymybusinessunit',
  'recordsownedbymyteam',
  'canbefollowed',
  '_profileitemrule_value',
];

function odataString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function normalizeGuid(value) {
  const guid = String(value ?? '').replace(/[{}]/g, '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)) {
    throw new Error(`Invalid GUID: ${value}`);
  }
  return guid;
}

export function addFetchRootAttribute(fetchXml, name, value) {
  const text = String(fetchXml ?? '');
  if (!text.trim()) {
    throw new Error('Candidate mutation requires configured FetchXML.');
  }
  const root = text.match(/<fetch\b[^>]*>/i)?.[0];
  if (!root) {
    throw new Error('Candidate mutation could not find the root <fetch> element.');
  }
  const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existing = root.match(new RegExp(`\\b${escapedName}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  if (existing) {
    if (existing[2].toLowerCase() === String(value).toLowerCase()) return text;
    throw new Error(`Candidate mutation found conflicting ${name}="${existing[2]}".`);
  }
  return text.replace(root, root.replace(/>$/, ` ${name}="${value}">`));
}

async function findProfileByName(opts, name, request) {
  const query = [
    '$select=mobileofflineprofileid,name,ismanaged,isvalidated,description',
    `$filter=name eq ${odataString(name)}`,
    '$top=2',
  ].join('&');
  const response = await request(opts, `/mobileofflineprofiles?${query}`);
  const rows = response.value ?? [];
  if (rows.length > 1) {
    throw new Error(`Multiple offline profiles matched "${name}".`);
  }
  return rows[0] ?? null;
}

async function listProfileIdentities(opts, request) {
  const response = await request(
    opts,
    '/mobileofflineprofiles?$select=mobileofflineprofileid,name&$top=5000',
  );
  return response.value ?? [];
}

async function readProfileById(opts, profileId, request) {
  const id = normalizeGuid(profileId);
  return request(
    opts,
    `/mobileofflineprofiles(${id})?$select=mobileofflineprofileid,name,ismanaged,isvalidated,description`,
  );
}

async function readProfileItems(opts, profileId, request) {
  const id = normalizeGuid(profileId);
  const query = [
    `$select=${ITEM_SELECT}`,
    `$filter=_regardingobjectid_value eq ${id}`,
    '$orderby=selectedentitytypecode asc',
    '$top=5000',
  ].join('&');
  const response = await request(opts, `/mobileofflineprofileitems?${query}`);
  return response.value ?? [];
}

async function waitForProfileItems(opts, profileId, maximumCount, request, {
  attempts,
  delayMs,
  minimumCount = 1,
  stablePolls,
  sleep,
}) {
  let items = [];
  let previousCount = -1;
  let stableCount = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    items = await readProfileItems(opts, profileId, request);
    if (items.length > maximumCount) {
      throw new Error(
        `Candidate clone contains ${items.length} items; source contains ${maximumCount}.`,
      );
    }
    stableCount = items.length === previousCount ? stableCount + 1 : 1;
    previousCount = items.length;
    if (items.length >= minimumCount && stableCount >= stablePolls) return items;
    if (attempt < attempts) await sleep(delayMs);
  }
  throw new Error(
    `Candidate clone did not stabilize after ${attempts} checks; last item count was ${items.length}.`,
  );
}

function itemKey(item) {
  return String(item.selectedentitytypecode ?? '').toLowerCase();
}

function comparableItem(item) {
  return Object.fromEntries(COMPARABLE_ITEM_FIELDS.map((field) => [field, item[field] ?? null]));
}

function createCandidateItemBody(source, profileId, mutation) {
  const body = {
    mobileofflineprofileitemid: randomUUID(),
    name: source.name,
    selectedentitytypecode: source.selectedentitytypecode,
    isvisibleingrid: source.isvisibleingrid,
    canbefollowed: source.canbefollowed,
    getrelatedentityrecords: source.getrelatedentityrecords,
    profileitementityfilter: mutation.apply(source.profileitementityfilter),
    recorddistributioncriteria: source.recorddistributioncriteria,
    recordsownedbyme: source.recordsownedbyme,
    recordsownedbymybusinessunit: source.recordsownedbymybusinessunit,
    recordsownedbymyteam: source.recordsownedbymyteam,
    relationshipdata: source.relationshipdata,
    selectedcolumns: source.selectedcolumns,
    syncintervalinminutes: source.syncintervalinminutes,
    viewquery: source.viewquery,
    'regardingobjectid@odata.bind': `/mobileofflineprofiles(${normalizeGuid(profileId)})`,
  };
  if (source._profileitemrule_value) {
    body['profileitemrule@odata.bind'] = `/savedqueries(${normalizeGuid(source._profileitemrule_value)})`;
  }
  return body;
}

function isPlatformGeneratedManagedItem(item) {
  return item.ismanaged === true
    && item.recorddistributioncriteria === 0
    && item.profileitementityfilter == null
    && item.viewquery == null;
}

export function verifyCandidateItems(sourceItems, candidateItems, mutation) {
  const candidateByEntity = new Map(candidateItems.map((item) => [itemKey(item), item]));
  const changed = [];
  const omittedManagedEntities = [];
  const platformNormalizations = [];

  for (const source of sourceItems) {
    const entity = itemKey(source);
    const candidate = candidateByEntity.get(entity);
    if (!candidate) {
      if (!isPlatformGeneratedManagedItem(source) || entity === mutation.entity) {
        throw new Error(`Candidate verification failed: missing profile item ${entity}.`);
      }
      omittedManagedEntities.push(entity);
      continue;
    }
    const expected = comparableItem(source);
    if (mutation.entity && entity === mutation.entity) {
      expected.profileitementityfilter = mutation.apply(source.profileitementityfilter);
    }
    const actual = comparableItem(candidate);
    for (const field of COMPARABLE_ITEM_FIELDS) {
      if (actual[field] === expected[field]) continue;
      const supportedCloneNormalization = (
        field === 'syncintervalinminutes'
        && expected[field] != null
        && actual[field] == null
      ) || (
        field === 'profileitementityfilter'
        && expected[field] === ''
        && actual[field] == null
      );
      if (supportedCloneNormalization) {
        platformNormalizations.push({ entity, field, source: expected[field], candidate: actual[field] });
        continue;
      }
      throw new Error(
        `Candidate verification failed: unexpected ${field} difference in profile item ${entity}.`,
      );
    }
    const sourceFilter = comparableItem(source).profileitementityfilter;
    if (
      actual.profileitementityfilter !== sourceFilter
      && !(sourceFilter === '' && actual.profileitementityfilter == null)
    ) {
      changed.push(entity);
    }
  }

  const expectedChanged = mutation.entity ? [mutation.entity] : [];
  if (JSON.stringify(changed) !== JSON.stringify(expectedChanged)) {
    throw new Error(
      `Candidate verification failed: expected ${expectedChanged.join(', ') || 'no configured filter'} to change; changed ${changed.join(', ') || 'none'}.`,
    );
  }
  const sourceEntities = new Set(sourceItems.map(itemKey));
  const unexpectedEntities = candidateItems.map(itemKey).filter((entity) => !sourceEntities.has(entity));
  if (unexpectedEntities.length > 0) {
    throw new Error(
      `Candidate verification failed: unexpected profile items ${unexpectedEntities.join(', ')}.`,
    );
  }
  return {
    sourceItemCount: sourceItems.length,
    itemCount: candidateItems.length,
    changedEntities: changed,
    platformOmittedManagedEntities: omittedManagedEntities,
    platformNormalizations,
  };
}

export function cloneOnlyMutation() {
  return {
    id: 'clone-only',
    entity: null,
    description: 'Create and verify a platform-normalized duplicate without changing configured filters.',
    apply: (fetchXml) => fetchXml,
  };
}

export function inspectionLateMaterializeMutation() {
  return {
    id: 'inspection-latematerialize',
    entity: 'msdyn_inspection',
    description: 'Add latematerialize="true" to the root msdyn_inspection FetchXML element.',
    apply: (fetchXml) => addFetchRootAttribute(fetchXml, 'latematerialize', 'true'),
  };
}

/**
 * Applies a one-item mutation to an existing testkit working copy in place
 * (so one copy serves both the control and the candidate phase) and verifies
 * the result against the source profile.
 */
export async function applyOfflineProfileMutation(opts, {
  sourceProfileName,
  profileId,
  mutation,
  request = dataverseRequest,
} = {}) {
  if (!mutation?.entity) throw new Error('applyOfflineProfileMutation: a mutation with a target entity is required.');
  const requestOpts = request === dataverseRequest && !opts.token
    ? { ...opts, token: getDataverseAccessToken(opts) }
    : opts;
  const id = normalizeGuid(profileId);
  const source = await findProfileByName(requestOpts, sourceProfileName, request);
  if (!source) throw new Error(`Source offline profile not found: ${sourceProfileName}`);
  if (normalizeGuid(source.mobileofflineprofileid) === id) {
    throw new Error('applyOfflineProfileMutation: refusing to modify the source profile.');
  }
  const sourceItems = await readProfileItems(requestOpts, source.mobileofflineprofileid, request);
  const items = await readProfileItems(requestOpts, id, request);
  const target = items.find((item) => itemKey(item) === mutation.entity);
  if (!target) throw new Error(`Candidate mutation target was not cloned: ${mutation.entity}.`);
  await request(requestOpts, `/mobileofflineprofileitems(${normalizeGuid(target.mobileofflineprofileitemid)})`, {
    method: 'DELETE',
  });
  await request(requestOpts, '/mobileofflineprofileitems', {
    method: 'POST',
    body: createCandidateItemBody(target, id, mutation),
  });
  const verification = verifyCandidateItems(sourceItems, await readProfileItems(requestOpts, id, request), mutation);
  return {
    mutation: { id: mutation.id, entity: mutation.entity, description: mutation.description },
    verification,
  };
}

/** Deletes a testkit-created working copy. Never throws; reports the outcome. */
export async function deleteOfflineProfileCopy(opts, profileId, {
  request = dataverseRequest,
  deleteRecord = deleteDataverseRecordWithRetry,
} = {}) {
  const requestOpts = request === dataverseRequest && !opts.token
    ? { ...opts, token: getDataverseAccessToken(opts) }
    : opts;
  try {
    const result = await deleteRecord(requestOpts, `/mobileofflineprofiles(${normalizeGuid(profileId)})`, { request });
    return { deleted: Boolean(result.ok), profileId, ...(result.ok ? {} : { error: result.error }) };
  } catch (error) {
    return { deleted: false, profileId, error: String(error?.message ?? error) };
  }
}

/** Deletes leftover working copies from interrupted runs (name prefix only). */
export async function deleteStaleOfflineProfileCopies(opts, namePrefix, {
  keepIds = [],
  request = dataverseRequest,
  deleteRecord = deleteDataverseRecordWithRetry,
} = {}) {
  const requestOpts = request === dataverseRequest && !opts.token
    ? { ...opts, token: getDataverseAccessToken(opts) }
    : opts;
  const keep = new Set(keepIds.map(normalizeGuid));
  const stale = (await listProfileIdentities(requestOpts, request)).filter((profile) =>
    String(profile.name ?? '').startsWith(namePrefix) && !keep.has(normalizeGuid(profile.mobileofflineprofileid)));
  const results = [];
  for (const profile of stale) {
    results.push(await deleteOfflineProfileCopy(requestOpts, profile.mobileofflineprofileid, { request, deleteRecord }));
  }
  return results;
}

export async function prepareOfflineProfileCandidate(opts, {
  sourceProfileName,
  candidateProfileName,
  candidateProfileId,
  approvalEvidence,
  mutation = inspectionLateMaterializeMutation(),
  request = dataverseRequest,
  deleteRecord = deleteDataverseRecordWithRetry,
  cloneWaitAttempts = 60,
  cloneWaitMs = 2_000,
  cloneWaitStablePolls = 3,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (!opts?.orgUrl) throw new Error('prepareOfflineProfileCandidate: orgUrl is required.');
  if (!sourceProfileName) throw new Error('prepareOfflineProfileCandidate: sourceProfileName is required.');
  if (!candidateProfileName) throw new Error('prepareOfflineProfileCandidate: candidateProfileName is required.');
  if (!String(approvalEvidence ?? '').trim()) {
    throw new Error('prepareOfflineProfileCandidate: explicit approval evidence is required.');
  }
  if (sourceProfileName === candidateProfileName) {
    throw new Error('prepareOfflineProfileCandidate: candidate name must differ from the source profile.');
  }
  const requestOpts = request === dataverseRequest && !opts.token
    ? { ...opts, token: getDataverseAccessToken(opts) }
    : opts;

  const source = await findProfileByName(requestOpts, sourceProfileName, request);
  if (!source) throw new Error(`Source offline profile not found: ${sourceProfileName}`);
  const sourceId = normalizeGuid(source.mobileofflineprofileid);
  const sourceItems = await readProfileItems(requestOpts, sourceId, request);

  if (candidateProfileId) {
    const existingId = normalizeGuid(candidateProfileId);
    if (existingId === sourceId) {
      throw new Error('prepareOfflineProfileCandidate: candidate ID cannot be the source profile ID.');
    }
    const existing = await readProfileById(requestOpts, existingId, request);
    const candidateItems = await waitForProfileItems(
      requestOpts,
      existingId,
      sourceItems.length,
      request,
      {
        attempts: cloneWaitAttempts,
        delayMs: cloneWaitMs,
        minimumCount: 1,
        stablePolls: cloneWaitStablePolls,
        sleep,
      },
    );
    const verification = verifyCandidateItems(sourceItems, candidateItems, mutation);
    return {
      schemaVersion: 1,
      status: 'reused-verified',
      sourceProfile: { id: sourceId, name: source.name, isManaged: source.ismanaged ?? null },
      candidateProfile: {
        id: existingId,
        name: existing.name,
        label: candidateProfileName,
        isManaged: existing.ismanaged ?? null,
      },
      mutation: { id: mutation.id, entity: mutation.entity, description: mutation.description },
      verification,
    };
  }

  let candidateId = null;
  try {
    const profilesBefore = await listProfileIdentities(requestOpts, request);
    const profileIdsBefore = new Set(
      profilesBefore.map((profile) => normalizeGuid(profile.mobileofflineprofileid)),
    );
    const cloned = await request(
      requestOpts,
      `/mobileofflineprofiles(${sourceId})/Microsoft.Dynamics.CRM.CloneMobileOfflineProfile`,
      { method: 'POST', body: {} },
    );
    const returnedId = cloned?.mobileofflineprofileid
      ?? cloned?.value?.mobileofflineprofileid
      ?? cloned?.MobileOfflineProfile?.mobileofflineprofileid;
    if (returnedId) {
      candidateId = normalizeGuid(returnedId);
    } else {
      const profilesAfter = await listProfileIdentities(requestOpts, request);
      const created = profilesAfter.filter(
        (profile) => !profileIdsBefore.has(normalizeGuid(profile.mobileofflineprofileid)),
      );
      if (created.length !== 1) {
        throw new Error(
          `CloneMobileOfflineProfile did not return an ID and created ${created.length} detectable profiles.`,
        );
      }
      candidateId = normalizeGuid(created[0].mobileofflineprofileid);
    }
    const clonedItems = await waitForProfileItems(
      requestOpts,
      candidateId,
      sourceItems.length,
      request,
      {
        attempts: cloneWaitAttempts,
        delayMs: cloneWaitMs,
        minimumCount: 1,
        stablePolls: cloneWaitStablePolls,
        sleep,
      },
    );
    if (mutation.entity) {
      const target = clonedItems.find((item) => itemKey(item) === mutation.entity);
      if (!target) {
        throw new Error(`Candidate mutation target was not cloned: ${mutation.entity}.`);
      }
      await request(requestOpts, `/mobileofflineprofileitems(${normalizeGuid(target.mobileofflineprofileitemid)})`, {
        method: 'DELETE',
      });
      await request(requestOpts, '/mobileofflineprofileitems', {
        method: 'POST',
        body: createCandidateItemBody(target, candidateId, mutation),
      });
    }

    const candidate = await readProfileById(requestOpts, candidateId, request);
    const candidateItems = await readProfileItems(requestOpts, candidateId, request);
    const verification = verifyCandidateItems(sourceItems, candidateItems, mutation);
    return {
      schemaVersion: 1,
      status: 'created-verified',
      sourceProfile: { id: sourceId, name: source.name, isManaged: source.ismanaged ?? null },
      candidateProfile: {
        id: candidateId,
        name: candidate.name,
        label: candidateProfileName,
        isManaged: candidate.ismanaged ?? null,
      },
      mutation: { id: mutation.id, entity: mutation.entity, description: mutation.description },
      verification,
    };
  } catch (error) {
    if (candidateId) {
      const cleanup = await deleteRecord(
        requestOpts,
        `/mobileofflineprofiles(${candidateId})`,
        { request },
      );
      throw new Error(
        `${error.message} Candidate cleanup ${cleanup.ok ? 'succeeded' : `failed: ${cleanup.error}`}.`,
      );
    }
    throw error;
  }
}
