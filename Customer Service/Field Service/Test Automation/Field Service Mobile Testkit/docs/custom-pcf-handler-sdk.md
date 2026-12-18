# Custom PCF handler support

**Status:** Required product capability  
**Goal:** Let a customer test team add repeatable Playwright coverage for its own PCF controls without changing the testkit.

**Implementation status:** Complete. Field and dataset SDKs, runtime
registration, deterministic scaffolding, actionable diagnostics, PCF Workbench
validation, and focused real-device acceptance are available.

## Keep the model simple

Custom PCF support needs four things:

1. A customer-owned handler file.
2. One registration entry that matches the PCF namespace and constructor.
3. Normal Playwright tests covering every capability the customer cares about.
4. The same reports, screenshots, traces, cleanup, and real-device execution as built-in handlers.

The testkit should provide the handler contract and examples. It should not attempt to create a separate plugin platform, marketplace, packaging system, or AI runtime.

## Customer test syntax

For normal field behavior:

```js
const booking = await fsm.tables.bookableresourcebooking.open({
  id: fixtures.bookingId,
});

await booking.fields.description.setValue('ABC');
await booking.save();
```

If `description` uses a customer PCF with unique behavior:

```js
await booking.fields.description.setFancyText('ABC');
```

The recommended syntax is therefore:

```js
await booking.fields.description.setFancyText('ABC');
```

rather than:

```js
await bookableresourcebooking.attribute['description'].setFancyText('ABC');
```

`booking` represents the open record and `fields.description` represents the rendered form field. The router determines which control is configured for that field.

For dataset or subgrid PCFs:

```js
const incidents = await booking.datasets.FsWorkOrderIncidentsGrid;

const rows = await incidents.readRows();
await incidents.selectRow(rows[0].id);
await incidents.filter(0, rows[0].cells[0]);
await incidents.sort('Name');
await incidents.openRow(rows[0].id);
```

`booking.datasets.byId('FsWorkOrderIncidentsGrid')` is the equivalent explicit
lookup. Dataset handlers receive a locator scoped to that dataset root, so
selectors cannot accidentally match another grid on the form.

## Portable and PCF-specific methods

Where possible, the handler implements standard methods:

```js
await booking.fields.description.read();
await booking.fields.description.setValue('ABC');
await booking.fields.description.clear();
```

It may also add methods unique to the PCF:

```js
await booking.fields.description.setFancyText('ABC');
await booking.fields.description.insertToken('Technician name');
```

Use `setValue` when the requirement is simply to update the field. That test can continue working if the maker switches between compatible standard and custom text controls.

Use `setFancyText` when the test intentionally validates a capability unique to the custom PCF.

## Minimal handler contract

Customer handlers use the same base classes and result rules as built-in controls:

```js
import {
  TextFieldHandler,
  defineFieldControlAdapter,
} from '@field-service-mobile/playwright-testkit/adapter-sdk';

class FancyTextHandler extends TextFieldHandler {
  async read() {
    return this.root.getByRole('textbox').inputValue();
  }

  async setValue(value) {
    return this.setFancyText(value);
  }

  async setFancyText(value) {
    const input = this.root.getByRole('textbox');

    await input.fill(value);
    await input.blur();
    await this.expectValue(value);

    return { ok: true, value };
  }

  async clear() {
    return this.setValue('');
  }
}

export default defineFieldControlAdapter({
  id: 'contoso.fancy-text',
  match: {
    namespace: 'Contoso.Controls',
    constructor: 'FancyTextInput',
  },
  createHandler(context) {
    return new FancyTextHandler(context);
  },
});
```

The framework provides:

- a locator scoped to the rendered field/control root;
- field, table, form, and configured-control metadata;
- standard waits and touch helpers;
- screenshot/report attachment helpers;
- cleanup and dirty-form support.

The customer owns:

- selectors inside its PCF;
- PCF-specific actions;
- readback and assertions;
- the list of capabilities that must be covered.

Handlers must perform visible UI interactions. They must not update Dataverse or Client API state as a fallback for failed UI interaction.

Dataset handlers extend `DatasetControlHandler` and commonly implement
`readRows`, `selectRow`, `clearSelection`, `filter`, `sort`, `nextPage`, and
`openRow`. They may expose any additional capability specific to the PCF.

## Registration

Customer adapters remain in the customer test repository:

```text
tests/
├── adapters/
│   └── contoso-fancy-text.adapter.mjs
└── custom-controls/
    └── contoso-fancy-text.spec.mjs
```

Register the adapter once in the ignored local registration file:

```js
import fancyText from '../tests/adapters/contoso-fancy-text.adapter.mjs';

export const controlAdapters = [fancyText];
export default controlAdapters;
```

Save this as `config/control-adapters.local.mjs`, or point
`FSM_CONTROL_ADAPTERS` at another registration module. The runtime fixture loads
the registrations before constructing the form router and keeps them when the
FSM WebView is reacquired.

The router matches the PCF namespace and constructor. The same handler is then used on every field where that PCF is configured.

An adapter can optionally constrain itself to particular tables or fields, but that is not the default.

Built-in and customer controls use the same `HandlerRegistry.resolve()` path. A customer adapter is not a fallback or special mode; it is another handler registration matched against the same metadata/runtime descriptor and governed by the same result, evidence, and cleanup contracts.

## Repeatable capability tests

Each custom PCF gets a normal Playwright test file:

```js
import { test, expect } from '../fixtures.mjs';

test.describe('Contoso Fancy Text PCF', () => {
  test('sets and clears text', async ({ fsm, fixtures }) => {
    const booking = await fsm.tables.bookableresourcebooking.open({
      id: fixtures.bookingId,
    });

    const description = await booking.field('description');

    await description.setValue('ABC');
    await expect(description).toHaveValue('ABC');

    await description.clear();
    await expect(description).toHaveValue('');
  });

  test('supports fancy text behavior', async ({ fsm, fixtures }) => {
    const booking = await fsm.tables.bookableresourcebooking.open({
      id: fixtures.bookingId,
    });

    await booking.fields.description.setFancyText('ABC');
    await expect(booking.fields.description).toHaveValue('ABC');
  });
});
```

The supplied template should prompt the customer to cover:

- read;
- create/change value;
- clear/reset;
- enabled and disabled states;
- validation and invalid input;
- every button, menu, picker, option, or gesture exposed by the control;
- offline behavior where the control is expected to work offline;
- save and persistence;
- cleanup and recovery;
- phone and tablet layouts where applicable.

This is the repeatable definition of the PCF's supported test surface. It is visible in ordinary Playwright reports and can run in CI like any other test.

## Manual and AI-assisted creation

Manual creation is always supported: copy the adapter and test templates, then implement the control actions.

AI can help generate the same two files using:

- `ControlManifest.Input.xml`;
- customer-approved PCF source;
- the rendered control root and accessibility tree;
- a short description or demonstration of each capability;
- existing adapter examples.

AI is an authoring aid, not a separate runtime requirement. The generated handler must still be reviewed and pass the same Playwright tests on the real mobile app.

A deterministic command creates the initial files without requiring an AI
agent:

```powershell
npm run pcf:adapter:create -- Contoso.Controls.FancyTextInput `
  --table bookableresourcebooking `
  --field description
```

It creates:

- `tests/adapters/fancy-text-input.adapter.mjs`;
- `tests/custom-controls/fancy-text-input.spec.mjs`;
- or updates `config/control-adapters.local.mjs` when it has the supported
  exported-array shape.

The generator can also select a control from a captured mobile-control catalog:

```powershell
npm run pcf:adapter:create -- `
  --catalog local-artifacts/app-metadata-catalog.json `
  --table bookableresourcebooking `
  --field description
```

If multiple custom controls match, it lists the candidates and requires an
implementation, table, or field constraint rather than guessing.

Catalog discovery selects the text template for String/Memo controls. It also
selects the rating template for an Integer control whose deployed identity is
rating-shaped, such as `jdp_Sample.StarRating`. Customers can choose the same
template explicitly:

```powershell
npm run pcf:adapter:create -- jdp_Sample.StarRating `
  --table bookableresourcebooking `
  --field jdp_m5starrating `
  --template rating
```

For a dataset discovered from the catalog:

```powershell
npm run pcf:adapter:create -- `
  --catalog local-artifacts/app-metadata-catalog.json `
  --table msdyn_workorder `
  --control FsWorkOrderIncidentsGrid `
  --template dataset
```

This generates a customer-owned dataset adapter and focused capability spec,
then registers the adapter through the same local registration module.

The rating template uses the accessible slider contract (`role="slider"`,
`data-value`, `aria-valuemax`) and visible `data-testid="star-N"` actions. The
deployed implementation identity includes the publisher prefix, so the adapter
matches `jdp_Sample.StarRating`, not only the source-manifest namespace
`Sample.StarRating`.

Unsupported numeric, choice, and lookup field controls are still rejected
rather than receiving a misleading textbox or rating test. Copilot is optional
and can refine a generated scaffold using the manifest, approved source,
accessibility tree, and PCF-specific capability description. No AI agent is
required at runtime.

## Validation

Use two practical layers:

1. **PCF development validation:** When the PCF itself changes, validate it in PCF Workbench across relevant device, data, and network scenarios.
2. **Testkit acceptance:** Run the registered handler against the deployed PCF on the real Power Apps Mobile or Field Service Mobile form.

The deployed Star Rating exemplar runs with:

```powershell
npm run test:m5:star-rating
```

The deployed DataTable dataset exemplar runs with:

```powershell
npm run test:m5:data-table
```

When a navigation is expected to encounter the mobile dirty-form flow, assert
and resolve both stages explicitly:

```js
await grid.openRow(row.id);
await fsm.expectAndDiscardUnsavedChanges();
```

The helper requires the native **Unsaved changes** prompt, chooses **Discard
changes**, and then confirms **Leave this page?** when the WebView presents the
second prompt. The test fails if the expected dialog does not appear or cannot
be cleared.

After publishing a new field or form binding, use the mobile **Check for
updates** action before acceptance so the offline client receives the updated
form schema.

The live-mobile test is the final authority because it proves metadata discovery, routing, rendered UI interaction, form behavior, save/upsync, and evidence capture together.

No dedicated Workbench-to-testkit bridge is required for the first version.

## Failure behavior

When an adapter is missing, a custom PCF is not silently driven through the
generic handler for its Dataverse attribute type:

```text
Field bookableresourcebooking.description uses:
  Contoso.Controls.FancyTextInput

No test handler is registered.

Create:
  tests/adapters/contoso-fancy-text.adapter.mjs
```

When a custom method is missing:

```text
FancyTextHandler does not support "insertToken".

Available methods:
  read
  setValue
  clear
  setFancyText
```

## M5 acceptance

M5 is complete when:

1. A customer can add one handler and one Playwright capability spec without changing core testkit code.
2. One adapter is automatically selected everywhere its PCF is configured.
3. The handler can implement standard methods and add PCF-specific methods.
4. Tests use readable syntax such as:

```js
await booking.fields.description.setValue('ABC');
await booking.fields.description.setFancyText('ABC');
```

5. The customer can cover every supported control capability in normal repeatable Playwright tests.
6. Missing adapters and methods produce actionable errors.
7. The tests run on the real mobile app and produce standard Playwright evidence.
8. The same adapter/test templates can be authored manually or with Copilot assistance.
9. Dataset row navigation can explicitly expect and clear the mobile
   unsaved-change prompts without blocking the test run.

## Deferred unless customers need them

The following are not required for the first M5 delivery:

- public adapter marketplace;
- separate npm packaging for adapters;
- complex semantic-version negotiation;
- automatic generated field-to-handler TypeScript models;
- a dedicated PCF Workbench adapter bridge;
- fully autonomous AI handler generation.

These can be added later only when real customer usage demonstrates the need.
