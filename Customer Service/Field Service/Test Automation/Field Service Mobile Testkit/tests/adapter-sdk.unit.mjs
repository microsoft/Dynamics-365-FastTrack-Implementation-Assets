import assert from 'node:assert/strict';
import {
  DatasetControlHandler,
  TextFieldHandler,
  createDatasetControlRoot,
  createFieldControlRoot,
  defineDatasetControlAdapter,
  defineFieldControlAdapter,
  loadCustomerControlAdapters,
} from '../src/lib/index.mjs';

const adapter = defineFieldControlAdapter({
  id: 'contoso.fancy-text',
  match: {
    namespace: 'Contoso.Controls',
    constructor: 'FancyTextInput',
  },
  createHandler: (context) => new TextFieldHandler(context),
});

assert.equal(adapter.id, 'contoso.fancy-text');
assert.equal(adapter.priority, 100);
assert.equal(adapter.source, 'customer');
assert.equal(adapter.surface, 'field');
assert.throws(
  () => defineFieldControlAdapter({ id: 'invalid', match: {}, createHandler() {} }),
  /must match implementation or namespace and constructor/,
);

let selector = null;
const root = createFieldControlRoot({
  locator(value) {
    selector = value;
    return { first: () => ({ selector: value }) };
  },
}, 'jdp_fancy');
assert.match(selector, /jdp_fancy-FieldSectionItemContainer/);
assert.equal(root.selector, selector);

const datasetAdapter = defineDatasetControlAdapter({
  id: 'contoso.data-table',
  match: {
    namespace: 'Contoso.Controls',
    constructor: 'DataTable',
  },
  createHandler: (context) => new DatasetControlHandler(context),
});
assert.equal(datasetAdapter.surface, 'dataset');
assert.throws(
  () => defineDatasetControlAdapter({ id: 'invalid', match: {}, createHandler() {} }),
  /must match implementation or namespace and constructor/,
);
const datasetRoot = createDatasetControlRoot({
  locator(value) {
    selector = value;
    return { first: () => ({ selector: value }) };
  },
}, 'IncidentGrid');
assert.match(datasetRoot.selector, /dataSetRoot_IncidentGrid/);

const loaded = await loadCustomerControlAdapters({
  adapterPath: 'config/control-adapters.example.mjs',
});
assert.equal(loaded.ok, true);
assert.equal(loaded.adapters.length, 1);
assert.equal(typeof loaded.adapters[0].createHandler, 'function');
const absent = await loadCustomerControlAdapters({
  adapterPath: 'config/does-not-exist.mjs',
});
assert.equal(absent.ok, true);
assert.deepEqual(absent.adapters, []);

console.log('adapter SDK unit checks passed');
