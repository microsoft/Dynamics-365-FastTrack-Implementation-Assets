import assert from 'node:assert/strict';
import {
  AppMetadataCatalog,
  FsmTestkit,
} from '../src/lib/index.mjs';

const rawCatalog = {
  ok: true,
  app: { appId: 'app-1', uniqueName: 'fsm' },
  runtime: {
    currentRecord: {
      entity: 'account',
      id: 'account-1',
      formId: 'form-1',
    },
  },
  sitemap: { ok: true },
  entityResults: [{
    entity: 'account',
    metadata: {
      ok: true,
      attributes: {
        name: { logicalName: 'name', attributeType: 'String' },
        jdp_fancy: { logicalName: 'jdp_fancy', attributeType: 'String' },
      },
    },
    forms: [{ id: 'form-1', name: 'Account mobile', controls: [] }],
  }],
  controls: [{
    entity: 'account',
    formId: 'form-1',
    field: 'name',
    configuredImplementation: 'standard',
    routeDetails: { route: 'standard-control-helper' },
  }, {
    entity: 'account',
    formId: 'form-1',
    field: 'jdp_fancy',
    configuredImplementation: 'Contoso.Controls.FancyText',
    routeDetails: {
      route: 'customcontrol-helper',
      custom: { namespace: 'Contoso.Controls', constructor: 'FancyText' },
    },
  }, {
    entity: 'account',
    formId: 'form-1',
    controlName: 'ContactGrid',
    field: null,
    configuredImplementation: 'Contoso.Controls.DataTable',
    route: 'customsubgrid-helper',
    routeDetails: {
      route: 'customsubgrid-helper',
      category: 'customsubgrid',
      custom: { namespace: 'Contoso.Controls', constructor: 'DataTable' },
    },
  }],
  tracker: { controls: 3 },
};

let loadedManifest = null;
const catalog = new AppMetadataCatalog({
  page: {},
  loader: async () => rawCatalog,
  onLoaded: async (manifest) => {
    loadedManifest = manifest;
  },
});

let current = {
  ok: true,
  entity: 'account',
  id: 'account-1',
  formId: 'form-1',
};
const routed = [];
const formRouter = {
  async forField(field, options) {
    routed.push({ field, options });
    return {
      ok: true,
      route: field === 'jdp_fancy' ? 'fancy-text' : 'text-control',
      handler: {
        read: async () => ({ ok: true, field }),
        setValue: async (value) => ({ ok: true, field, value }),
        setFancyText: async (value) => ({ ok: true, field, value }),
      },
    };
  },
};
const formComponentRouter = {
  byId(id) {
    return {
      field: async (field) => ({
        read: async () => ({ ok: true, id, field }),
      }),
      fields: new Proxy(Object.create(null), {
        get: (_target, field) => ({
          click: async () => ({ ok: true, id, field }),
        }),
      }),
    };
  },
};
const datasetRouter = {
  async forControl(controlName) {
    if (controlName !== 'ContactGrid') {
      return {
        ok: false,
        reason: 'dataset-control-unavailable',
        evidence: { available: [{ controlName: 'ContactGrid' }] },
      };
    }
    return {
      ok: true,
      route: 'customsubgrid-helper',
      evidence: {
        control: {
          controlName,
          configuredImplementation: 'Contoso.Controls.DataTable',
        },
      },
      handler: {
        readRows: async () => [{ id: 'contact-1' }],
        selectRow: async (id) => ({ ok: true, id }),
      },
    };
  },
};

const testkit = new FsmTestkit({
  device: { platform: 'android' },
  browser: {},
  context: {},
  page: {},
  metadataCatalog: catalog,
  form: { context: async () => current },
  controls: { save: async () => ({ ok: true }) },
  controlRouter: formRouter,
  formComponentRouter,
  datasetRouter,
});

const manifest = await testkit.loadMetadata();
assert.equal(loadedManifest, manifest);
assert.deepEqual(manifest.tableNames, ['account']);
assert.equal((await testkit.table('account').metadata()).logicalName, 'account');

const account = await testkit.tables.account.open({ id: 'account-1' });
assert.equal(account.logicalName, 'account');
assert.equal(account.id, 'account-1');

const nameHandler = await account.fields.name;
assert.deepEqual(await nameHandler.read(), { ok: true, field: 'name' });
assert.deepEqual(
  await account.fields.name.setValue('Contoso'),
  { ok: true, field: 'name', value: 'Contoso' },
);
assert.deepEqual(
  await account.fields.jdp_fancy.setFancyText('ABC'),
  { ok: true, field: 'jdp_fancy', value: 'ABC' },
);
await assert.rejects(
  () => account.fields.jdp_fancy.insertToken('Technician name'),
  /Available methods:[\s\S]*setFancyText[\s\S]*setValue/,
);
assert.equal(
  routed.at(-1).options.control.implementation,
  'Contoso.Controls.FancyText',
);
assert.deepEqual(await account.save(), { ok: true });
assert.deepEqual(
  await account.formComponents.byId('account_component_1').fields.name.click(),
  { ok: true, id: 'account_component_1', field: 'name' },
);
assert.deepEqual(
  await account.formComponents.account_component_1.fields.name.click(),
  { ok: true, id: 'account_component_1', field: 'name' },
);
assert.deepEqual(
  await account.datasets.ContactGrid.readRows(),
  [{ id: 'contact-1' }],
);
assert.deepEqual(
  await account.datasets.byId('ContactGrid').selectRow('contact-1'),
  { ok: true, id: 'contact-1' },
);
await assert.rejects(
  () => account.datasets.MissingGrid.readRows(),
  /Available dataset controls:[\s\S]*ContactGrid/,
);

testkit.registerRecordNavigator({
  async open({ table, id }) {
    current = { ok: true, entity: table, id, formId: 'form-1' };
    return { ok: true };
  },
});
current = { ok: false };
const navigated = await testkit.tables.account.open({ id: 'account-2' });
assert.equal(navigated.id, 'account-2');

await assert.rejects(
  () => testkit.tables.contact.metadata(),
  /not present in the connected app metadata catalog/,
);
await assert.rejects(
  () => navigated.field('missing_field'),
  /not present in the account app metadata/,
);

console.log('dynamic-app-model unit checks passed');
