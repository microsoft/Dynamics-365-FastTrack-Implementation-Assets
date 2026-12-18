import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { readMobileControlCatalog, renderMobileControlCatalogMarkdown } from '../src/lib/index.mjs';
import { attachAppMetadata } from './lib/fixture-metadata.mjs';

const appId = '00000000-0000-0000-0000-000000000001';
const entityId = '00000000-0000-0000-0000-000000000002';
const sitemapId = '00000000-0000-0000-0000-000000000003';
const workflowId = '00000000-0000-0000-0000-000000000004';
const description = 'Quoted "metadata", backslash \\, line\nand \u00e9';
const workflow = { workflowid: workflowId, clientdata: description };

function catalogPage({ failEntity = false } = {}) {
  const rows = new Map([
    [`appmodules(${appId})`, { appmoduleid: appId, appmoduleidunique: appId }],
    ['appmodulecomponents', { value: [
      { componenttype: 1, objectid: entityId },
      { componenttype: 62, objectid: sitemapId },
      { componenttype: 29, objectid: workflowId },
    ] }],
    [`EntityDefinitions(${entityId})`, {
      MetadataId: entityId,
      LogicalName: 'account',
      Attributes: [{
        LogicalName: 'name',
        AttributeType: 'String',
        Description: { UserLocalizedLabel: { Label: description } },
      }],
    }],
    [`sitemaps(${sitemapId})`, { sitemapid: sitemapId, sitemapxml: '<SiteMap />' }],
    ['workflows', { value: [workflow] }],
  ]);
  return {
    async evaluate(fn, argument) {
      const callback = runInNewContext(`(${fn})`, {
        window: { Xrm: { Utility: { getGlobalContext: () => ({
          getClientUrl: () => 'https://example.test',
          getCurrentAppProperties: async () => ({ appId }),
        }) } } },
        fetch: async (url) => {
          const path = new URL(url).pathname.split('/api/data/v9.2/')[1];
          if (failEntity && path === `EntityDefinitions(${entityId})`) {
            return { ok: false, status: 403, text: async () => 'metadata access denied' };
          }
          const body = path.includes('/Attributes/Microsoft.Dynamics.CRM.')
            ? { value: [] }
            : rows.get(path);
          assert.ok(body, `Unexpected metadata request: ${path}`);
          return { ok: true, json: async () => structuredClone(body) };
        },
      });
      const result = await callback(argument);
      assert.equal(typeof result, 'string', 'Only serialized JSON should cross the Playwright boundary');
      return result;
    },
  };
}

const catalog = await readMobileControlCatalog(catalogPage());
assert.equal(catalog.app.appId, appId);
assert.equal(catalog.entityResults[0].entity, 'account');
assert.equal(catalog.entityResults[0].metadata.attributes.name.description, description);
assert.equal(catalog.sitemap.sitemap.sitemapxml, '<SiteMap />');
assert.deepEqual(catalog.workflows, [workflow]);
assert.deepEqual(catalog.controls, []);

const escapedCatalog = renderMobileControlCatalogMarkdown({
  ...catalog,
  tracker: {
    ...catalog.tracker,
    byImplementation: { 'C:\\controls\\|name\nnext': 1, ['x'.repeat(159) + '\\discarded']: 2 },
  },
});
assert.ok(escapedCatalog.includes(String.raw`| C:\\controls\\\|name next | 1 |`));
assert.ok(escapedCatalog.includes('| ' + 'x'.repeat(159) + '\\\\ | 2 |'),
  'Truncation must not cut a backslash escape in half');

await assert.rejects(
  readMobileControlCatalog(catalogPage({ failEntity: true })),
  /Dataverse OData GET failed \(403\).*metadata access denied/,
);

const directory = mkdtempSync(join(tmpdir(), 'fsm-metadata-'));
const previousRunsDir = process.env.FSM_RUNS_DIR;
process.env.FSM_RUNS_DIR = directory;
try {
  const testInfo = {
    title: 'metadata attachment',
    async attach(name, options) {
      assert.equal(name, 'app-metadata-catalog');
      assert.equal(options.contentType, 'application/json');
      assert.equal(options.body, undefined, 'Metadata must not be encoded into the worker IPC body');
      assert.deepEqual(JSON.parse(readFileSync(options.path, 'utf8')), JSON.parse(JSON.stringify(catalog)));
    },
  };
  await attachAppMetadata(testInfo, catalog);
  testInfo.attach = async () => { throw new Error('attachment failed'); };
  await assert.rejects(attachAppMetadata(testInfo, catalog), /attachment failed/);
} finally {
  if (previousRunsDir === undefined) delete process.env.FSM_RUNS_DIR;
  else process.env.FSM_RUNS_DIR = previousRunsDir;
  rmSync(directory, { recursive: true, force: true });
}

console.log('mobile-control-catalog unit checks passed');
