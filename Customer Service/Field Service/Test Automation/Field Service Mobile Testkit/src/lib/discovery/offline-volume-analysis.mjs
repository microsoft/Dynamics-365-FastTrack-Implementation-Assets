import { dataverseRequest } from './offline-profile.mjs';

function odataString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function boundedFetchXml(xml) {
  return String(xml ?? '').replace(/<fetch\b([^>]*)>/i, (_match, attributes) => {
    const cleaned = attributes
      .replace(/\s+(?:count|page|top|paging-cookie|returntotalrecordcount)\s*=\s*["'][^"']*["']/gi, '');
    return `<fetch${cleaned} count="1" page="1" returntotalrecordcount="true">`;
  });
}

async function resolveTableMetadata(opts, request, table) {
  const response = await request(
    opts,
    `/EntityDefinitions(LogicalName=${odataString(table)})?$select=EntitySetName,PrimaryIdAttribute`,
  );
  return {
    entitySetName: response.EntitySetName,
    primaryIdAttribute: response.PrimaryIdAttribute,
  };
}

export async function measureOfflineFilterVolumes(opts, inventory, filterAnalysis, {
  request = dataverseRequest,
  maxTables = 25,
  maxLinks = 8,
  timeoutMs = 30_000,
  priorityTables = [],
} = {}) {
  if (!opts?.orgUrl || !inventory?.items || !filterAnalysis?.tables) {
    throw new Error('measureOfflineFilterVolumes: connection, inventory, and filter analysis are required.');
  }
  const priority = new Set(priorityTables);
  const analysisByTable = new Map(filterAnalysis.tables.map((table) => [table.table, table]));
  const candidates = inventory.items
    .map((item) => ({ item, analysis: analysisByTable.get(item.entity) }))
    .filter(({ analysis }) => analysis)
    .sort((left, right) => (
      Number(priority.has(right.item.entity)) - Number(priority.has(left.item.entity))
      || right.analysis.recommendations.length - left.analysis.recommendations.length
      || right.analysis.linkCount - left.analysis.linkCount
      || String(left.item.entity).localeCompare(String(right.item.entity))
    ));
  const measurements = [];
  let probes = 0;
  for (const candidate of candidates) {
    const { item, analysis } = candidate;
    if (analysis.linkCount > maxLinks) {
      measurements.push({
        table: item.entity,
        status: 'skipped-complex',
        reason: `The filter has ${analysis.linkCount} links, above the safe automatic measurement limit of ${maxLinks}.`,
      });
      continue;
    }
    if (probes >= maxTables) {
      measurements.push({
        table: item.entity,
        status: 'not-measured',
        reason: `Safety limit reached after ${maxTables} table measurements.`,
      });
      continue;
    }
    probes += 1;
    try {
      const metadata = await resolveTableMetadata(opts, request, item.entity);
      let response;
      if (item.configuredFetchXml) {
        const fetchXml = boundedFetchXml(item.configuredFetchXml);
        response = await request(
          opts,
          `/${metadata.entitySetName}?fetchXml=${encodeURIComponent(fetchXml)}`,
          {
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
              Prefer: 'odata.include-annotations="Microsoft.Dynamics.CRM.totalrecordcount,Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded"',
            },
          },
        );
        const count = response['@Microsoft.Dynamics.CRM.totalrecordcount'];
        const capped = response['@Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded'] === true;
        measurements.push({
          table: item.entity,
          status: count == null ? 'count-unavailable' : capped ? 'capped' : 'measured',
          recordCount: Number.isFinite(Number(count)) ? Number(count) : null,
          lowerBound: capped ? Number(count) : null,
          countLimitExceeded: capped,
          method: 'fetchxml-returntotalrecordcount',
          ...(count == null ? {
            reason: 'Dataverse did not return the requested total-record-count annotation.',
          } : {}),
        });
      } else if (item.distributionCriteria === 1) {
        response = await request(
          opts,
          `/${metadata.entitySetName}?$select=${metadata.primaryIdAttribute}&$count=true&$top=1`,
          { signal: AbortSignal.timeout(timeoutMs) },
        );
        const count = response['@odata.count'];
        measurements.push({
          table: item.entity,
          status: count == null ? 'count-unavailable' : 'measured',
          recordCount: Number.isFinite(Number(count)) ? Number(count) : null,
          lowerBound: null,
          countLimitExceeded: false,
          method: 'odata-count',
          ...(count == null ? {
            reason: 'Dataverse did not return the requested OData count.',
          } : {}),
        });
      } else {
        measurements.push({
          table: item.entity,
          status: 'not-measurable',
          reason: 'No configured FetchXML or all-records selection is available for a bounded count query.',
        });
      }
    } catch (error) {
      measurements.push({
        table: item.entity,
        status: 'error',
        reason: String(error?.message ?? error).slice(0, 500),
      });
    }
  }
  return {
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    limits: { maxTables, maxLinks, timeoutMs, prioritizedTables: priority.size },
    summary: {
      requested: candidates.length,
      measured: measurements.filter((item) => ['measured', 'capped'].includes(item.status)).length,
      errors: measurements.filter((item) => item.status === 'error').length,
      skipped: measurements.filter((item) => !['measured', 'capped', 'error'].includes(item.status)).length,
    },
    measurements,
  };
}

export function applyVolumeMeasurements(filterAnalysis, volumeAnalysis) {
  const byTable = new Map(volumeAnalysis.measurements.map((measurement) => [measurement.table, measurement]));
  return {
    ...filterAnalysis,
    summary: {
      ...filterAnalysis.summary,
      volumeMeasurements: volumeAnalysis.summary,
    },
    tables: filterAnalysis.tables.map((table) => ({
      ...table,
      volume: byTable.get(table.table) ?? table.volume,
    })),
  };
}
