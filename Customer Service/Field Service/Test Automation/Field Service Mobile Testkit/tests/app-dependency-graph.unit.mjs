import assert from 'node:assert/strict';
import {
  analyzeOfflineFetchXml,
  buildAppDependencyGraph,
  buildDependencyGraphSummary,
  buildOfflineUsageRecommendations,
} from '../src/lib/index.mjs';

const appInventory = {
  entities: [{
    metadataId: 'entity-workorder',
    logicalName: 'msdyn_workorder',
    primaryIdAttribute: 'msdyn_workorderid',
    primaryNameAttribute: 'msdyn_name',
    attributes: [
      { metadataId: 'a1', logicalName: 'msdyn_workorderid', isPrimaryId: true, isPrimaryName: false, sourceType: 0 },
      { metadataId: 'a2', logicalName: 'msdyn_name', isPrimaryId: false, isPrimaryName: true, sourceType: 0 },
      { metadataId: 'a3', logicalName: 'msdyn_serviceaccount', isPrimaryId: false, isPrimaryName: false, sourceType: 0 },
      { metadataId: 'a4', logicalName: 'msdyn_unusedcolumn', isPrimaryId: false, isPrimaryName: false, sourceType: 0 },
    ],
    manyToOneRelationships: [{
      schemaName: 'msdyn_account_workorder_ServiceAccount',
      referencingAttribute: 'msdyn_serviceaccount',
      referencedEntity: 'account',
      referencedAttribute: 'accountid',
    }],
  }, {
    metadataId: 'entity-account',
    logicalName: 'account',
    primaryIdAttribute: 'accountid',
    primaryNameAttribute: 'name',
    attributes: [
      { metadataId: 'b1', logicalName: 'accountid', isPrimaryId: true, isPrimaryName: false, sourceType: 0 },
      { metadataId: 'b2', logicalName: 'name', isPrimaryId: false, isPrimaryName: true, sourceType: 0 },
    ],
    manyToOneRelationships: [],
  }],
  forms: [{
    formid: 'form-1',
    name: 'Work Order Mobile',
    objecttypecode: 'msdyn_workorder',
    formxml: '<form><control id="serviceaccount" datafieldname="msdyn_serviceaccount"/><controlDescription><customControl name="contoso.Sample" formFactor="0"><parameters><BoundField>msdyn_unusedcolumn</BoundField></parameters></customControl></controlDescription></form>',
  }],
  views: [{
    savedqueryid: 'view-1',
    name: 'Active work orders',
    returnedtypecode: 'msdyn_workorder',
    fetchxml: '<fetch><entity name="msdyn_workorder"><attribute name="msdyn_name"/><condition attribute="statecode" operator="eq" value="0"/></entity></fetch>',
    layoutxml: '<grid><row><cell name="msdyn_name"/></row></grid>',
  }],
  workflows: [],
  appActions: [{
    appactionid: 'command-1',
    name: 'Run work order action',
    context: 1,
    contextvalue: 'msdyn_workorder',
    onclickeventtype: 2,
    onclickeventjavascriptfunctionname: 'Contoso.run',
  }],
  legacyRibbons: [{
    table: 'msdyn_workorder',
    status: 'completed',
    xml: '<RibbonDefinitions><CommandDefinition Id="contoso.Command"><EnableRules><EnableRule Id="contoso.Rule"><ValueRule Field="msdyn_serviceaccount" Value="1"/></EnableRule></EnableRules><Actions><JavaScriptFunction Library="$webresource:contoso_/command.js" FunctionName="Contoso.run"/></Actions></CommandDefinition></RibbonDefinitions>',
  }],
  webResources: [{
    webresourceid: 'resource-1',
    name: 'contoso_/command.js',
    webresourcetype: 3,
    content: Buffer.from('const table = "msdyn_workorder";').toString('base64'),
  }],
  pcfResources: [{
    webresourceid: 'pcf-bundle-1',
    name: 'cc_contoso_contoso.Sample/bundle.js',
    resourceKind: 'bundle',
    controlName: 'contoso.Sample',
    content: Buffer.from('const query = "?$select=msdyn_unusedcolumn"; context.webAPI.retrieveRecord("msdyn_workorder", id, query);').toString('base64'),
  }, {
    webresourceid: 'pcf-manifest-1',
    name: 'cc_contoso_contoso.Sample/ControlManifest.xml',
    resourceKind: 'manifest',
    controlName: 'contoso.Sample',
    content: Buffer.from('<manifest><property name="BoundField" of-type="SingleLine.Text" /></manifest>').toString('base64'),
  }],
};
const offlineInventory = {
  profile: { isManaged: true },
  items: [{
    id: 'item-1',
    name: 'Work orders',
    entity: 'msdyn_workorder',
    isManaged: true,
    configuredFetchXml: '<fetch><entity name="msdyn_workorder"><condition attribute="createdon" operator="last-x-days" value="30"/></entity></fetch>',
    relationshipSignals: { linkedEntities: [] },
  }, {
    id: 'item-2',
    name: 'IoT history',
    entity: 'msdyn_iotdevicedatahistory',
    isManaged: true,
    configuredFetchXml: null,
    relationshipSignals: { linkedEntities: [] },
  }],
};

const graph = buildAppDependencyGraph(appInventory, offlineInventory);
const workOrder = graph.tables.find((table) => table.table === 'msdyn_workorder');
assert.equal(workOrder.classification, 'required');
assert.equal(workOrder.protectedBaseline, true);
assert.equal(workOrder.columns.find((column) => column.column === 'msdyn_serviceaccount').classification, 'required');
assert.equal(workOrder.columns.find((column) => column.column === 'msdyn_unusedcolumn').classification, 'required');
assert.equal(
  workOrder.columns.find((column) => column.column === 'msdyn_unusedcolumn').evidence
    .some((row) => row.sourceType === 'pcf-binding'),
  true,
);
assert.equal(graph.tables.find((table) => table.table === 'msdyn_iotdevicedatahistory').classification, 'outside-app-scope');

const filterAnalysis = analyzeOfflineFetchXml({
  items: [{
    entity: 'msdyn_workorder',
    distributionCriteria: 3,
    distributionMode: 'custom-filter',
    customFilterPresent: true,
    configuredFetchXml: '<fetch options="HashJoin"><entity name="msdyn_workorder"><filter type="or"><condition attribute="msdyn_name" operator="like" value="%repair%"/><condition attribute="createdon" operator="last-x-days" value="30"/></filter><link-entity name="bookableresourcebooking" link-type="any"/></entity></fetch>',
  }],
});
assert.equal(filterAnalysis.tables[0].partialStringConditionCount, 1);
assert.equal(filterAnalysis.tables[0].timeBoundConditionCount, 1);
assert.deepEqual(filterAnalysis.tables[0].queryOptions, ['HashJoin']);
assert.equal(
  filterAnalysis.tables[0].recommendations.some((recommendation) => recommendation.id === 'verify-support-directed-query-options'),
  true,
);
const conditionalTimeBoundary = analyzeOfflineFetchXml({
  items: [{
    entity: 'connectionrole',
    distributionCriteria: 3,
    customFilterPresent: true,
    configuredFetchXml: '<fetch><entity name="connectionrole"><condition attribute="statecode" operator="eq" value="0"/></entity></fetch>',
  }],
}).tables[0].recommendations.find((recommendation) => recommendation.id === 'consider-time-bound');
assert.equal(conditionalTimeBoundary.applicability, 'conditional');
assert.match(conditionalTimeBoundary.recommendation, /reference and configuration tables should not be time-bounded/i);
const recommendations = buildOfflineUsageRecommendations(graph, filterAnalysis);
assert.equal(recommendations.tableRecommendations.length, 1);
assert.equal(recommendations.tableRecommendations[0].status, 'review-candidate');
assert.equal(recommendations.tableRecommendations[0].blockers.length, 0);
assert.equal(recommendations.tableRecommendations[0].cautions.length > 0, true);
assert.equal(recommendations.tableRecommendations[0].confidence, 'medium');
assert.equal(recommendations.tableRecommendations[0].confidenceScore, 50);
assert.deepEqual(recommendations.summary.coverageBlockers, [
  'Modern commands and effective legacy ribbon metadata are analyzed, but runtime command implementations remain unresolved.',
  'Selected-app form PCF bindings are analyzed, but PCF implementation-time dependencies remain unresolved.',
]);
const summary = buildDependencyGraphSummary(graph);
assert.equal(summary.analysisCoverage.pcfFormBindings, 'completed');
assert.equal(summary.analysisCoverage.pcfScope, 'selected-app-forms-only');
assert.equal(summary.analysisCoverage.modernCommandDefinitions, 'completed');
assert.equal(summary.analysisCoverage.legacyRibbonCommands, 'effective-table-ribbons-partial-static-analysis');
assert.deepEqual(summary.pcfControls.uniqueControls, ['contoso.Sample']);
assert.deepEqual(summary.pcfControls.implementationAnalysis.byStatus, {
  'static-token-scan-completed': 1,
});
assert.deepEqual(summary.commands.modern.byScope, { table: 1 });
assert.deepEqual(summary.commands.modern.byImplementation, { 'no-explicit-implementation': 1 });
assert.equal(summary.commands.legacy.tablesCompleted, 1);
assert.equal(summary.commands.legacy.commandDefinitions, 1);
assert.equal(summary.commands.legacy.managedOrCustomJavascriptResources, 1);
assert.deepEqual(summary.commands.legacy.erroredTables, []);

const missingBundleInventory = structuredClone(appInventory);
missingBundleInventory.pcfResources = missingBundleInventory.pcfResources
  .filter((resource) => resource.resourceKind !== 'bundle');
const missingBundleSummary = buildDependencyGraphSummary(
  buildAppDependencyGraph(missingBundleInventory, offlineInventory),
);
assert.deepEqual(missingBundleSummary.pcfControls.implementationAnalysis.byStatus, {
  'bundle-unavailable': 1,
});

const dynamicBundleInventory = structuredClone(appInventory);
dynamicBundleInventory.pcfResources.find((resource) => resource.resourceKind === 'bundle').content =
  Buffer.from('const entityName = "msdyn_workorder"; context.webAPI.retrieveRecord(entityName, id, "?$select=msdyn_unusedcolumn");').toString('base64');
const dynamicBundleGraph = buildAppDependencyGraph(dynamicBundleInventory, offlineInventory);
const dynamicBundleSummary = buildDependencyGraphSummary(dynamicBundleGraph);
assert.deepEqual(dynamicBundleSummary.pcfControls.implementationAnalysis.byStatus, {
  'dynamic-unresolved': 1,
});
assert.equal(
  dynamicBundleGraph.unresolved.some((item) =>
    item.table === 'msdyn_workorder' && item.sourceType === 'pcf-implementation'),
  true,
);

const multiplePlacementInventory = structuredClone(dynamicBundleInventory);
multiplePlacementInventory.forms.push({
  formid: 'form-2',
  name: 'Account Mobile',
  objecttypecode: 'account',
  formxml: '<form><controlDescription><customControl name="contoso.Sample" formFactor="0"><parameters /></customControl></controlDescription></form>',
});
const multiplePlacementSummary = buildDependencyGraphSummary(
  buildAppDependencyGraph(multiplePlacementInventory, offlineInventory),
);
assert.equal(multiplePlacementSummary.pcfControls.formInstances, 2);
assert.deepEqual(multiplePlacementSummary.pcfControls.implementationAnalysis.byStatus, {
  'dynamic-unresolved': 2,
});
assert.deepEqual(multiplePlacementSummary.pcfControls.byControl[0].hostTables, [
  'account',
  'msdyn_workorder',
]);

console.log('app dependency graph unit checks passed');
