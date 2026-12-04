import assert from 'node:assert/strict';
import {
  FormComponentHandler,
  FormComponentListHandler,
  FormComponentRouter,
  selectFormComponentSurface,
} from '../src/lib/index.mjs';

const inventory = {
  ok: true,
  title: 'Booking',
  form: {
    entity: 'bookableresourcebooking',
    id: 'booking-1',
    formId: 'form-1',
  },
  surfaces: [
    {
      id: 'form-component-control:workorder',
      route: 'form-component-control',
      family: 'MscrmControls.ModelForm.ModelFormControl',
      name: 'workorder',
      label: 'Work Order',
    },
    {
      id: 'form-component-powerapps-grid:incidents',
      route: 'form-component-powerapps-grid',
      family: 'Microsoft.PowerApps.PowerAppsOneGrid',
      name: 'incidents',
      label: 'Incidents',
      dom: {
        dataId: 'dataSetRoot_FsWorkOrderIncidentsGrid',
        lpId: null,
      },
    },
  ],
};

assert.equal(selectFormComponentSurface(inventory, { name: 'workorder' }).surface.label, 'Work Order');
assert.equal(selectFormComponentSurface(inventory, 'Incidents').surface.name, 'incidents');
assert.equal(selectFormComponentSurface(inventory).reason, 'form-component-surface-target-required');
assert.equal(selectFormComponentSurface(inventory, { route: 'missing' }).reason, 'form-component-surface-not-found');
assert.equal(selectFormComponentSurface({
  ok: true,
  surfaces: [{
    id: 'configured-only',
    route: 'form-component-control',
    family: 'formcomponent',
    name: 'hidden',
    label: 'Hidden',
    routable: false,
  }],
}, { name: 'hidden' }).reason, 'form-component-surface-unavailable');

const calls = [];
const formRouter = {
  forField: async (field, options) => {
    calls.push({ type: 'field', field, options });
    return { ok: true, field };
  },
};
const listRouter = {
  route: async (options) => {
    calls.push({ type: 'list', options });
    return { ok: true, route: 'powerapps-grid-control' };
  },
};
const router = new FormComponentRouter({
  page: {},
  presentation: { platform: 'android', formFactor: 'phone' },
  formRouter,
  listRouter,
  surfaceReader: async () => inventory,
});

for (const [target, Handler] of [
  [{ name: 'workorder' }, FormComponentHandler],
  [{ name: 'incidents' }, FormComponentListHandler],
]) {
  const routed = await router.route({ target });
  assert.equal(routed.ok, true);
  assert.equal(routed.handler instanceof Handler, true);
}

const formComponent = await router.route({ target: { name: 'workorder' } });
assert.equal((await formComponent.handler.field('msdyn_serviceaccount')).ok, true);
assert.equal(calls.at(-1).options.formComponent.formComponentName, 'workorder');
assert.equal(calls.at(-1).options.formComponent.parentFormId, 'form-1');

const relatedList = await router.route({ target: { name: 'incidents' } });
assert.equal((await relatedList.handler.routeList({ table: 'msdyn_workorderincident' })).ok, true);
assert.equal(calls.at(-1).options.source, 'form-component');
assert.deepEqual(calls.at(-1).options.scope, {
  dataId: 'dataSetRoot_FsWorkOrderIncidentsGrid',
  lpId: null,
});

let fallbackCalls = 0;
const fallbackRouter = new FormComponentRouter({
  page: {},
  presentation: { platform: 'android', formFactor: 'phone' },
  formRouter: {
    forField: async (_field, options) => {
      fallbackCalls++;
      return options.formComponent.formComponentName
        ? {
          ok: false,
          detection: { reason: 'form-component-not-found' },
        }
        : {
          ok: true,
          route: 'drawer-lookup-control',
          evidence: {},
        };
    },
  },
  surfaceReader: async () => inventory,
});
const fallbackComponent = await fallbackRouter.route({ target: { name: 'workorder' } });
const fallbackField = await fallbackComponent.handler.field('msdyn_customerasset', {
  formComponent: { quickFormNameMatch: 'Work Order - Service' },
});
assert.equal(fallbackField.ok, true);
assert.equal(fallbackCalls, 2);
assert.equal(fallbackField.evidence.formComponentResolution.runtimeName, 'workorder');

let parentRead = 0;
const parentRouter = new FormComponentRouter({
  page: {
    evaluate: async () => ({ ok: true }),
    waitForTimeout: async () => {},
  },
  surfaceReader: async () => {
    parentRead++;
    return parentRead === 1
      ? { ok: true, form: { entity: 'msdyn_workorder', id: 'child-1' }, surfaces: [] }
      : inventory;
  },
});
const returned = await parentRouter.returnToParent({
  parent: inventory.form,
  maxBacks: 2,
});
assert.equal(returned.ok, true);
assert.equal(returned.backs, 1);

const unavailable = await new FormComponentRouter({
  page: {},
  surfaceReader: async () => ({ ok: true, surfaces: [], form: {} }),
  inventoryTimeoutMs: 0,
}).route();
assert.equal(unavailable.ok, false);
assert.equal(unavailable.reason, 'form-component-unavailable');

let hydrationReads = 0;
const hydrated = await new FormComponentRouter({
  page: { waitForTimeout: async () => {} },
  surfaceReader: async () => {
    hydrationReads++;
    return {
      ...inventory,
      hydrationPending: hydrationReads < 3,
    };
  },
}).inventory();
assert.equal(hydrated.ok, true);
assert.equal(hydrationReads >= 4, true);

console.log('form-component-router unit checks passed');
