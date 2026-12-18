import assert from 'node:assert/strict';
import {
  applyVolumeMeasurements,
  measureOfflineFilterVolumes,
} from '../src/lib/index.mjs';

const requests = [];
const request = async (_opts, path, options = {}) => {
  requests.push(path);
  if (path.startsWith('/EntityDefinitions')) {
    return { EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid' };
  }
  if (path.startsWith('/accounts?fetchXml=')) {
    assert.match(options.headers.Prefer, /totalrecordcount/);
    return {
      value: [{ accountid: '1' }],
      '@Microsoft.Dynamics.CRM.totalrecordcount': 125,
      '@Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded': false,
    };
  }
  throw new Error(`Unexpected path: ${path}`);
};

const inventory = {
  items: [{
    entity: 'account',
    configuredFetchXml: '<fetch><entity name="account"><attribute name="name"/><filter><condition attribute="statecode" operator="eq" value="0"/></filter></entity></fetch>',
    distributionCriteria: 3,
  }],
};
const filterAnalysis = {
  summary: { tables: 1 },
  tables: [{
    table: 'account',
    linkCount: 0,
    recommendations: [{ id: 'test' }],
    volume: { status: 'not-measured' },
  }],
};
const volumes = await measureOfflineFilterVolumes(
  { orgUrl: 'https://org.crm.dynamics.com', token: 'token' },
  inventory,
  filterAnalysis,
  { request, maxTables: 1 },
);
assert.equal(volumes.measurements[0].recordCount, 125);
assert.equal(volumes.measurements[0].status, 'measured');
assert.match(decodeURIComponent(requests[1]), /count="1"/);
assert.match(decodeURIComponent(requests[1]), /returntotalrecordcount="true"/);

const applied = applyVolumeMeasurements(filterAnalysis, volumes);
assert.equal(applied.tables[0].volume.recordCount, 125);

const prioritizationRequests = [];
const prioritizationRequest = async (_opts, path) => {
  prioritizationRequests.push(path);
  if (path.startsWith('/EntityDefinitions')) {
    const table = path.includes("'contact'") ? 'contact' : 'account';
    return { EntitySetName: `${table}s`, PrimaryIdAttribute: `${table}id` };
  }
  return {
    value: [],
    '@Microsoft.Dynamics.CRM.totalrecordcount': 0,
    '@Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded': false,
  };
};
const prioritizedVolumes = await measureOfflineFilterVolumes(
  { orgUrl: 'https://org.crm.dynamics.com', token: 'token' },
  {
    items: [
      { entity: 'account', configuredFetchXml: '<fetch><entity name="account"/></fetch>' },
      { entity: 'contact', configuredFetchXml: '<fetch><entity name="contact"/></fetch>' },
    ],
  },
  {
    tables: [
      { table: 'account', linkCount: 0, recommendations: [{ id: 'one' }, { id: 'two' }] },
      { table: 'contact', linkCount: 0, recommendations: [] },
    ],
  },
  {
    request: prioritizationRequest,
    maxTables: 1,
    priorityTables: ['contact'],
  },
);
assert.equal(prioritizedVolumes.measurements.find((item) => item.table === 'contact').status, 'measured');
assert.equal(prioritizedVolumes.measurements.find((item) => item.table === 'account').status, 'not-measured');
assert.match(prioritizationRequests[0], /'contact'/);

console.log('offline volume analysis unit checks passed');
