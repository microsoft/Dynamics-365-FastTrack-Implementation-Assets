import { dataverseRequest } from './offline-profile.mjs';

const DISTRIBUTION_CRITERIA = new Map([
  [0, 'related-rows-only'],
  [1, 'all-records'],
  [2, 'other-filter'],
  [3, 'custom-filter'],
]);

const SEVERITY_ORDER = new Map([
  ['high', 0],
  ['medium', 1],
  ['low', 2],
  ['info', 3],
]);

function normalizeGuid(value) {
  const guid = String(value ?? '').replace(/[{}]/g, '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)) {
    throw new Error(`Invalid GUID: ${value}`);
  }
  return guid;
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function odataString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function collectJsonStrings(value, output = []) {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) {
    for (const item of value) collectJsonStrings(item, output);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectJsonStrings(item, output);
  }
  return output;
}

export function parseSelectedColumns(value) {
  const text = String(value ?? '').trim();
  if (!text) {
    return { mode: 'unspecified', columns: [], raw: text, warning: null };
  }
  if (/^(?:\*|all|allcolumns)$/i.test(text) || /<all-attributes\b/i.test(text)) {
    return { mode: 'all', columns: [], raw: text, warning: null };
  }

  let candidates = [];
  let warning = null;
  try {
    const parsed = JSON.parse(text);
    candidates = collectJsonStrings(parsed);
  } catch {
    const xmlMatches = [...text.matchAll(/<(?:attribute|column)\b[^>]*\bname\s*=\s*["']([^"']+)["']/gi)];
    if (xmlMatches.length > 0) {
      candidates = xmlMatches.map((match) => match[1]);
    } else if (!text.includes('<')) {
      candidates = text.split(/[,;\r\n]+/);
    } else {
      warning = 'Selected-column metadata format was not recognized.';
    }
  }

  const columns = unique(candidates.map((column) => String(column).trim().toLowerCase()));
  return {
    mode: columns.length > 0 ? 'explicit' : 'unknown',
    columns,
    raw: text,
    warning,
  };
}

function analyzeFilterText(parts) {
  const text = parts.filter(Boolean).join('\n').trim();
  if (!text) {
    return {
      present: false,
      partialStringMatch: false,
      orConditionCount: 0,
      conditionCount: 0,
      maxLinkDepth: 0,
      linkedEntities: [],
      allAttributes: false,
    };
  }

  const linkedEntities = unique(
    [...text.matchAll(/<link-entity\b[^>]*\bname\s*=\s*["']([^"']+)["']/gi)]
      .map((match) => match[1].toLowerCase()),
  );
  let depth = 0;
  let maxLinkDepth = 0;
  for (const match of text.matchAll(/<\/?link-entity\b[^>]*>/gi)) {
    if (match[0].startsWith('</')) depth = Math.max(0, depth - 1);
    else {
      depth += 1;
      maxLinkDepth = Math.max(maxLinkDepth, depth);
      if (match[0].endsWith('/>')) depth -= 1;
    }
  }

  const xmlOrs = [...text.matchAll(/<filter\b[^>]*\btype\s*=\s*["']or["']/gi)].length;
  const sqlOrs = [...text.matchAll(/\sOR\s/gi)].length;
  return {
    present: true,
    partialStringMatch: /operator\s*=\s*["'](?:like|begins-with|ends-with|not-like)["']|\b(?:contains|startswith|endswith)\s*\(|%[^%]+%/i.test(text),
    orConditionCount: xmlOrs + sqlOrs,
    conditionCount: [...text.matchAll(/<condition\b/gi)].length,
    maxLinkDepth,
    linkedEntities,
    allAttributes: /<all-attributes\b/i.test(text),
  };
}

function mapFilter(row) {
  return {
    id: row.mobileofflineprofileitemfilterid,
    name: row.name ?? null,
    itemId: row.mobileofflineprofileitemid ?? null,
    returnedType: row.returnedtypecode ?? null,
    type: row.type ?? null,
    subtype: row.subtype ?? null,
    fetchXml: row.fetchxml ?? null,
    outerFetchXml: row.outerfetchXml ?? null,
    offlineSql: row.offlinesql ?? null,
  };
}

function mapItem(row, filters) {
  const distributionCriteria = Number(row.recorddistributioncriteria);
  const selectedColumns = parseSelectedColumns(row.selectedcolumns);
  const configuredFilterSignals = analyzeFilterText([
    row.profileitementityfilter,
    row.viewquery,
  ]);
  const relationshipSignals = analyzeFilterText([
    row.relationshipdata,
    ...filters.flatMap((filter) => [filter.fetchXml, filter.outerFetchXml, filter.offlineSql]),
  ]);
  const filterSignals = analyzeFilterText([
    row.profileitementityfilter,
    row.viewquery,
    row.relationshipdata,
    ...filters.flatMap((filter) => [filter.fetchXml, filter.outerFetchXml, filter.offlineSql]),
  ]);
  return {
    id: row.mobileofflineprofileitemid,
    name: row.name ?? null,
    entity: row.selectedentitytypecode ?? null,
    distributionCriteria: Number.isFinite(distributionCriteria) ? distributionCriteria : null,
    distributionMode: DISTRIBUTION_CRITERIA.get(distributionCriteria) ?? 'unknown',
    selectedColumns,
    syncIntervalMinutes: row.syncintervalinminutes ?? null,
    getRelatedEntityRecords: row.getrelatedentityrecords ?? false,
    isValidated: row.isvalidated ?? null,
    isManaged: row.ismanaged ?? null,
    isVisibleInGrid: row.isvisibleingrid ?? null,
    customFilterPresent: Boolean(String(row.profileitementityfilter ?? '').trim()),
    configuredFetchXml: row.profileitementityfilter ?? row.viewquery ?? null,
    filters,
    configuredFilterSignals,
    relationshipSignals,
    filterSignals,
  };
}

export async function getOfflineProfileInventory(opts, {
  request = dataverseRequest,
} = {}) {
  if (!opts?.orgUrl) {
    throw new Error('getOfflineProfileInventory: orgUrl is required.');
  }
  let profile = null;
  if (opts.profileId) {
    const profileId = normalizeGuid(opts.profileId);
    const query = '$select=mobileofflineprofileid,name,isvalidated,ismanaged';
    const row = await request(opts, `/mobileofflineprofiles(${profileId})?${query}`);
    profile = {
      id: row.mobileofflineprofileid,
      name: row.name,
      isvalidated: row.isvalidated ?? null,
      ismanaged: row.ismanaged ?? null,
    };
  } else if (opts.profileName) {
    const query = [
      '$select=mobileofflineprofileid,name,isvalidated,ismanaged',
      `$filter=name eq ${odataString(opts.profileName)}`,
      '$top=2',
    ].join('&');
    const response = await request(opts, `/mobileofflineprofiles?${query}`);
    if ((response.value ?? []).length === 0) {
      throw new Error(`Offline profile not found: ${opts.profileName}`);
    }
    if (response.value.length > 1) {
      throw new Error(`Multiple offline profiles matched exactly: ${opts.profileName}. Use --profile-id.`);
    }
    const row = response.value[0];
    profile = {
      id: row.mobileofflineprofileid,
      name: row.name,
      isvalidated: row.isvalidated ?? null,
      ismanaged: row.ismanaged ?? null,
    };
  } else {
    throw new Error('getOfflineProfileInventory: profileId or profileName is required.');
  }

  const profileId = normalizeGuid(profile.id);
  const itemQuery = [
    '$select=mobileofflineprofileitemid,name,selectedentitytypecode,recorddistributioncriteria,selectedcolumns,profileitementityfilter,viewquery,relationshipdata,getrelatedentityrecords,syncintervalinminutes,isvalidated,ismanaged,isvisibleingrid',
    `$filter=_regardingobjectid_value eq ${profileId}`,
    '$orderby=selectedentitytypecode asc',
    '$top=5000',
  ].join('&');
  const filterQuery = [
    '$select=mobileofflineprofileitemfilterid,name,mobileofflineprofileitemid,returnedtypecode,type,subtype,fetchxml,outerfetchXml,offlinesql',
    `$filter=_mobileofflineprofileid_value eq ${profileId}`,
    '$top=5000',
  ].join('&');
  const [itemResponse, filterResponse] = await Promise.all([
    request(opts, `/mobileofflineprofileitems?${itemQuery}`),
    request(opts, `/mobileofflineprofileitemfilters?${filterQuery}`),
  ]);
  const filtersByItem = new Map();
  for (const row of filterResponse.value ?? []) {
    const filter = mapFilter(row);
    const itemId = String(filter.itemId ?? '').toLowerCase();
    if (!filtersByItem.has(itemId)) filtersByItem.set(itemId, []);
    filtersByItem.get(itemId).push(filter);
  }

  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    profile: {
      id: profile.id,
      name: profile.name,
      isValidated: profile.isvalidated ?? null,
      isManaged: profile.ismanaged ?? null,
    },
    items: (itemResponse.value ?? []).map((row) => mapItem(
      row,
      filtersByItem.get(String(row.mobileofflineprofileitemid ?? '').toLowerCase()) ?? [],
    )),
  };
}

function finding(id, severity, confidence, scope, title, explanation, impact, recommendation, evidence = {}) {
  return {
    id,
    severity,
    confidence,
    scope,
    title,
    explanation,
    impact,
    recommendation,
    evidence,
  };
}

export function analyzeOfflineProfileInventory(inventory) {
  if (!inventory?.profile || !Array.isArray(inventory.items)) {
    throw new Error('analyzeOfflineProfileInventory: a normalized inventory is required.');
  }
  const findings = [];
  const hasValidatedItem = inventory.items.some((item) => item.isValidated === true);

  if (inventory.profile.isValidated === false) {
    findings.push(finding(
      'profile-not-validated',
      'high',
      1,
      { type: 'profile' },
      'The offline profile is not validated',
      'Dataverse reports that the selected profile has not passed mobile-offline validation.',
      'Profile deployment or synchronization can fail before performance can be assessed.',
      'Validate and publish the profile before benchmarking a candidate.',
    ));
  }
  if (inventory.profile.isManaged === true) {
    findings.push(finding(
      'managed-profile-baseline',
      'info',
      1,
      { type: 'profile' },
      'The selected profile is managed',
      'The profile is supplied through a managed solution and should be treated as a protected baseline.',
      'Direct experimentation can be unsupported, overwritten by upgrades, or difficult to reverse.',
      'Clone or derive a separate candidate profile and keep this managed profile unchanged for comparison and rollback.',
    ));
  }
  if (inventory.items.length >= 100) {
    findings.push(finding(
      'profile-table-count-high',
      inventory.items.length > 100 ? 'high' : 'medium',
      1,
      { type: 'profile' },
      'The profile reaches the recommended table limit',
      `The profile contains ${inventory.items.length} tables; Microsoft recommends fewer than 100.`,
      'Large profiles increase metadata, storage, synchronization, and dependency cost.',
      'Review added custom tables and remove only entries proven unnecessary through functional regression testing.',
      { tableCount: inventory.items.length, recommendedMaximumExclusive: 100 },
    ));
  }

  for (const item of inventory.items) {
    const scope = { type: 'table', entity: item.entity ?? item.name ?? 'unknown' };
    const configuredFilterSignals = item.configuredFilterSignals ?? item.filterSignals;
    const relationshipSignals = item.relationshipSignals ?? item.filterSignals;
    if (
      item.isValidated === false
      && (inventory.profile.isValidated !== true || hasValidatedItem)
    ) {
      findings.push(finding(
        'item-not-validated',
        'high',
        1,
        scope,
        'The profile item is not valid for mobile offline',
        'Dataverse reports that this profile item has not passed mobile-offline validation.',
        'The table can fail to synchronize or remain unavailable offline.',
        'Resolve the profile validation error before measuring or promoting a candidate.',
      ));
    }
    if (item.distributionCriteria === 1) {
      findings.push(finding(
        'all-records-filter',
        'medium',
        0.85,
        scope,
        'All records are configured for download',
        'Microsoft guidance recommends avoiding All records because every accessible row can be downloaded.',
        'If the table is not a small bounded reference table, record volume, initial-sync duration, data usage, storage, and battery consumption can grow without a business-use boundary.',
        'Measure the row count first; retain bounded reference tables or replace broad selection with a validated business-use filter.',
        { distributionMode: item.distributionMode },
      ));
    }
    if (item.distributionCriteria === 0 && item.customFilterPresent) {
      findings.push(finding(
        'related-plus-custom-filter-or',
        'high',
        0.95,
        scope,
        'Related rows and a custom filter can combine as OR',
        'Microsoft documents that adding a custom filter to Related rows only downloads related rows plus rows matched by the filter.',
        'The device can receive substantially more records than the filter appears to describe.',
        'Express the relationship and additional restrictions together in one custom filter using AND, then benchmark the result.',
      ));
    }
    if (item.selectedColumns.mode === 'all' || configuredFilterSignals.allAttributes) {
      findings.push(finding(
        'all-columns-selected',
        'medium',
        0.9,
        scope,
        'All columns are selected',
        'The profile explicitly requests all attributes instead of limiting synchronization to required columns.',
        'Wide projections can increase initial and delta synchronization bytes, local storage, and processing time, especially on high-volume tables.',
        'After dependency and volume analysis, use managed selected columns and retain every field required by forms, views, lookups, scripts, commands, PCFs, and the primary journey.',
      ));
    } else if (item.selectedColumns.mode === 'unspecified' || item.selectedColumns.mode === 'unknown') {
      findings.push(finding(
        'selected-columns-not-explicit',
        'medium',
        item.selectedColumns.mode === 'unspecified' ? 0.75 : 0.6,
        scope,
        'Selected columns are not explicit',
        item.selectedColumns.warning ?? 'The profile item does not expose a parseable explicit selected-column list.',
        'The advisor cannot prove that unused columns are excluded from offline synchronization.',
        'Open Manage columns, select only required columns, and validate every dependent app surface before promotion.',
      ));
    } else if (item.selectedColumns.columns.length >= 50) {
      findings.push(finding(
        'selected-columns-wide',
        item.selectedColumns.columns.length >= 100 ? 'high' : 'medium',
        0.9,
        scope,
        'The selected-column projection is wide',
        `${item.selectedColumns.columns.length} explicit columns are selected for this table.`,
        'Wide high-volume tables can dominate synchronization traffic even when row filters are unchanged.',
        'Compare the selected columns with app dependencies and remove only columns proven unused by the primary journey.',
        { selectedColumnCount: item.selectedColumns.columns.length },
      ));
    }
    if (configuredFilterSignals.partialStringMatch) {
      findings.push(finding(
        'partial-string-filter',
        'medium',
        0.9,
        scope,
        'The filter uses partial-string matching',
        'The filter appears to use Contains, Begins with, Ends with, LIKE, or a wildcard pattern.',
        'Partial-string matching can make the Dataverse download query slower.',
        'Prefer indexed equality, status, ownership, region, assignment, or bounded date criteria where the business requirement allows.',
      ));
    }
    if (configuredFilterSignals.orConditionCount >= 4) {
      findings.push(finding(
        'many-or-conditions',
        'medium',
        0.85,
        scope,
        'The filter contains many OR branches',
        `${configuredFilterSignals.orConditionCount} OR branches were detected.`,
        'Large OR expressions can slow profile evaluation and make row scope difficult to reason about.',
        'Consolidate equivalent values and prefer narrower indexed criteria.',
        { orConditionCount: configuredFilterSignals.orConditionCount },
      ));
    }
    if (configuredFilterSignals.maxLinkDepth >= 3) {
      findings.push(finding(
        'deep-relationship-filter',
        'medium',
        0.9,
        scope,
        'The filter traverses multiple relationship levels',
        `The deepest detected linked-table path is ${configuredFilterSignals.maxLinkDepth} levels.`,
        'Deep relationship filters can slow downloads and make offline inclusion harder to predict.',
        'Flatten the scope where possible and prove record inclusion with representative technician data.',
        { maxLinkDepth: configuredFilterSignals.maxLinkDepth },
      ));
    }
    if (relationshipSignals.linkedEntities.length > 15) {
      findings.push(finding(
        'linked-table-limit',
        'high',
        0.95,
        scope,
        'The profile item exceeds the Field Service linked-table limit',
        `${relationshipSignals.linkedEntities.length} linked tables were detected; Field Service documents a maximum of 15 including downstream tables.`,
        'The profile can fail validation or behave unpredictably offline.',
        'Reduce and flatten relationship traversal before publishing the candidate.',
        { linkedTableCount: relationshipSignals.linkedEntities.length, supportedMaximum: 15 },
      ));
    }
  }

  findings.sort((left, right) => {
    const severity = SEVERITY_ORDER.get(left.severity) - SEVERITY_ORDER.get(right.severity);
    if (severity !== 0) return severity;
    return left.id.localeCompare(right.id);
  });
  const counts = Object.fromEntries(
    ['high', 'medium', 'low', 'info'].map((severity) => [
      severity,
      findings.filter((item) => item.severity === severity).length,
    ]),
  );
  const decision = counts.high > 0
    ? 'review-required'
    : counts.medium > 0
      ? 'optimization-opportunity'
      : 'no-static-risks-detected';
  return {
    schemaVersion: 1,
    analyzedAt: new Date().toISOString(),
    decision,
    summary: {
      tableCount: inventory.items.length,
      findingCount: findings.length,
      findingsBySeverity: counts,
    },
    findings,
  };
}

export function buildOfflineProfileAdvisorReport(inventory, analysis, {
  profileAlias = 'Selected offline profile',
  includeIdentifiers = false,
  appInventorySummary = null,
  dependencyGraphSummary = null,
  fetchXmlAnalysis = null,
  usageRecommendations = null,
} = {}) {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    mode: 'read-only',
    profile: {
      name: profileAlias,
      ...(includeIdentifiers ? {
        id: inventory.profile.id,
        sourceName: inventory.profile.name,
      } : {}),
      isValidated: inventory.profile.isValidated,
      isManaged: inventory.profile.isManaged,
    },
    inventory: {
      tableCount: inventory.items.length,
      items: inventory.items.map((item) => ({
        entity: item.entity,
        distributionMode: item.distributionMode,
        selectedColumnMode: item.selectedColumns.mode,
        selectedColumnCount: item.selectedColumns.columns.length,
        syncIntervalMinutes: item.syncIntervalMinutes,
        linkedEntities: item.relationshipSignals.linkedEntities,
        filterSignals: {
          present: item.configuredFilterSignals.present,
          customFilterPresent: item.customFilterPresent,
          partialStringMatch: item.configuredFilterSignals.partialStringMatch,
          orConditionCount: item.configuredFilterSignals.orConditionCount,
          maxLinkDepth: item.configuredFilterSignals.maxLinkDepth,
        },
        isValidated: item.isValidated,
      })),
    },
    appInventory: appInventorySummary,
    dependencyGraph: dependencyGraphSummary,
    fetchXmlAnalysis,
    recommendations: usageRecommendations,
    analysis,
    checks: [
      {
        id: 'static-profile-rules',
        status: 'completed',
      },
      {
        id: 'record-count-and-storage-estimates',
        status: fetchXmlAnalysis?.summary?.volumeMeasurements?.measured > 0
          ? 'bounded-counts-completed'
          : fetchXmlAnalysis
            ? 'filter-review-completed'
            : 'not-evaluated',
        reason: fetchXmlAnalysis?.summary?.volumeMeasurements?.measured > 0
          ? `${fetchXmlAnalysis.summary.volumeMeasurements.measured} bounded connected table counts were measured; payload-byte estimates remain pending.`
          : fetchXmlAnalysis
            ? 'Filter shape is reviewed; bounded connected count and payload estimates remain pending.'
          : 'The MVP does not issue potentially expensive count or payload-estimation queries.',
      },
      {
        id: 'app-dependency-composition',
        status: dependencyGraphSummary
          ? 'completed'
          : appInventorySummary
            ? 'inventory-completed'
            : 'not-evaluated',
        reason: dependencyGraphSummary
          ? 'App-scoped table and column evidence has been composed with the offline profile.'
          : appInventorySummary
            ? 'App components are inventoried, but the table-and-column dependency graph is not built yet.'
          : 'Form, view, JavaScript, command, and PCF dependency inventory is not connected yet.',
      },
      {
        id: 'real-device-functional-validation',
        status: 'not-evaluated',
        reason: 'Static analysis cannot prove hydration, offline writes, reconnect, or upsync.',
      },
    ],
    limitations: [
      fetchXmlAnalysis
        ? fetchXmlAnalysis.summary?.volumeMeasurements?.measured > 0
          ? 'Bounded record counts are measured for a subset of tables; unmeasured tables and payload bytes remain explicit.'
          : 'Filter shape is analyzed, but connected record counts and payload bytes are not yet measured.'
        : 'Static analysis does not estimate record counts or payload bytes in this MVP.',
      dependencyGraphSummary
        ? 'Dynamic JavaScript, computed queries, server logic, commands, and unsupported metadata remain explicitly unresolved.'
        : 'App form, view, JavaScript, command, and PCF dependencies are not yet composed into the inventory.',
      'Every recommendation requires real-device clean-sync measurement and primary-journey regression testing.',
    ],
    guidance: [
      'https://learn.microsoft.com/en-us/power-apps/mobile/mobile-offline-guidelines',
      'https://learn.microsoft.com/en-us/dynamics365/field-service/mobile/best-practices-limitations-offline-profile',
      'https://learn.microsoft.com/en-us/power-apps/mobile/fetchxml-editor',
      'https://learn.microsoft.com/en-us/power-apps/developer/data-platform/fetchxml/optimize-performance',
    ],
  };
}
