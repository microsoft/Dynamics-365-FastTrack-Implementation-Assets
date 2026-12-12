import assert from 'node:assert/strict';
import {
  analyzeOfflineProfileInventory,
  buildOfflineProfileAdvisorReport,
  getOfflineProfileInventory,
  parseSelectedColumns,
} from '../src/lib/index.mjs';

assert.deepEqual(parseSelectedColumns('["name","accountnumber"]'), {
  mode: 'explicit',
  columns: ['name', 'accountnumber'],
  raw: '["name","accountnumber"]',
  warning: null,
});
assert.equal(parseSelectedColumns('<fetch><entity><all-attributes /></entity></fetch>').mode, 'all');
assert.deepEqual(
  parseSelectedColumns('<columns><column name="Name"/><column name="StatusCode"/></columns>').columns,
  ['name', 'statuscode'],
);

{
  const profileId = '11111111-1111-1111-1111-111111111111';
  const itemId = '22222222-2222-2222-2222-222222222222';
  const paths = [];
  const request = async (_opts, path) => {
    paths.push(path);
    if (path.startsWith(`/mobileofflineprofiles(${profileId})`)) {
      return {
        mobileofflineprofileid: profileId,
        name: 'Customer profile',
        isvalidated: true,
        ismanaged: false,
      };
    }
    if (path.startsWith('/mobileofflineprofileitems?')) {
      return {
        value: [{
          mobileofflineprofileitemid: itemId,
          name: 'Accounts',
          selectedentitytypecode: 'account',
          recorddistributioncriteria: 3,
          selectedcolumns: 'name,accountnumber',
          syncintervalinminutes: 30,
          isvalidated: true,
        }],
      };
    }
    if (path.startsWith('/mobileofflineprofileitemfilters?')) {
      return {
        value: [{
          mobileofflineprofileitemfilterid: '33333333-3333-3333-3333-333333333333',
          mobileofflineprofileitemid: itemId,
          returnedtypecode: 'account',
          fetchxml: '<fetch><entity name="account"><filter><condition attribute="statecode" operator="eq" value="0"/></filter></entity></fetch>',
          outerfetchXml: '<fetch><entity name="account"/></fetch>',
        }],
      };
    }
    throw new Error(`Unexpected path: ${path}`);
  };
  const inventory = await getOfflineProfileInventory({
    orgUrl: 'https://org.crm.dynamics.com',
    profileId,
  }, { request });
  assert.equal(inventory.profile.name, 'Customer profile');
  assert.equal(inventory.items.length, 1);
  assert.deepEqual(inventory.items[0].selectedColumns.columns, ['name', 'accountnumber']);
  assert.equal(inventory.items[0].filters.length, 1);
  assert.equal(paths.length, 3);
}

{
  const wideColumns = Array.from({ length: 176 }, (_, index) => `column${index + 1}`);
  const inventory = {
    schemaVersion: 1,
    capturedAt: '2026-10-05T00:00:00.000Z',
    profile: {
      id: '11111111-1111-1111-1111-111111111111',
      name: 'Customer production profile',
      isValidated: true,
      isManaged: false,
    },
    items: [{
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Accounts',
      entity: 'account',
      distributionCriteria: 1,
      distributionMode: 'all-records',
      selectedColumns: {
        mode: 'explicit',
        columns: wideColumns,
        raw: wideColumns.join(','),
        warning: null,
      },
      syncIntervalMinutes: 30,
      getRelatedEntityRecords: false,
      isValidated: true,
      isManaged: false,
      isVisibleInGrid: true,
      customFilterPresent: false,
      filters: [],
      configuredFilterSignals: {
        present: false,
        partialStringMatch: false,
        orConditionCount: 0,
        conditionCount: 0,
        maxLinkDepth: 0,
        linkedEntities: [],
        allAttributes: false,
      },
      relationshipSignals: {
        present: false,
        partialStringMatch: false,
        orConditionCount: 0,
        conditionCount: 0,
        maxLinkDepth: 0,
        linkedEntities: [],
        allAttributes: false,
      },
      filterSignals: {
        present: false,
        partialStringMatch: false,
        orConditionCount: 0,
        conditionCount: 0,
        maxLinkDepth: 0,
        linkedEntities: [],
        allAttributes: false,
      },
    }, {
      id: '33333333-3333-3333-3333-333333333333',
      name: 'Work orders',
      entity: 'msdyn_workorder',
      distributionCriteria: 0,
      distributionMode: 'related-rows-only',
      selectedColumns: {
        mode: 'explicit',
        columns: ['msdyn_name'],
        raw: 'msdyn_name',
        warning: null,
      },
      syncIntervalMinutes: 15,
      getRelatedEntityRecords: true,
      isValidated: true,
      isManaged: false,
      isVisibleInGrid: true,
      customFilterPresent: true,
      filters: [],
      configuredFilterSignals: {
        present: true,
        partialStringMatch: true,
        orConditionCount: 4,
        conditionCount: 5,
        maxLinkDepth: 3,
        linkedEntities: ['bookableresourcebooking'],
        allAttributes: false,
      },
      relationshipSignals: {
        present: true,
        partialStringMatch: false,
        orConditionCount: 0,
        conditionCount: 0,
        maxLinkDepth: 1,
        linkedEntities: ['account'],
        allAttributes: false,
      },
      filterSignals: {
        present: true,
        partialStringMatch: true,
        orConditionCount: 4,
        conditionCount: 5,
        maxLinkDepth: 3,
        linkedEntities: ['bookableresourcebooking', 'account'],
        allAttributes: false,
      },
    }],
  };
  const analysis = analyzeOfflineProfileInventory(inventory);
  const ids = new Set(analysis.findings.map((item) => item.id));
  assert.equal(analysis.decision, 'review-required');
  assert.equal(ids.has('all-records-filter'), true);
  assert.equal(ids.has('selected-columns-wide'), true);
  assert.equal(ids.has('related-plus-custom-filter-or'), true);
  assert.equal(ids.has('partial-string-filter'), true);
  assert.equal(ids.has('many-or-conditions'), true);
  assert.equal(ids.has('deep-relationship-filter'), true);
  assert.equal(ids.has('linked-table-not-in-profile'), false);

  const report = buildOfflineProfileAdvisorReport(inventory, analysis);
  assert.equal(report.mode, 'read-only');
  assert.equal(report.profile.name, 'Selected offline profile');
  assert.equal('id' in report.profile, false);
  assert.equal('sourceName' in report.profile, false);
  assert.equal(report.checks.find((check) => check.id === 'app-dependency-composition').status, 'not-evaluated');
  const reportJson = JSON.stringify(report);
  assert.equal(reportJson.includes(inventory.profile.id), false);
  assert.equal(reportJson.includes(inventory.profile.name), false);
}

{
  const inventory = {
    profile: { id: 'profile-id', name: 'Source profile', isValidated: true, isManaged: true },
    items: [],
  };
  const analysis = {
    decision: 'no-static-risks-detected',
    summary: { tableCount: 0, findingCount: 0, findingsBySeverity: { high: 0, medium: 0, low: 0, info: 0 } },
    findings: [],
  };
  const report = buildOfflineProfileAdvisorReport(inventory, analysis, {
    appInventorySummary: { counts: { tables: 1 } },
    dependencyGraphSummary: { summary: { evidenceCount: 2 }, tables: [] },
    fetchXmlAnalysis: { summary: { filtersReviewed: 1 }, tables: [] },
    usageRecommendations: { summary: { tableRecommendations: 0 }, tableRecommendations: [], columnRecommendations: [] },
  });
  assert.equal(report.checks.find((check) => check.id === 'app-dependency-composition').status, 'completed');
  assert.equal(report.checks.find((check) => check.id === 'record-count-and-storage-estimates').status, 'filter-review-completed');
}

{
  const profileId = '11111111-1111-1111-1111-111111111111';
  const paths = [];
  const request = async (_opts, path) => {
    paths.push(path);
    if (path.startsWith('/mobileofflineprofiles?')) {
      return {
        value: [{
          mobileofflineprofileid: profileId,
          name: "Technician's profile",
          isvalidated: true,
        }],
      };
    }
    if (path.startsWith('/mobileofflineprofileitems?')) return { value: [] };
    if (path.startsWith('/mobileofflineprofileitemfilters?')) return { value: [] };
    throw new Error(`Unexpected path: ${path}`);
  };
  const inventory = await getOfflineProfileInventory({
    orgUrl: 'https://org.crm.dynamics.com',
    profileName: "Technician's profile",
  }, { request });
  assert.equal(inventory.profile.id, profileId);
  assert.match(paths[0], /Technician''s profile/);
}

console.log('offline profile advisor unit checks passed');
