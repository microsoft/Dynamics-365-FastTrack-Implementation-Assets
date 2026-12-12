import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { dataverseRequest, deleteDataverseRecordWithRetry, findOfflineProfileByName } from './offline-profile.mjs';
import { deleteOfflineProfileCopy } from './offline-profile-candidate.mjs';

const PROFILE_COMPONENT_TYPE = 161;
const PUBLISHER_UNIQUE_NAME = 'fsmtestkit';
const PUBLISHER_PREFIX = 'fsmtk';
const ID_ATTRIBUTES = ['MobileOfflineProfileId', 'MobileOfflineProfileItemId', 'MobileOfflineProfileItemAssociationId'];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeXml(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function encodeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cleanGuid(value) {
  return String(value).replace(/[{}]/g, '').toLowerCase();
}

/** Collect profile, item and association ids (only these are safe to remap). */
export function collectProfileIds(customizationsXml) {
  const ids = new Set();
  for (const attr of ID_ATTRIBUTES) {
    for (const match of customizationsXml.matchAll(new RegExp(`${attr}="\\{?([0-9a-fA-F-]{36})\\}?"`, 'g'))) {
      ids.add(match[1].toLowerCase());
    }
    for (const match of customizationsXml.matchAll(new RegExp(`<${attr}>\\{?([0-9a-fA-F-]{36})\\}?</${attr}>`, 'g'))) {
      ids.add(match[1].toLowerCase());
    }
  }
  return [...ids];
}

function remapIds(xml, idMap) {
  let result = xml;
  for (const [from, to] of idMap) {
    result = result.replace(new RegExp(escapeRegExp(from), 'gi'), (match) => (
      /[A-F]/.test(match) && match === match.toUpperCase() ? to.toUpperCase() : to
    ));
  }
  return result;
}

function profileIdFromXml(customizationsXml) {
  const match = customizationsXml.match(/<MobileOfflineProfile\s[^>]*MobileOfflineProfileId="\{?([0-9a-fA-F-]{36})\}?"/)
    ?? customizationsXml.match(/<\/MobileOfflineProfileItems>\s*<MobileOfflineProfileId>\{?([0-9a-fA-F-]{36})\}?</);
  if (!match) throw new Error('Solution package does not contain a mobile offline profile.');
  return match[1].toLowerCase();
}

async function readPackage(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  return {
    zip,
    customizations: await zip.file('customizations.xml').async('string'),
    solution: await zip.file('solution.xml').async('string'),
  };
}

async function writePackage({ zip, customizations, solution }) {
  zip.file('customizations.xml', customizations);
  zip.file('solution.xml', solution);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function setSolutionManifest(solution, { uniqueName, displayName, profileId }) {
  return solution
    .replace(/<UniqueName>[^<]*<\/UniqueName>/, `<UniqueName>${uniqueName}</UniqueName>`)
    .replace(/(<SolutionManifest>\s*<UniqueName>[^<]*<\/UniqueName>\s*<LocalizedNames>\s*<LocalizedName description=")[^"]*(")/, `$1${displayName}$2`)
    .replace(/<RootComponents>[\s\S]*?<\/RootComponents>/, `<RootComponents><RootComponent type="${PROFILE_COMPONENT_TYPE}" id="{${profileId}}" behavior="0" /></RootComponents>`)
    .replace(/<MissingDependencies>[\s\S]*?<\/MissingDependencies>/, '<MissingDependencies />');
}

/**
 * Rebuild an exported profile solution as an independent copy: new solution
 * name, new profile/item/association GUIDs, new profile name, no entity
 * components or dependencies.
 *
 * @returns {Promise<{ buffer: Buffer, profileId: string, solutionName: string, itemIdMap: Map<string, string> }>}
 */
export async function buildProfileCopyPackage(buffer, { copyName, solutionName = `FsmTestkitCopy${Date.now()}` }) {
  const pkg = await readPackage(buffer);
  const idMap = new Map(collectProfileIds(pkg.customizations).map((id) => [id, randomUUID()]));
  const sourceProfileId = profileIdFromXml(pkg.customizations);
  const profileId = idMap.get(sourceProfileId);

  let customizations = remapIds(pkg.customizations, idMap)
    .replace(/<Entities>[\s\S]*?<\/Entities>/, '<Entities />');
  customizations = customizations.replace(
    /(<\/MobileOfflineProfileItems>\s*<MobileOfflineProfileId>[^<]*<\/MobileOfflineProfileId>\s*<Name>)[^<]*(<\/Name>)/,
    `$1${encodeXml(copyName)}$2`,
  );
  if (!customizations.includes(encodeXml(copyName))) {
    throw new Error('Could not set the copied profile name in customizations.xml.');
  }
  customizations = customizations.replace(
    /(<MobileOfflineProfile\s[^>]*?\bName=")[^"]*(")/,
    `$1${encodeXml(copyName).replace(/"/g, '&quot;')}$2`,
  );

  const solution = setSolutionManifest(pkg.solution, { uniqueName: solutionName, displayName: solutionName, profileId });
  const itemIdMap = new Map([...idMap].filter(([from]) => from !== sourceProfileId));
  return {
    buffer: await writePackage({ zip: pkg.zip, customizations, solution }),
    profileId,
    solutionName,
    itemIdMap,
  };
}

/**
 * Apply a FetchXML mutation ({ entity, apply }) to matching items inside the package.
 *
 * @returns {Promise<{ buffer: Buffer, changedItems: number }>}
 */
export async function applyFilterMutationToPackage(buffer, mutation) {
  const pkg = await readPackage(buffer);
  let changedItems = 0;
  const customizations = pkg.customizations.replace(
    /<MobileOfflineProfileItem\s[\s\S]*?<\/MobileOfflineProfileItem>/g,
    (item) => {
      const entity = item.match(/<EntitySchemaName>([^<]*)<\/EntitySchemaName>/)?.[1];
      if (entity?.toLowerCase() !== mutation.entity.toLowerCase()) return item;
      return item.replace(
        /(<ProfileItemEntityFilter>)([\s\S]*?)(<\/ProfileItemEntityFilter>)/,
        (whole, open, filter, close) => {
          const original = decodeXml(filter);
          const mutated = mutation.apply(original);
          if (mutated === original) return whole;
          changedItems += 1;
          return `${open}${encodeXml(mutated)}${close}`;
        },
      );
    },
  );
  if (changedItems === 0) {
    throw new Error(`Mutation "${mutation.id ?? mutation.description}" changed no items for ${mutation.entity}.`);
  }
  return { buffer: await writePackage({ ...pkg, customizations }), changedItems };
}

async function ensurePublisher(opts) {
  const found = await dataverseRequest(opts, `/publishers?$select=publisherid&$filter=uniquename eq '${PUBLISHER_UNIQUE_NAME}'`);
  if (found.value?.[0]) return found.value[0].publisherid;
  const created = await dataverseRequest(opts, '/publishers', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: {
      uniquename: PUBLISHER_UNIQUE_NAME,
      friendlyname: 'FSM Testkit',
      customizationprefix: PUBLISHER_PREFIX,
      customizationoptionvalueprefix: 61337,
    },
  });
  return created.publisherid;
}

/** Export a profile through a temporary solution (the temp solution is always removed). */
export async function exportProfilePackage(opts, profileId) {
  const publisherId = await ensurePublisher(opts);
  const uniqueName = `FsmTestkitExport${Date.now()}`;
  const solution = await dataverseRequest(opts, '/solutions', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: {
      uniquename: uniqueName,
      friendlyname: uniqueName,
      version: '1.0.0.0',
      'publisherid@odata.bind': `/publishers(${publisherId})`,
    },
  });
  try {
    await dataverseRequest(opts, '/AddSolutionComponent', {
      method: 'POST',
      body: {
        ComponentId: cleanGuid(profileId),
        ComponentType: PROFILE_COMPONENT_TYPE,
        SolutionUniqueName: uniqueName,
        AddRequiredComponents: false,
      },
    });
    const exported = await dataverseRequest(opts, '/ExportSolution', {
      method: 'POST',
      body: { SolutionName: uniqueName, Managed: false },
    });
    return Buffer.from(exported.ExportSolutionFile, 'base64');
  } finally {
    await deleteDataverseRecordWithRetry(opts, `/solutions(${solution.solutionid})`);
  }
}

/** Import a package; the import publishes, so no PublishXml call is needed. */
export async function importProfilePackage(opts, buffer) {
  await dataverseRequest(opts, '/ImportSolution', {
    method: 'POST',
    body: {
      CustomizationFile: buffer.toString('base64'),
      OverwriteUnmanagedCustomizations: true,
      PublishWorkflows: true,
      ImportJobId: randomUUID(),
    },
  });
}

async function deleteSolutionByName(opts, uniqueName) {
  const found = await dataverseRequest(opts, `/solutions?$select=solutionid&$filter=uniquename eq '${uniqueName}'`);
  for (const row of found.value ?? []) {
    await deleteDataverseRecordWithRetry(opts, `/solutions(${row.solutionid})`);
  }
}

/**
 * Create a validated working copy of a profile via solution import.
 * Returns a handle used to apply mutations by re-importing the same GUIDs.
 */
export async function createImportedProfileCopy(opts, { sourceProfileId, copyName }) {
  const exported = await exportProfilePackage(opts, sourceProfileId);
  const copy = await buildProfileCopyPackage(exported, { copyName });
  await importProfilePackage(opts, copy.buffer);
  await deleteSolutionByName(opts, copy.solutionName);
  return { profileId: copy.profileId, solutionName: copy.solutionName, buffer: copy.buffer };
}

/** Re-import the copy with a mutated filter; the profile keeps its GUIDs and stays validated. */
export async function applyImportedProfileMutation(opts, handle, mutation) {
  const mutated = await applyFilterMutationToPackage(handle.buffer, mutation);
  await importProfilePackage(opts, mutated.buffer);
  await deleteSolutionByName(opts, handle.solutionName);
  handle.buffer = mutated.buffer;
  return { changedItems: mutated.changedItems };
}

async function readItemFilter(opts, profileId, entity) {
  const rows = await dataverseRequest(
    opts,
    `/mobileofflineprofileitems?$select=profileitementityfilter&$filter=_regardingobjectid_value eq ${cleanGuid(profileId)} and selectedentitytypecode eq '${entity.toLowerCase()}'`,
  );
  return rows.value?.[0]?.profileitementityfilter ?? null;
}

/**
 * FSM only syncs when the user's profile is also a component of the app module
 * (profile = component type 161). The app change must be published.
 */
export async function setProfileAppLink(opts, { appId, profileId, linked }) {
  const action = linked ? 'AddAppComponents' : 'RemoveAppComponents';
  await dataverseRequest(opts, `/${action}`, {
    method: 'POST',
    body: {
      AppId: appId,
      Components: [{ '@odata.type': 'Microsoft.Dynamics.CRM.mobileofflineprofile', mobileofflineprofileid: cleanGuid(profileId) }],
    },
  });
  await dataverseRequest(opts, '/PublishXml', {
    method: 'POST',
    body: { ParameterXml: `<importexportxml><appmodules><appmodule>${appId}</appmodule></appmodules></importexportxml>` },
  });
  const { descriptor } = await dataverseRequest(opts, `/appmodules(${appId})?$select=descriptor`);
  const present = String(descriptor ?? '').toLowerCase().includes(cleanGuid(profileId));
  if (present !== linked) throw new Error(`App link for profile ${profileId} did not ${linked ? 'apply' : 'clear'}.`);
}

async function isProfileLinked(opts, appId, profileId) {
  const { descriptor } = await dataverseRequest(opts, `/appmodules(${appId})?$select=descriptor`);
  return String(descriptor ?? '').toLowerCase().includes(cleanGuid(profileId));
}

/**
 * `prepare` / `applyMutation` / `restoreApp` / `deleteCopy` / `deleteStale` for
 * runFetchXmlBenchmarkWorkflow. An app can have exactly ONE linked offline profile
 * ("more than one mobile offline profile assigned" blocks sync otherwise), so
 * `prepare` swaps the source profile's app link for the working copy's and
 * `restoreApp` swaps it back. Callers must keep FSM closed around every call.
 */
export function createImportedCopyStrategy({ appId } = {}) {
  if (!appId) throw new Error('createImportedCopyStrategy: appId is required.');
  let handle = null;
  let linkState = null;
  const removeProfile = async (opts, profileId) => {
    let unlinkError = null;
    let wasLinked = false;
    try {
      wasLinked = await isProfileLinked(opts, appId, profileId);
      if (wasLinked) await setProfileAppLink(opts, { appId, profileId, linked: false });
    } catch (error) {
      unlinkError = String(error?.message ?? error);
    }
    const result = await deleteOfflineProfileCopy(opts, profileId);
    return { ...result, wasLinked, ...(unlinkError ? { unlinkError } : {}) };
  };
  return {
    async restoreApp(opts) {
      if (!linkState?.sourceWasLinked) return { restored: false };
      if (!(await isProfileLinked(opts, appId, linkState.sourceId))) {
        await setProfileAppLink(opts, { appId, profileId: linkState.sourceId, linked: true });
      }
      if (linkState.copyId && (await isProfileLinked(opts, appId, linkState.copyId))) {
        await setProfileAppLink(opts, { appId, profileId: linkState.copyId, linked: false });
      }
      return { restored: true, sourceProfileId: linkState.sourceId };
    },
    async deleteCopy(opts, profileId) {
      return removeProfile(opts, profileId);
    },
    async deleteStale(opts, namePrefix) {
      if (!/testkit/i.test(String(namePrefix ?? ''))) {
        throw new Error(`Refusing to delete stale profiles with prefix "${namePrefix}": it must contain "testkit".`);
      }
      const rows = await dataverseRequest(opts, '/mobileofflineprofiles?$select=mobileofflineprofileid,name');
      const stale = rows.value.filter((row) => String(row.name ?? '').startsWith(namePrefix));
      const results = [];
      for (const row of stale) results.push(await removeProfile(opts, row.mobileofflineprofileid));
      if (results.some((r) => r.wasLinked)) {
        // A crashed run left a stale copy linked in place of the source profile; put the source back.
        const sourceName = String(namePrefix).replace(/ - testkit working copy.*$/i, '');
        const source = await findOfflineProfileByName({ ...opts, name: sourceName });
        if (!(await isProfileLinked(opts, appId, source.id))) {
          await setProfileAppLink(opts, { appId, profileId: source.id, linked: true });
        }
      }
      return results;
    },
    async prepare(opts, { sourceProfileName, candidateProfileName }) {
      const source = await findOfflineProfileByName({ ...opts, name: sourceProfileName });
      handle = await createImportedProfileCopy(opts, { sourceProfileId: source.id, copyName: candidateProfileName });
      linkState = { sourceId: source.id, copyId: handle.profileId, sourceWasLinked: await isProfileLinked(opts, appId, source.id) };
      if (linkState.sourceWasLinked) await setProfileAppLink(opts, { appId, profileId: source.id, linked: false });
      await setProfileAppLink(opts, { appId, profileId: handle.profileId, linked: true });
      const profile = await dataverseRequest(opts, `/mobileofflineprofiles(${handle.profileId})?$select=name,isvalidated,ismanaged`);
      const count = async (id) => (await dataverseRequest(opts, `/mobileofflineprofileitems?$select=mobileofflineprofileitemid&$filter=_regardingobjectid_value eq ${id}`)).value.length;
      const [sourceItems, copyItems] = await Promise.all([count(source.id), count(handle.profileId)]);
      if (!profile.isvalidated) throw new Error('Imported working copy is not validated.');
      if (sourceItems !== copyItems) throw new Error(`Working copy has ${copyItems} items; source has ${sourceItems}.`);
      return {
        status: 'imported-validated',
        candidateProfile: { id: handle.profileId, name: profile.name, isManaged: profile.ismanaged ?? null },
        verification: { itemCount: copyItems, validated: true },
      };
    },
    async applyMutation(opts, { profileId, mutation }) {
      if (!handle || handle.profileId !== cleanGuid(profileId)) throw new Error('No imported working copy to mutate.');
      const before = await readItemFilter(opts, profileId, mutation.entity);
      const { changedItems } = await applyImportedProfileMutation(opts, handle, mutation);
      const after = await readItemFilter(opts, profileId, mutation.entity);
      const profile = await dataverseRequest(opts, `/mobileofflineprofiles(${handle.profileId})?$select=isvalidated`);
      if (!profile.isvalidated) throw new Error('Working copy lost validation after mutation.');
      if (after === before) throw new Error(`Mutation ${mutation.id} did not change the ${mutation.entity} filter.`);
      return {
        mutation: { id: mutation.id, entity: mutation.entity, description: mutation.description },
        verification: { changedItems, validated: true, filterChanged: true },
      };
    },
  };
}
