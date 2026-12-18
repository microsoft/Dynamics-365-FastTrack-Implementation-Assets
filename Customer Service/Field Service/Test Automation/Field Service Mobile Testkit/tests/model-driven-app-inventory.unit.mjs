import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  buildModelDrivenAppInventorySummary,
  getModelDrivenAppInventory,
} from '../src/lib/index.mjs';

const appId = '11111111-1111-1111-1111-111111111111';
const appUniqueId = '22222222-2222-2222-2222-222222222222';
const entityId = '33333333-3333-3333-3333-333333333333';
const formId = '44444444-4444-4444-4444-444444444444';
const viewId = '55555555-5555-5555-5555-555555555555';
const workflowId = '66666666-6666-6666-6666-666666666666';
const webResourceId = '77777777-7777-7777-7777-777777777777';
const pcfBundleId = '77777777-7777-7777-7777-777777777778';
const pcfManifestId = '77777777-7777-7777-7777-777777777779';
const sitemapId = '88888888-8888-8888-8888-888888888888';
const paths = [];

function zipRibbonXml(xml) {
  const name = Buffer.from('RibbonXml.xml');
  const data = Buffer.from(xml);
  const compressed = deflateRawSync(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const centralOffset = local.length + name.length + compressed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  return Buffer.concat([local, name, compressed, central, name, end]).toString('base64');
}

const request = async (_opts, path) => {
  paths.push(path);
  if (path.startsWith('/appmodules?')) {
    return {
      value: [{
        appmoduleid: appId,
        appmoduleidunique: appUniqueId,
        name: 'Customer mobile app',
        uniquename: 'customer_MobileApp',
      }],
    };
  }
  if (path.startsWith('/appmodulecomponents?')) {
    return {
      value: [
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', componenttype: 1, objectid: entityId },
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', componenttype: 60, objectid: formId },
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', componenttype: 26, objectid: viewId },
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', componenttype: 29, objectid: workflowId },
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', componenttype: 61, objectid: webResourceId },
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', componenttype: 62, objectid: sitemapId },
        { appmodulecomponentid: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', componenttype: 999, objectid: '99999999-9999-9999-9999-999999999999' },
      ],
    };
  }
  if (path.startsWith(`/EntityDefinitions(${entityId})`)) {
    return {
      MetadataId: entityId,
      LogicalName: 'msdyn_workorder',
      SchemaName: 'msdyn_workorder',
      EntitySetName: 'msdyn_workorders',
      PrimaryIdAttribute: 'msdyn_workorderid',
      PrimaryNameAttribute: 'msdyn_name',
      ObjectTypeCode: 10001,
      IsCustomEntity: false,
      IsActivity: false,
      IsIntersect: false,
    };
  }
  if (path.startsWith('/systemforms?')) {
    return { value: [{ formid: formId, name: 'Mobile form', objecttypecode: 'msdyn_workorder', formxml: '<form><customControl name="customer.SampleControl"><parameters /></customControl></form>' }] };
  }
  if (path.startsWith('/savedqueries?')) {
    return { value: [{ savedqueryid: viewId, name: 'Active work orders', returnedtypecode: 'msdyn_workorder', fetchxml: '<fetch />' }] };
  }
  if (path.startsWith('/workflows?')) {
    return { value: [{ workflowid: workflowId, name: 'Required field rule', category: 2, primaryentity: 'msdyn_workorder' }] };
  }
  if (path.startsWith('/webresourceset?')) {
    if (path.includes('startswith(name')) {
      return {
        value: [
          { webresourceid: pcfBundleId, name: 'cc_customer_customer.SampleControl/bundle.js', webresourcetype: 3 },
          { webresourceid: pcfManifestId, name: 'cc_customer_customer.SampleControl/ControlManifest.xml', webresourcetype: 4 },
        ],
      };
    }
    if (path.includes(pcfBundleId) || path.includes(pcfManifestId)) {
      return {
        value: [
          {
            webresourceid: pcfBundleId,
            name: 'cc_customer_customer.SampleControl/bundle.js',
            webresourcetype: 3,
            content: Buffer.from('context.webAPI.retrieveRecord(\"msdyn_workorder\", id, \"?$select=msdyn_name\")').toString('base64'),
          },
          {
            webresourceid: pcfManifestId,
            name: 'cc_customer_customer.SampleControl/ControlManifest.xml',
            webresourcetype: 4,
            content: Buffer.from('<manifest><property name=\"value\" of-type=\"SingleLine.Text\" /></manifest>').toString('base64'),
          },
        ],
      };
    }
    return { value: [{ webresourceid: webResourceId, name: 'customer_/mobile.js', webresourcetype: 3 }] };
  }
  if (path.startsWith('/appactions?')) {
    return {
      value: [{
        appactionid: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        name: 'Run mobile action',
        context: 1,
        contextvalue: 'msdyn_workorder',
        statecode: 0,
        _appmoduleid_value: null,
      }],
    };
  }
  if (path.startsWith('/RetrieveEntityRibbon(')) {
    return {
      CompressedEntityXml: zipRibbonXml(
        '<RibbonDefinitions><CommandDefinition Id="customer.Command"><Actions><JavaScriptFunction Library="$webresource:customer_/command.js" FunctionName="run"/></Actions></CommandDefinition></RibbonDefinitions>',
      ),
    };
  }
  if (path.startsWith('/savedqueryvisualizations?')) return { value: [] };
  if (path.startsWith('/sitemaps?')) {
    return { value: [{ sitemapid: sitemapId, sitemapname: 'Mobile sitemap', sitemapxml: '<SiteMap />' }] };
  }
  throw new Error(`Unexpected path: ${path}`);
};

const inventory = await getModelDrivenAppInventory({
  orgUrl: 'https://org.crm.dynamics.com',
  appUniqueName: 'customer_MobileApp',
}, { request });

assert.equal(inventory.app.uniqueName, 'customer_MobileApp');
assert.equal(inventory.entities[0].logicalName, 'msdyn_workorder');
assert.equal(inventory.forms.length, 1);
assert.equal(inventory.views.length, 1);
assert.equal(inventory.workflows.length, 1);
assert.equal(inventory.appActions.length, 1);
assert.equal(inventory.legacyRibbons.length, 1);
assert.match(inventory.legacyRibbons[0].xml, /customer\.Command/);
assert.equal(inventory.webResources.length, 1);
assert.equal(inventory.pcfResources.length, 2);
assert.equal(inventory.pcfResources[0].controlName, 'customer.SampleControl');
assert.equal(inventory.sitemaps.length, 1);
assert.equal(inventory.componentIds.other.length, 1);
assert.match(paths[0], /customer_MobileApp/);

const summary = buildModelDrivenAppInventorySummary(inventory, {
  appAlias: 'Selected mobile app',
});
assert.equal(summary.app.name, 'Selected mobile app');
assert.equal(summary.counts.tables, 1);
assert.equal(summary.counts.appActions, 1);
assert.equal(summary.counts.legacyRibbonTables, 1);
assert.equal(summary.counts.legacyRibbonErrors, 0);
assert.equal(summary.componentTypes['60'], 1);
assert.equal(summary.componentTypes['999'], 1);
assert.deepEqual(summary.tables, ['msdyn_workorder']);
const serialized = JSON.stringify(summary);
assert.equal(serialized.includes(appId), false);
assert.equal(serialized.includes(appUniqueId), false);
assert.equal(serialized.includes('Customer mobile app'), false);
assert.equal(serialized.includes('customer_MobileApp'), false);

console.log('model-driven app inventory unit checks passed');
