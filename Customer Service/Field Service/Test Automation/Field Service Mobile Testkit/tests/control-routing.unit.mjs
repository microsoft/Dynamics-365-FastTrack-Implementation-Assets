import assert from 'node:assert/strict';
import { classifyControlRoute, parseCustomControlType, routeForControlType, routeForDomIdentity } from '../src/lib/index.mjs';

const custom = parseCustomControlType('customcontrol:Contoso.Mobile.AssetCard');
assert.deepEqual(custom, {
  kind: 'customcontrol',
  rawName: 'Contoso.Mobile.AssetCard',
  namespace: 'Contoso.Mobile',
  constructor: 'AssetCard',
  isPowerAppsGrid: false,
});

assert.equal(routeForControlType('formcomponent'), 'formcomponent-helper');
assert.equal(routeForControlType('timelinewall'), 'timeline-notes-helper');
assert.equal(routeForControlType('customsubgrid:Contoso.Work.TasksGrid'), 'customsubgrid-helper');
assert.equal(
  routeForControlType('customsubgrid:Microsoft.PowerApps.PowerAppsOneGrid'),
  'powerapps-grid-helper'
);
assert.equal(
  routeForDomIdentity({ family: 'Microsoft.PowerApps.PowerAppsOneGrid' }),
  'powerapps-grid-helper'
);
assert.equal(
  routeForDomIdentity({ family: 'MscrmControls.Grid.ReadOnlyGrid' }),
  'readonly-grid-helper'
);
assert.equal(
  classifyControlRoute({ domIdentity: { family: 'MscrmControls.Grid.ReadOnlyGrid' } }).route,
  'readonly-grid-helper'
);

assert.deepEqual(
  classifyControlRoute({
    clientApiType: 'customcontrol:Contoso.Mobile.AssetCard',
    domIdentity: { controlName: 'contoso_assetcard' },
  }),
  {
    route: 'customcontrol-helper',
    category: 'customcontrol',
    family: 'AssetCard',
    source: 'client-api',
    custom,
  }
);

assert.equal(
  classifyControlRoute({
    attributeType: 'string',
    domIdentity: { dataId: 'msdyn_name.fieldControl-text-box-text' },
  }).category,
  'field'
);
