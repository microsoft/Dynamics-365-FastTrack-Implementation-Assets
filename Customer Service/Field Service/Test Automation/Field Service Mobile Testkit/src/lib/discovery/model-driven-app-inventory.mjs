import { dataverseRequest } from './offline-profile.mjs';
import { inflateRawSync } from 'node:zlib';

const COMPONENT_TYPES = new Map([
  [1, 'entities'],
  [26, 'views'],
  [29, 'workflows'],
  [59, 'charts'],
  [60, 'forms'],
  [61, 'webResources'],
  [62, 'sitemaps'],
]);

function normalizeGuid(value) {
  const guid = String(value ?? '').replace(/[{}]/g, '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)) {
    throw new Error(`Invalid GUID: ${value}`);
  }
  return guid;
}

function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase();
}

function odataString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function extractZipXml(base64) {
  const archive = Buffer.from(String(base64 ?? ''), 'base64');
  let endOffset = -1;
  for (let offset = archive.length - 22; offset >= Math.max(0, archive.length - 65_557); offset -= 1) {
    if (archive.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error('Ribbon response did not contain a valid ZIP directory.');
  const entryCount = archive.readUInt16LE(endOffset + 10);
  let centralOffset = archive.readUInt32LE(endOffset + 16);
  const entries = [];
  for (let index = 0; index < entryCount; index += 1) {
    if (archive.readUInt32LE(centralOffset) !== 0x02014b50) {
      throw new Error('Ribbon ZIP central directory is invalid.');
    }
    const compression = archive.readUInt16LE(centralOffset + 10);
    const compressedSize = archive.readUInt32LE(centralOffset + 20);
    const nameLength = archive.readUInt16LE(centralOffset + 28);
    const extraLength = archive.readUInt16LE(centralOffset + 30);
    const commentLength = archive.readUInt16LE(centralOffset + 32);
    const localOffset = archive.readUInt32LE(centralOffset + 42);
    const name = archive.subarray(centralOffset + 46, centralOffset + 46 + nameLength).toString('utf8');
    entries.push({ compression, compressedSize, localOffset, name });
    centralOffset += 46 + nameLength + extraLength + commentLength;
  }
  const entry = entries.find((candidate) => /(?:^|\/)RibbonXml\.xml$/i.test(candidate.name))
    ?? entries.find((candidate) => /\.xml$/i.test(candidate.name));
  if (!entry) throw new Error('Ribbon ZIP did not contain RibbonXml.xml.');
  if (archive.readUInt32LE(entry.localOffset) !== 0x04034b50) {
    throw new Error('Ribbon ZIP local file header is invalid.');
  }
  const localNameLength = archive.readUInt16LE(entry.localOffset + 26);
  const localExtraLength = archive.readUInt16LE(entry.localOffset + 28);
  const dataOffset = entry.localOffset + 30 + localNameLength + localExtraLength;
  const compressed = archive.subarray(dataOffset, dataOffset + entry.compressedSize);
  if (entry.compression === 0) return compressed.toString('utf8');
  if (entry.compression === 8) return inflateRawSync(compressed).toString('utf8');
  throw new Error(`Ribbon ZIP compression method ${entry.compression} is not supported.`);
}

function isSharedSystemLibrary(name) {
  return /(?:^|\/)[^/]*_system_library\.js$/i.test(String(name ?? ''));
}

function ribbonWebResourceNames(ribbons) {
  const names = [];
  for (const ribbon of ribbons) {
    for (const match of String(ribbon.xml ?? '').matchAll(/\bLibrary\s*=\s*["'](?:\$webresource:)?([^"']+\.js)["']/gi)) {
      if (!isSharedSystemLibrary(match[1])) names.push(match[1]);
    }
  }
  return unique(names);
}

async function readLegacyEntityRibbons(opts, request, entities, maxConcurrency) {
  return mapLimit(entities, Math.min(maxConcurrency, 4), async (entity) => {
    const timeouts = [60_000, 180_000];
    for (let attempt = 0; attempt < timeouts.length; attempt += 1) {
      try {
        const response = await request(
          opts,
          `/RetrieveEntityRibbon(EntityName=${odataString(entity.logicalName)},RibbonLocationFilter=Microsoft.Dynamics.CRM.RibbonLocationFilters'All')`,
          { signal: AbortSignal.timeout(timeouts[attempt]) },
        );
        return {
          table: entity.logicalName,
          status: 'completed',
          attempts: attempt + 1,
          xml: extractZipXml(response?.CompressedEntityXml),
        };
      } catch (error) {
        const retryable = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        if (retryable && attempt + 1 < timeouts.length) continue;
        return {
          table: entity.logicalName,
          status: 'error',
          attempts: attempt + 1,
          error: error instanceof Error ? error.message : String(error),
          xml: null,
        };
      }
    }
    throw new Error('Legacy ribbon retry loop exited unexpectedly.');
  });
}

async function mapLimit(values, concurrency, mapper) {
  const results = new Array(values.length);
  let next = 0;
  async function worker() {
    while (next < values.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(values[index], index);
    }
  }
  await Promise.all(Array.from(
    { length: Math.min(Math.max(1, concurrency), Math.max(1, values.length)) },
    () => worker(),
  ));
  return results;
}

async function readRowsByIds(opts, request, entitySet, idField, ids, select) {
  if (!ids.length) return [];
  const chunks = [];
  for (let index = 0; index < ids.length; index += 20) {
    chunks.push(ids.slice(index, index + 20));
  }
  const pages = await mapLimit(chunks, 4, async (chunk) => {
    const filter = chunk.map((id) => `${idField} eq ${normalizeGuid(id)}`).join(' or ');
    const query = [
      `$select=${select}`,
      `$filter=${filter}`,
      '$top=5000',
    ].join('&');
    const response = await request(opts, `/${entitySet}?${query}`);
    return response.value ?? [];
  });
  return pages.flat();
}

async function readWebResourcesByName(opts, request, names) {
  if (!names.length) return [];
  const chunks = [];
  for (let index = 0; index < names.length; index += 10) {
    chunks.push(names.slice(index, index + 10));
  }
  const pages = await mapLimit(chunks, 3, async (chunk) => {
    const filter = chunk.map((name) => `name eq ${odataString(name)}`).join(' or ');
    const query = [
      '$select=webresourceid,name,displayname,description,webresourcetype,content',
      `$filter=${filter}`,
      '$top=100',
    ].join('&');
    const response = await request(opts, `/webresourceset?${query}`);
    return response.value ?? [];
  });
  return pages.flat();
}

function referencedWebResourceNames(forms) {
  const names = [];
  for (const form of forms) {
    const xml = String(form.formxml ?? '');
    for (const match of xml.matchAll(/\b(?:libraryName|name)\s*=\s*["']([^"']+\.js)["']/gi)) {
      names.push(match[1]);
    }
  }
  return unique(names);
}

function referencedPcfControlNames(forms) {
  const names = [];
  for (const form of forms) {
    const xml = String(form.formxml ?? '');
    for (const match of xml.matchAll(/<customControl\b[^>]*\bname\s*=\s*["']([^"']+)["']/gi)) {
      names.push(match[1]);
    }
  }
  return unique(names);
}

function pcfResourceControlName(resourceName, controlNames) {
  const deployedName = String(resourceName ?? '')
    .replace(/^cc_/i, '')
    .replace(/\/(?:bundle\.js|ControlManifest\.xml)$/i, '');
  const normalizedDeployedName = deployedName.toLowerCase();
  return controlNames.find((controlName) => {
    const normalizedControlName = String(controlName).toLowerCase();
    return normalizedDeployedName === normalizedControlName
      || normalizedDeployedName.endsWith(`_${normalizedControlName}`)
      || normalizedControlName.endsWith(`_${normalizedDeployedName}`);
  }) ?? null;
}

async function readPcfResources(opts, request, forms) {
  const controlNames = referencedPcfControlNames(forms);
  if (!controlNames.length) return [];
  const metadataResponse = await request(
    opts,
    '/webresourceset?'
      + '$select=webresourceid,name,displayname,description,webresourcetype'
      + '&$filter=startswith(name,%27cc_%27)%20and%20'
      + '(endswith(name,%27/bundle.js%27)%20or%20endswith(name,%27/ControlManifest.xml%27))'
      + '&$top=5000',
  );
  const matched = (metadataResponse.value ?? [])
    .map((resource) => ({
      ...resource,
      controlName: pcfResourceControlName(resource.name, controlNames),
      resourceKind: /\/bundle\.js$/i.test(resource.name) ? 'bundle' : 'manifest',
    }))
    .filter((resource) => resource.controlName);
  const resources = await readRowsByIds(
    opts,
    request,
    'webresourceset',
    'webresourceid',
    matched.map((resource) => resource.webresourceid),
    'webresourceid,name,displayname,description,webresourcetype,content',
  );
  const matchById = new Map(matched.map((resource) => [resource.webresourceid, resource]));
  return resources.map((resource) => ({
    ...resource,
    controlName: matchById.get(resource.webresourceid)?.controlName ?? null,
    resourceKind: matchById.get(resource.webresourceid)?.resourceKind ?? null,
  }));
}

async function readApplicableAppActions(opts, request, app, entities) {
  const select = [
    'appactionid',
    'name',
    'uniquename',
    'buttonlabeltext',
    'context',
    'contextvalue',
    'location',
    'clienttype',
    'hidden',
    'statecode',
    'statuscode',
    'onclickeventtype',
    'onclickeventjavascriptfunctionname',
    'onclickeventjavascriptparameters',
    '_onclickeventjavascriptwebresourceid_value',
    'onclickeventformulacomponentname',
    'onclickeventformulafunctionname',
    '_appmoduleid_value',
  ].join(',');
  const response = await request(
    opts,
    `/appactions?$select=${select}&$filter=statecode eq 0&$top=5000`,
  );
  const appId = normalizeGuid(app.id);
  const appTables = new Set(entities.map((entity) => entity.logicalName));
  return (response.value ?? []).filter((action) => {
    const actionAppId = action._appmoduleid_value
      ? normalizeGuid(action._appmoduleid_value)
      : null;
    if (actionAppId) return actionAppId === appId;
    return Number(action.context) === 0 || appTables.has(normalizeText(action.contextvalue));
  });
}

function componentIdsByType(components) {
  const ids = {
    entities: [],
    views: [],
    workflows: [],
    charts: [],
    forms: [],
    webResources: [],
    sitemaps: [],
    other: [],
  };
  for (const component of components) {
    const bucket = COMPONENT_TYPES.get(component.componentType);
    if (bucket) ids[bucket].push(component.objectId);
    else {
      ids.other.push({
        componentType: component.componentType,
        objectId: component.objectId,
      });
    }
  }
  for (const key of COMPONENT_TYPES.values()) ids[key] = unique(ids[key]);
  return ids;
}

export async function resolveModelDrivenApp(opts, {
  request = dataverseRequest,
} = {}) {
  if (!opts?.orgUrl) throw new Error('resolveModelDrivenApp: orgUrl is required.');
  const select = '$select=appmoduleid,appmoduleidunique,name,uniquename,description';
  if (opts.appId) {
    const row = await request(opts, `/appmodules(${normalizeGuid(opts.appId)})?${select}`);
    return {
      id: row.appmoduleid,
      uniqueId: row.appmoduleidunique,
      name: row.name ?? null,
      uniqueName: row.uniquename ?? null,
      description: row.description ?? null,
    };
  }
  if (!opts.appUniqueName) {
    throw new Error('resolveModelDrivenApp: appId or appUniqueName is required.');
  }
  const query = [
    select,
    `$filter=uniquename eq ${odataString(opts.appUniqueName)}`,
    '$top=2',
  ].join('&');
  const response = await request(opts, `/appmodules?${query}`);
  if ((response.value ?? []).length === 0) {
    throw new Error(`Model-driven app not found: ${opts.appUniqueName}`);
  }
  if (response.value.length > 1) {
    throw new Error(`Multiple model-driven apps matched exactly: ${opts.appUniqueName}. Use --app-id.`);
  }
  const row = response.value[0];
  return {
    id: row.appmoduleid,
    uniqueId: row.appmoduleidunique,
    name: row.name ?? null,
    uniqueName: row.uniquename ?? null,
    description: row.description ?? null,
  };
}

export async function getModelDrivenAppInventory(opts, {
  request = dataverseRequest,
  maxConcurrency = 6,
} = {}) {
  const app = await resolveModelDrivenApp(opts, { request });
  const uniqueId = normalizeGuid(app.uniqueId);
  const componentQuery = [
    '$select=componenttype,objectid,appmodulecomponentid,rootcomponentbehavior',
    `$filter=_appmoduleidunique_value eq ${uniqueId}`,
    '$top=5000',
  ].join('&');
  const componentResponse = await request(opts, `/appmodulecomponents?${componentQuery}`);
  const components = (componentResponse.value ?? []).map((row) => ({
    id: row.appmodulecomponentid,
    componentType: Number(row.componenttype),
    objectId: row.objectid ? normalizeGuid(row.objectid) : null,
    rootComponentBehavior: row.rootcomponentbehavior ?? null,
  })).filter((component) => component.objectId);
  const componentIds = componentIdsByType(components);

  const entitiesPromise = mapLimit(
    componentIds.entities,
    maxConcurrency,
    async (metadataId) => {
      const select = [
        'MetadataId',
        'LogicalName',
        'SchemaName',
        'EntitySetName',
        'PrimaryIdAttribute',
        'PrimaryNameAttribute',
        'ObjectTypeCode',
        'IsCustomEntity',
        'IsActivity',
        'IsIntersect',
      ].join(',');
      const expand = [
        'Attributes($select=MetadataId,LogicalName,SchemaName,AttributeType,AttributeOf,IsPrimaryId,IsPrimaryName,IsValidForRead,SourceType)',
        'ManyToOneRelationships($select=SchemaName,ReferencingAttribute,ReferencedEntity,ReferencedAttribute,ReferencingEntityNavigationPropertyName)',
      ].join(',');
      const row = await request(opts, `/EntityDefinitions(${metadataId})?$select=${select}&$expand=${expand}`);
      return {
        metadataId: row.MetadataId,
        logicalName: String(row.LogicalName ?? '').toLowerCase(),
        schemaName: row.SchemaName ?? null,
        entitySetName: row.EntitySetName ?? null,
        primaryIdAttribute: row.PrimaryIdAttribute ?? null,
        primaryNameAttribute: row.PrimaryNameAttribute ?? null,
        objectTypeCode: row.ObjectTypeCode ?? null,
        isCustomEntity: row.IsCustomEntity ?? null,
        isActivity: row.IsActivity ?? null,
        isIntersect: row.IsIntersect ?? null,
        attributes: (row.Attributes ?? []).map((attribute) => ({
          metadataId: attribute.MetadataId ?? null,
          logicalName: String(attribute.LogicalName ?? '').toLowerCase(),
          schemaName: attribute.SchemaName ?? null,
          attributeType: attribute.AttributeType ?? null,
          attributeOf: attribute.AttributeOf ?? null,
          isPrimaryId: attribute.IsPrimaryId ?? false,
          isPrimaryName: attribute.IsPrimaryName ?? false,
          isValidForRead: attribute.IsValidForRead ?? null,
          sourceType: attribute.SourceType ?? null,
        })),
        manyToOneRelationships: (row.ManyToOneRelationships ?? []).map((relationship) => ({
          schemaName: relationship.SchemaName ?? null,
          referencingAttribute: String(relationship.ReferencingAttribute ?? '').toLowerCase(),
          referencedEntity: String(relationship.ReferencedEntity ?? '').toLowerCase(),
          referencedAttribute: String(relationship.ReferencedAttribute ?? '').toLowerCase(),
          navigationProperty: relationship.ReferencingEntityNavigationPropertyName ?? null,
        })),
      };
    },
  );
  const formsPromise = readRowsByIds(
    opts,
    request,
    'systemforms',
    'formid',
    componentIds.forms,
    'formid,name,description,objecttypecode,type,formactivationstate,formpresentation,formxml',
  );
  const viewsPromise = readRowsByIds(
    opts,
    request,
    'savedqueries',
    'savedqueryid',
    componentIds.views,
    'savedqueryid,name,returnedtypecode,querytype,isdefault,statecode,statuscode,fetchxml,layoutxml',
  );
  const workflowsPromise = readRowsByIds(
    opts,
    request,
    'workflows',
    'workflowid',
    componentIds.workflows,
    'workflowid,name,category,type,mode,primaryentity,statecode,statuscode,clientdata,xaml',
  );
  const webResourcesPromise = readRowsByIds(
    opts,
    request,
    'webresourceset',
    'webresourceid',
    componentIds.webResources,
    'webresourceid,name,displayname,description,webresourcetype,content',
  );
  const chartsPromise = readRowsByIds(
    opts,
    request,
    'savedqueryvisualizations',
    'savedqueryvisualizationid',
    componentIds.charts,
    'savedqueryvisualizationid,name,primaryentitytypecode,datadescription,presentationdescription',
  );
  const sitemapsPromise = readRowsByIds(
    opts,
    request,
    'sitemaps',
    'sitemapid',
    componentIds.sitemaps,
    'sitemapid,sitemapname,sitemapnameunique,sitemapxml',
  );
  const [
    entities,
    forms,
    views,
    workflows,
    componentWebResources,
    charts,
    sitemaps,
  ] = await Promise.all([
    entitiesPromise,
    formsPromise,
    viewsPromise,
    workflowsPromise,
    webResourcesPromise,
    chartsPromise,
    sitemapsPromise,
  ]);
  const referencedWebResources = await readWebResourcesByName(
    opts,
    request,
    referencedWebResourceNames(forms),
  );
  const pcfResources = await readPcfResources(opts, request, forms);
  const webResourcesById = new Map();
  for (const resource of [...componentWebResources, ...referencedWebResources]) {
    webResourcesById.set(String(resource.webresourceid ?? resource.name), resource);
  }
  const appActions = await readApplicableAppActions(opts, request, app, entities);
  const commandWebResources = await readRowsByIds(
    opts,
    request,
    'webresourceset',
    'webresourceid',
    unique(appActions.map((action) => action._onclickeventjavascriptwebresourceid_value)),
    'webresourceid,name,displayname,description,webresourcetype,content',
  );
  for (const resource of commandWebResources) {
    webResourcesById.set(String(resource.webresourceid ?? resource.name), resource);
  }
  const legacyRibbons = await readLegacyEntityRibbons(opts, request, entities, maxConcurrency);
  const ribbonWebResources = await readWebResourcesByName(
    opts,
    request,
    ribbonWebResourceNames(legacyRibbons),
  );
  for (const resource of ribbonWebResources) {
    webResourcesById.set(String(resource.webresourceid ?? resource.name), resource);
  }
  const webResources = [...webResourcesById.values()];

  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    app,
    components,
    componentIds,
    entities,
    forms,
    views,
    workflows,
    appActions,
    legacyRibbons,
    pcfResources,
    webResources,
    charts,
    sitemaps,
  };
}

export function buildModelDrivenAppInventorySummary(inventory, {
  appAlias = 'Selected model-driven app',
  includeIdentifiers = false,
} = {}) {
  const componentTypes = {};
  for (const component of inventory.components) {
    const key = String(component.componentType);
    componentTypes[key] = (componentTypes[key] ?? 0) + 1;
  }
  return {
    app: {
      name: appAlias,
      ...(includeIdentifiers ? {
        id: inventory.app.id,
        uniqueId: inventory.app.uniqueId,
        sourceName: inventory.app.name,
        uniqueName: inventory.app.uniqueName,
      } : {}),
    },
    componentCount: inventory.components.length,
    componentTypes,
    counts: {
      tables: inventory.entities.length,
      forms: inventory.forms.length,
      views: inventory.views.length,
      workflows: inventory.workflows.length,
      appActions: inventory.appActions.length,
      legacyRibbonTables: inventory.legacyRibbons?.filter((ribbon) => ribbon.status === 'completed').length ?? 0,
      legacyRibbonErrors: inventory.legacyRibbons?.filter((ribbon) => ribbon.status === 'error').length ?? 0,
      webResources: inventory.webResources.length,
      pcfResources: inventory.pcfResources?.length ?? 0,
      charts: inventory.charts.length,
      sitemaps: inventory.sitemaps.length,
      other: inventory.componentIds.other.length,
    },
    tables: inventory.entities.map((entity) => entity.logicalName).filter(Boolean).sort(),
  };
}
