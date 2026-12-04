import assert from 'node:assert/strict';
import {
  AppMetadataCatalog,
  DatasetControlHandler,
  DatasetControlRouter,
  defineDatasetControlAdapter,
} from '../src/lib/index.mjs';

class DataTableHandler extends DatasetControlHandler {
  async readRows() {
    return [{ id: 'row-1', name: 'Inspection' }];
  }
}

const rawCatalog = {
  ok: true,
  entityResults: [{
    entity: 'msdyn_workorder',
    metadata: { ok: true, attributes: {} },
    forms: [{ id: 'form-1', name: 'Work Order', controls: [] }],
  }],
  controls: [{
    entity: 'msdyn_workorder',
    formId: 'form-1',
    formName: 'Work Order',
    controlName: 'IncidentGrid',
    field: null,
    configuredImplementation: 'jdp_lsp.DataTable',
    route: 'customsubgrid-helper',
    routeDetails: {
      route: 'customsubgrid-helper',
      category: 'customsubgrid',
      custom: {
        namespace: 'jdp_lsp',
        constructor: 'DataTable',
      },
    },
  }],
};

const catalog = new AppMetadataCatalog({
  page: {},
  loader: async () => rawCatalog,
});
const selectors = [];
const page = {
  locator(selector) {
    selectors.push(selector);
    return { first: () => ({ selector }) };
  },
};
const adapter = defineDatasetControlAdapter({
  id: 'jdp.data-table',
  match: {
    namespace: 'jdp_lsp',
    constructor: 'DataTable',
  },
  createHandler: (context) => new DataTableHandler(context),
});
const router = new DatasetControlRouter({
  page,
  device: { platform: 'android' },
  presentation: { platform: 'android', formFactor: 'phone' },
  metadataCatalog: catalog,
  form: {
    context: async () => ({
      ok: true,
      entity: 'msdyn_workorder',
      id: 'work-order-1',
      formId: 'form-1',
    }),
  },
  customerAdapters: [adapter],
});

const routed = await router.forControl('incidentgrid');
assert.equal(routed.ok, true);
assert.equal(routed.registration.id, 'jdp.data-table');
assert.equal(routed.handler instanceof DataTableHandler, true);
assert.deepEqual(await routed.handler.readRows(), [{ id: 'row-1', name: 'Inspection' }]);
assert.match(selectors[0], /dataSetRoot_IncidentGrid/);

const unavailable = await router.forControl('missing-grid');
assert.equal(unavailable.ok, false);
assert.equal(unavailable.reason, 'dataset-control-unavailable');
assert.deepEqual(unavailable.evidence.available.map((item) => item.controlName), ['IncidentGrid']);

router.form.context = async () => ({
  ok: true,
  entity: 'bookableresourcebooking',
  id: 'booking-1',
  formId: 'booking-form-1',
});
const nested = await router.forControl('IncidentGrid');
assert.equal(nested.ok, true);
assert.equal(nested.handler.controlName, 'IncidentGrid');

const missingAdapter = await new DatasetControlRouter({
  page,
  metadataCatalog: catalog,
  form: router.form,
}).forControl('IncidentGrid');
assert.equal(missingAdapter.ok, false);
assert.equal(missingAdapter.reason, 'handler-not-registered');

console.log('dataset-control-router unit checks passed');
