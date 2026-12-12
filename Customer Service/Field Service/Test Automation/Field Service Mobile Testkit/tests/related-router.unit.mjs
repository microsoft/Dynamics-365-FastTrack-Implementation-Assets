import assert from 'node:assert/strict';
import {
  RelatedRouter,
  selectRelatedChoice,
} from '../src/lib/index.mjs';

const inventory = {
  ok: true,
  form: {
    entity: 'account',
    id: 'account-1',
    formId: 'form-1',
  },
  relatedTab: {
    dataId: 'tablist-tab_related-guid',
    aria: 'Related',
  },
  selectedTab: {
    dataId: 'tablist-summary',
    aria: 'Summary',
  },
  choices: [{
    id: 'navContacts',
    dataId: 'form-tab-relatedEntity-navContacts',
    label: 'Contacts',
    group: 'Related - Common',
  }, {
    id: 'navWorkOrders',
    dataId: 'form-tab-relatedEntity-navWorkOrders',
    label: 'Work Orders',
    group: 'Related - Common',
  }],
};

assert.equal(selectRelatedChoice(inventory, 'Contacts').choice.id, 'navContacts');
assert.equal(selectRelatedChoice(inventory, { id: 'navWorkOrders' }).choice.label, 'Work Orders');
assert.equal(selectRelatedChoice(inventory, 'Missing').reason, 'related-choice-not-found');
assert.equal(selectRelatedChoice(inventory).reason, 'related-choice-target-required');

const calls = [];
const listHandler = {
  inventory: async () => ({ ok: true, rows: [] }),
};
const router = new RelatedRouter({
  page: {
    evaluate: async () => ({ ok: true, tab: { dataId: 'tablist-summary' } }),
  },
  listRouter: {
    route: async (options) => {
      calls.push(options);
      return {
        ok: true,
        route: 'readonly-grid-control',
        family: 'MscrmControls.Grid.ReadOnlyGrid',
        table: options.table,
        evidence: {},
        registration: { id: 'list.readonly' },
        handler: listHandler,
      };
    },
  },
  surfaceReader: async () => inventory,
  menuOpener: async () => ({ ok: true }),
  choiceOpener: async (_page, choice) => ({
    ok: true,
    choice,
    scope: { dataId: 'dataSetRoot_13', lpId: null },
  }),
});

const routed = await router.open('Contacts', { table: 'contact' });
assert.equal(routed.ok, true);
assert.equal(routed.route, 'readonly-grid-control');
assert.equal(routed.choice.id, 'navContacts');
assert.deepEqual(calls[0], {
  table: 'contact',
  source: 'related',
  scope: { dataId: 'dataSetRoot_13', lpId: null },
});
assert.deepEqual(await routed.handler.inventory(), { ok: true, rows: [] });
assert.equal(routed.handler.related.parent.id, 'account-1');
assert.equal((await routed.handler.close()).ok, true);

const unavailable = await new RelatedRouter({
  page: {},
  surfaceReader: async () => ({
    ok: true,
    form: inventory.form,
    relatedTab: null,
    choices: [],
  }),
}).inventory();
assert.equal(unavailable.ok, false);
assert.equal(unavailable.reason, 'related-tab-unavailable');

console.log('related-router unit checks passed');
