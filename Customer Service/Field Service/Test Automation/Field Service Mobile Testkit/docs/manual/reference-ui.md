# UI developer reference

This reference describes the current implementation for the approved R04–R12 topics. The supported first run uses an existing synced booking without creating or changing business data. The broader editing, command, adapter-routing, and business-journey contracts below are implemented advanced surfaces, not an expansion of that first-run support boundary. Retained API-based navigation and experiment hooks are identified explicitly. Unit checks and acceptance specs cited below describe intended contracts, not a passing result against your app, device, language, or current dependency versions.

Examples assume the shared Playwright `fsm` fixture unless stated otherwise; standalone helper names refer to imports from the public `src\lib\index.mjs` entry point. Names in angle brackets are neutral placeholders to replace with discovered identities. Check `ok` on action/router results; some readers return raw arrays, booleans, or objects instead. A successful click is not independent proof of persistence. Use dedicated disposable business records, register cleanup before writes, and verify restoration separately. Hidden model/API writes described here are arrangement or oracle operations, not substitutes for the rendered UI action under test.

## ref-runtime | `FsmTestkit` runtime

Source modules: `src\lib\core\fsm-testkit.mjs`, `src\lib\discovery\app-metadata-catalog.mjs`, `tests\fsm-testkit.unit.mjs`, `tests\fixtures.mjs`

`FsmTestkit` groups existing runtime dependencies; constructing it does not connect a device or create every router. Capabilities depend on the objects supplied by the fixture.

The supported first run uses an existing synced booking without business-data changes. Implemented editing, adapter-routing, and business-journey surfaces in this reference are advanced functionality, not additional first-run support commitments. Validate the selected scenario against your app, device, and current dependencies.

### Contract

The constructor accepts `device`, `browser`, `context`, optional `metadataCatalog`, and runtime bindings such as `page`, `form`, and `controlRouter`. `bindRuntime(runtime)` assigns supplied bindings, binds metadata to a new page, registers supplied routers, and returns the testkit. Recognized router names include `form`, `formComponents`, `datasets`, `list`, `commands`, `chrome`, `sync`, `dialogs`, and `related`. `registerRouter(name, router)` requires a nonempty string and object; `getRouter(name)` throws when absent. `loadMetadata(options)` and `discovery.load(options)` return the catalog manifest; `{ refresh: true }` bypasses its cached manifest.

### Example

```js
const manifest = await fsm.loadMetadata();
const formRouter = fsm.getRouter('form');
```

### Effects and recovery

`bindRuntime({ page })` alone does not rebind every previously constructed page-dependent helper. After SPA replacement use the fixture's `fsm.reacquire()` rather than retaining a destructured old `page`. Router registration is replacement by name, not capability validation. See [Tables and records](#ref-dynamic-model).

## ref-dynamic-model | Tables and records

Source modules: `src\lib\core\dynamic-app-model.mjs`, `src\lib\discovery\app-metadata-catalog.mjs`, `tests\dynamic-app-model.unit.mjs`

The dynamic model resolves logical names against the connected app's metadata and routes controls on the current form. It is not a generic Dataverse CRUD client.

### Contract

`fsm.table(name)` and `fsm.tables.<logicalName>` create `DynamicTable` objects. `metadata()` loads and returns table metadata or throws if the table is absent. `current()` requires matching form context. `open({ id })` first loads metadata, accepts the matching current form, otherwise invokes the registered navigator and verifies resulting entity/ID. It throws for missing navigation, failed navigation, or wrong context.

`DynamicRecord.field(name)` verifies current identity, resolves metadata for the active form, and returns a handler augmented with `metadata`, `routing`, and `record`. `fields.<name>` supports awaiting the handler or forwarding methods lazily. Unsupported forwarded methods throw with available method names. `dataset(name)` and `datasets.byId(name)` are analogous. `save()` invokes rendered `controls.save()`, not `FsmForm.save()`.

### Example

```js
const record = await fsm.tables.account.current();
const readback = await record.fields.name.read();
```

### Effects and recovery

Logical-name proxies are not metadata existence checks until resolved. Records become invalid after navigation to another identity. Booking opens still require a rendered booking route; the dynamic wrapper does not make a legacy navigator UI-driven. See [Record navigation](#ref-record-navigation).

## ref-form-api | Form facade

Source modules: `src\lib\core\fsm-form.mjs`, `tests\dynamic-app-model.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

`FsmForm(channel)` is the transport-independent form oracle and precondition facade. It does not itself delegate field edits to the form-control router.

### Contract

`context()` returns `{ ok, entity, id, formId, formLabel, dirty }` or `{ ok: false }`; IDs are normalized without braces. `structure()` returns tabs, sections, attribute descriptors, and client-control identities. `getAttribute(name)` returns `{ ok, name, type, required, value, formatted }`, with `no-attribute` on absence; choice text is the implemented formatted-value case.

`openTab(nameOrLabel)` matches case-insensitively and uses rendered tab selection, with client tab expansion. `unavailableRecord()` returns a presence snapshot; `assertRecordAvailable()` throws when detected. `notifications()` returns `{ form, fields, reportedCount }`, expanding a collapsed notification wrapper. `hasNotification(...)` returns a boolean. `setAttribute`/`setAttributes` write the Xrm model and fire onchange. `save(timeoutMs = 60000)` calls Xrm data save and returns `{ ok, ms, error? }`.

### Effects and recovery

Model setters and `form.save()` are hidden writes, not UI acceptance actions. Use [Field routing](#ref-control-routing) and [Form command bar](#ref-command-form) for those actions. Read-only oracles may still expand or scroll presentation surfaces. Restore/discard unsaved edits after arrangement.

## ref-field-api | Field and control facades

Source modules: `src\lib\core\fsm-field.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-time-entry-create.spec.mjs`

`FsmField` is a compatibility setter over routed handlers; `FsmControls` contains rendered interaction primitives. Neither facade guarantees that every field supports an identical editing contract.

### Contract

`new FsmField({ controls, native, form, customerAdapters })` constructs its own `FormControlRouter`. `set(field, value)` routes, returns routing failure unchanged, and calls the handler's `set`. If no `set` exists it returns `handler-does-not-support-set`; this matters for choice and lookup handlers that expose different methods.

`FsmControls(page, channel, { thinkMs })` provides `hydrateField`, `focusField`, `typeText`, `pickOption`, lookup-specific helpers, visible buttons, back actions, and rendered `save`/`discard`. `typeText(field, text, opts)` defaults to Enter commit; `commit: 'tab'` blurs with Tab. Focus mismatch is a failure, not permission to type into an unrelated input.

### Example

```js
const routed = await fsm.controlRouter.forField('<field-logical-name>');
if (!routed.ok) throw new Error(routed.reason);
const before = await routed.handler.read();
```

### Effects and recovery

The field's tab must be active and control rendered. Prefer the actual routed handler's methods to broad compatibility assumptions. See [Field handler base contract](#ref-field-base).

## ref-booking-page | Booking page facade

Source modules: `src\lib\core\fsm-booking-page.mjs`, `src\lib\core\playwright-eval-channel.mjs`, `src\lib\core\cdp-eval-channel.mjs`, `tests\fsm-booking-page.unit.mjs`

`FsmBookingPage` is a lower-level booking and sync helper shared by Playwright and raw-CDP paths. Its dependency is an eval-channel contract, not a Playwright `Page` constructor argument.

### Contract

Construct with `channel` and optional `{ nativeDialogAdapter, backAction }`. Channel-backed methods use `eval`, `waitFor`, and `click`. `waitForHome(30000)`, `ensureHome({ maxBacks: 5, perTryMs: 8000 })`, and `backToHome(...)` return readiness/recovery results. Ambiguous back transport failures stop recovery rather than repeating unknown actions.

`openBookingById(id, timeoutMs = 45000)` delegates to `openBookingFromListById`: it opens a rendered booking row and verifies identity. Name/start/date and visible-row helpers support narrower selection. `waitForBookingFullyReady` defaults to three stable probes and a 1500 ms settle. Offline-record waits prove hydration; connectivity alone does not. Sync-drawer helpers are implemented separately from general field handling.

### Effects and recovery

`dirtyBenignField`, OnSave-delay injection/clearing, and channel-backed save are experiment/precondition facilities, not normal UI authoring. Prefer [Booking journey handler](#ref-booking-journey) for scenarios. Reacquire fixture bindings after page replacement and resolve dirty-form prompts.

## ref-human-interaction | Human-interaction helpers

Source modules: `src\lib\core\human-interaction.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\human-interaction.unit.mjs`, `tools\check-test-framework-boundaries.mjs`

Human-interaction helpers pace and target real rendered actions. They do not simulate business logic, guarantee accessibility, or replace state-based readiness checks.

### Contract

`humanThinkMs(value = process.env.FSM_HUMAN_THINK_MS)` returns 250 ms for absent/invalid values, rounds numeric input, and clamps to 0–2000 ms. `waitForHumanThinkTime(page, thinkMs)` returns without waiting for nonpositive values, otherwise uses `page.waitForTimeout` or a timer.

`FsmControls.tapCoordinates(x, y)`, visible-button helpers, `tapBackButton()`, and `longPressBackButton(durationMs = 1000)` encapsulate input transport. Coordinates should come from the currently rendered control, not a hard-coded screen location. Control roots, identity readback, and focus checks remain essential when the keyboard or overlays shift layout.

### Example

```js
const tapped = await fsm.controls.tapVisibleButton('<visible-button-selector>');
if (!tapped.ok) throw new Error(tapped.reason);
```

### Effects and recovery

Touch/click can open native pickers, dirty a form, or replace a WebView. Tests must use framework interaction seams rather than issuing raw input protocol commands. A fixed think delay is pacing only; assert resulting context/value independently. See [Dialogs](#ref-dialogs).

## ref-record-navigation | Record navigation

Source modules: `src\lib\core\record-navigation.mjs`, `src\lib\core\fsm-testkit.mjs`, `src\lib\core\fsm-booking-page.mjs`, `tests\record-navigation.unit.mjs`

Record navigation normalizes targets and records attempts. Important boundary: the current generic navigator's default implementation still uses Xrm navigation fallbacks; its existence does not establish a rendered route.

### Contract

`createRecordNavigator(options)` constructs `RecordNavigator` with page/form and injectable `runNavigation`, dirty-form guard, and context waiter. `open(input, options)`, `openById(entityName, entityId, options)`, `openByLookupFields(...)`, and `openByQuery(...)` return normalized results containing `ok`, `reason`, `route`, entity/table, ID, and `attempts`. Targets accept aliases such as `table`/`entityName` and `id`/`entityId`; default context timeout is 45000 ms.

`fsm.registerRecordNavigator(navigator)` requires `open`. `DynamicTable.open` additionally checks final context and throws on mismatch. The current default runner tries API open then navigation fallback; injected rendered navigation must be supplied when that distinction is material.

### Example

For booking acceptance navigation, use the actual rendered-row implementation:

```js
const opened = await fsm.booking.openBookingById('<booking-id>');
if (!opened.ok) throw new Error(opened.reason || 'Booking did not open');
```

### Effects and recovery

Never use direct Xrm form navigation to stand in for booking-row interaction. Navigation guards can discard edits; capture before-state and restore context deliberately. See [Navigation discovery](#ref-navigation-discovery).

## ref-navigation-discovery | Navigation discovery and readback

Source modules: `src\lib\core\record-navigation.mjs`, `src\lib\handlers\form\oob-field-coverage.mjs`, `tests\record-navigation.unit.mjs`, `tests\oob-field-coverage.unit.mjs`

Discovery finds candidate identities; it does not prove a record is visible, hydrated offline, or openable through the required UI.

### Contract

`discoverRecordNavigationTarget({ page, form, target })` considers explicit identity, matching current context, lookup candidates, and query discovery. `readRecordLookup(form, fields)` reports attempts for absent, empty, or incomplete lookup attributes. `firstLookup(value)` returns the first array item or the supplied scalar/null.

`queryOpenableRecordId(page, entityName, query)` tries offline, default, then online `retrieveMultipleRecords` APIs and selects an identity-bearing row. Inspect `source`: fallback success is not offline proof. `findRenderedLookupTargets(form, controls, candidates, options)` requires structure plus populated named lookup values and rendered evidence; optional/clear-icon requirements filter candidates.

`waitForRecordContext(form, entityName, entityId, timeoutMs)` verifies identity and returns `record-context-timeout` with the last context on failure. OOB helpers include `findOpenableBookingIds` and `confirmOfflineBooking`.

### Effects and recovery

Query-based selection can choose business records outside your intended fixture. Scope candidates and verify offline hydration explicitly before an offline scenario. Empty/ambiguous results are diagnostics, not reasons to mutate arbitrary records. See [Related records](#ref-related).

## ref-related | Related records and menus

Source modules: `src\lib\routers\related-router.mjs`, `src\lib\handlers\related\related-surface.mjs`, `tests\related-router.unit.mjs`

`RelatedRouter` opens the rendered Related menu on a saved parent form and routes the resulting list with its dataset scope.

### Contract

The constructor requires `page`; list routing is required for `open`. `inventory()` reads parent context and selected tab, opens the menu, and returns choices. Thus inventory changes presentation. `open(target, { table = null, source = 'related' })` accepts a normalized exact label string or `{ id, label }`, rejects missing, ambiguous, and absent choices, waits for the selected related tab and dataset root, then delegates to the list router. `route({ target, ...options })` is an alias.

The returned handler preserves list methods and adds `related` parent/choice data plus `close(options)`. Closing verifies parent entity/ID, backs up to three times by default, and restores the original tab.

### Example

```js
const related = await fsm.related.open('<related-label>', {
  table: '<related-table>',
});
if (!related.ok) throw new Error(related.reason);
await related.handler.close();
```

### Effects and recovery

The built-in menu reader relies on English “Related” and known data IDs. Dirty child forms need expected prompt handling; returning to the same parent does not undo saved child changes. See [List routing](#ref-list-routing).

## ref-control-routing | Field routing and handler registry

Source modules: `src\lib\routers\form-control-router.mjs`, `src\lib\routers\control-routing.mjs`, `src\lib\handlers\handler-registry.mjs`, `src\lib\handlers\form\registry.mjs`, `tests\form-control-router.unit.mjs`, `tests\control-routing.unit.mjs`

Routing combines attribute type, lookup family, configured implementation, presentation, and rendered identity. Inventory route classifications and instantiated action handlers are related but not interchangeable.

### Contract

`forField(field, options = {})` reads the attribute, detects lookup family, or maps type to a built-in route. Numeric fields with the rendered duration combobox become duration handlers. `options.control` supplies implementation/custom identity; component routing can provide `options.formComponent`. Success includes `handler`, `route`, `registration`, and evidence; failures include `attribute-unavailable`, `handler-not-registered`, or ambiguous registration.

`HandlerRegistry.register` requires unique `id`, `match`, and `createHandler`. Matches support predicates, route/implementation strings or regular expressions, and descriptor objects. Highest priority wins; equal highest priorities fail rather than picking arbitrarily. Built-ins use priority 0; customer form registrations default to 100. A known custom namespace/constructor must not silently fall back to a built-in handler.

### Effects and recovery

Routing is not proof of editability or visibility. Activate the tab and inspect the actual field root. Unknown PCFs require an existing registered adapter; no generic write-through is implied. See [Built-in control coverage](#ref-control-coverage).

## ref-field-base | Field handler base contract

Source modules: `src\lib\handlers\form\field-control-handler.mjs`, `src\lib\adapters\field-control-sdk.mjs`, `tests\form-control-router.unit.mjs`

`FieldControlHandler` stores dependencies and gives specialized handlers a small common seam. Do not infer a full fluent assertion API from the base class.

### Contract

Construction accepts `page`, `form`, `controls`, `native`, `field`, `attributeType`, `route`, `root`, and `control`. The router supplies a root from `createFieldControlRoot`. `read()` forwards `form.getAttribute(field)` unchanged. `focus()` forwards `controls.focusField(field)`. `setValue(value, options)` calls `this.set(value, options)` or throws if the subclass does not implement `set`.

`setModelForPrecondition(value)` calls the hidden model setter. The base has no universal `clear`, `isEnabled`, `isDisabled`, `waitForValue`, or `expectValue` method. Those names must not be used unless an actual specialized/customer handler implements them. `controlValueChanged(before, after, kind)` compares values by kind; it is not a wait or assertion.

### Example

```js
const route = await fsm.controlRouter.forField('<field-logical-name>');
if (!route.ok) throw new Error(route.reason);
const value = await route.handler.read();
```

### Effects and recovery

A passed root does not mean every legacy built-in uses it internally; some locate by field name. Verify readback and notifications after edits. See [Field and control facades](#ref-field-api).

## ref-field-text | Text controls

Source modules: `src\lib\handlers\form\text-control.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

`TextControlHandler` edits the rendered field with keyboard input and reads the resulting client attribute. It is the built-in string route, not a special handler for arbitrary text PCFs.

### Contract

`set(value, options = {})` converts input with `String(value)`, calls `controls.typeText(field, text, { commit: 'tab', ...options })`, reads the attribute, and returns `{ ok, route, field, action, value }`. `ok` reflects the action, not equality between requested and read-back text. `setValue` is inherited and delegates to `set`. `clear(options)` writes an empty string. Passing `null` does not mean clear: string conversion produces text.

### Example

```js
const route = await fsm.controlRouter.forField('<text-field>');
if (!route.ok) throw new Error(route.reason);
const changed = await route.handler.setValue('Reference input');
if (!changed.ok || changed.value !== 'Reference input') {
  throw new Error('Text readback did not match');
}
```

### Effects and recovery

Tab commit can trigger onchange and business-rule validation. Inspect form/field notifications and discard expected unsaved changes afterward. Saving is a separate business-data write. See [Form facade](#ref-form-api).

## ref-field-memo | Memo controls

Source modules: `src\lib\handlers\form\memo-control.mjs`, `src\lib\handlers\form\text-control.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

`MemoControlHandler` is an unchanged subclass of the text handler. The distinction is routing a `memo` attribute; there is no separate rich-text editor API.

### Contract

Use inherited `read`, `focus`, `set`, `setValue`, and `clear`. Values are stringified before typing. The default Tab commit is important for multiline controls because Enter can be content rather than an edit commit. Explicit options override the default. Results contain action status and the raw attribute value, not an array of lines, rendered HTML, or a normalized document.

### Example

```js
const routed = await fsm.controlRouter.forField('<memo-field>');
if (!routed.ok) throw new Error(routed.reason);
const changed = await routed.handler.setValue('First line\nSecond line');
if (!changed.ok) throw new Error('Memo edit failed');
```

### Effects and recovery

Check exact newline/value behavior using attribute readback for your app. There is no built-in append, formatting-toolbar, attachment, or rich-text validation method on this handler. Text entry may fire business rules and leave dirty state; restore the original value or discard via expected prompts. See [Text controls](#ref-field-text).

## ref-field-number | Number controls

Source modules: `src\lib\handlers\form\number-control.mjs`, `src\lib\core\fsm-native-controls.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

The number handler accepts values convertible by JavaScript `Number` to a finite number and verifies numeric readback after rendered entry.

### Contract

`set(value, options = {})` returns `invalid-number` when `Number(value)` is nonfinite. It types `String(value)` through `controls.typeText`; if readback differs and native text support is available, it tries `native.setNativeText` and reads again. Success is numeric equality within `0.000001`, not merely a successful typing action. Results expose `action`, `nativeFallback`, and `value`. `setValue` delegates to this method.

### Example

```js
const routed = await fsm.controlRouter.forField('<numeric-field>');
if (!routed.ok) throw new Error(routed.reason);
const changed = await routed.handler.setValue(12.5);
if (!changed.ok) throw new Error('Numeric readback did not match');
```

### Effects and recovery

Use actual numbers rather than localized thousands/currency strings. Coercion accepts some surprising inputs, including empty strings; it is not a field-range validator. Read business-rule notifications separately. There is no general numeric `clear()` on this handler. Native fallback changes focus/keyboard state and does not prove server persistence. See [Duration controls](#ref-field-duration).

## ref-field-money | Money controls

Source modules: `src\lib\handlers\form\money-control.mjs`, `src\lib\handlers\form\number-control.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

`MoneyControlHandler` inherits number behavior without overriding it. Currency symbols and display formatting belong to the application's rendered control, not a separate money value object.

### Contract

`set` and inherited `setValue` accept finite number-convertible input, type its string representation, optionally use native text fallback, and compare the resulting attribute numerically. The returned `value` is client-model readback. There is no built-in currency selector, exchange-rate conversion, formatted-display parser, or universal `clear`.

### Example

```js
const route = await fsm.controlRouter.forField('<editable-money-field>');
if (!route.ok) throw new Error(route.reason);
const changed = await route.handler.setValue(25.5);
if (!changed.ok) throw new Error('Money value was not accepted');
```

### Effects and recovery

Calculated, locked, or absent money fields are not safe fixtures simply because money routing exists. The OOB coverage scenario explicitly records when no editable money control is available rather than inventing one. Validate rounding and business limits against the actual app, and use independent readback after any authorized save. See [Number controls](#ref-field-number) and [Built-in control coverage](#ref-control-coverage).

## ref-field-boolean | Boolean controls

Source modules: `src\lib\handlers\form\boolean-control.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

Boolean editing is a rendered toggle followed by client-model verification. It is not implemented with an Xrm setter.

### Contract

`set(value)` coerces the request with `Boolean(value)`, reads the current attribute, and returns an unchanged success when already equal. Otherwise it locates the field container, scrolls it into view, chooses a visible button/switch/checkbox or root, taps the measured center, waits 500 ms, and rereads. Success requires matching boolean readback. `toggle()` reads current state and calls `set` with its negation. `setValue` inherits base delegation.

### Example

```js
const routed = await fsm.controlRouter.forField('<boolean-field>');
if (!routed.ok) throw new Error(routed.reason);
const changed = await routed.handler.setValue(false);
if (!changed.ok) throw new Error('Boolean state did not match');
```

### Effects and recovery

Pass booleans: the string `'false'` is truthy. The handler has no independent enablement assertion and may fail if the root is hidden, disabled, or blocked. Capture before-state and restore explicitly; do not blindly toggle twice after an uncertain first result. See [Field handler base contract](#ref-field-base).

## ref-field-datetime | Date and time controls

Source modules: `src\lib\handlers\form\datetime-control.mjs`, `src\lib\core\fsm-native-controls.mjs`, `tests\form-control-router.unit.mjs`

Date/time handling detects the active rendered mode and uses Android pickers where exposed. A date-time value and its localized display are not interchangeable.

### Contract

`set(value)` accepts `Date` or input accepted by `new Date(value)` and returns `invalid-date` for invalid timestamps. `native.detectMode(field)` must find the field. When date/time parts exist, the handler sets the date, redetects mode if time appeared only afterward, then sets local hours/minutes. It returns date/time action results plus the resulting attribute. Otherwise it types the supplied value string into the standard control. `setValue` delegates to `set`.

### Example

```js
const route = await fsm.controlRouter.forField('<datetime-field>');
if (!route.ok) throw new Error(route.reason);
const changed = await route.handler.setValue(new Date(2027, 0, 15, 9, 30));
if (!changed.ok) throw new Error('Date/time edit failed');
```

### Effects and recovery

The example deliberately requests local device time. ISO strings with offsets can produce different local picker values. Picker-label parsing and locale assumptions need validation on the target device. Success aggregates actions, so compare readback separately. See [Android dialogs](#ref-dialog-native).

## ref-field-duration | Duration controls

Source modules: `src\lib\handlers\form\duration-control.mjs`, `src\lib\routers\form-control-router.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-time-entry-create.spec.mjs`

Duration is numeric minutes even when the rendered control shows hours and minutes. The numeric field routes here only when its duration-combobox identity is rendered.

### Contract

`set(value, options)` converts to a finite nonnegative number, otherwise returns `invalid-duration`. It first tries `selectMinutes(minutes, { currentMinutes })` unless `preferDropdown: false`; failure falls back to formatted text entry with Enter commit. Success additionally requires the attribute to equal rounded requested minutes. `formatDurationMinutes` produces English hour/minute text. `readOptions(targetMinutes, currentMinutes)` reports dropdown options and exact numeric matching, not an arbitrary option setter.

### Example

```js
const route = await fsm.controlRouter.forField('<duration-field>');
if (!route.ok) throw new Error(route.reason);
const changed = await route.handler.setValue(90);
if (!changed.ok) throw new Error('Duration did not become 90 minutes');
```

### Effects and recovery

Dropdown scanning recognizes English hour/minute labels and positive options up to 1440 minutes; text fallback has different limits imposed by the app. Do not pass `'3 hours'` to this handler despite older facade comments. Restore dirty state after probing. See [Number controls](#ref-field-number).

## ref-field-choice | Choice controls

Source modules: `src\lib\handlers\form\choice-control.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

Choice handlers pick rendered options by label matching. They do not expose a metadata option-value assignment API.

### Contract

`select(optionMatch)` calls `controls.pickOption(field, optionMatch)` and returns `{ ok, route, field, action, value }` with raw attribute readback. `setValue(value)` is an alias for selection. There is no `set` method on this class, so the compatibility `fsm.field.set` path is not a universal choice setter.

The lower-level picker accepts strings or regular expressions; it searches visible option/menu/radio surfaces after focus and keyboard expansion attempts. Matching is case-insensitive regular-expression matching. A numeric input is not translated from option value to label.

### Example

```js
const route = await fsm.controlRouter.forField('<choice-field>');
if (!route.ok) throw new Error(route.reason);
const changed = await route.handler.select(/^<option-label>$/i);
if (!changed.ok) throw new Error('Choice selection failed');
```

### Effects and recovery

Escape regex metacharacters in data-derived labels and prefer exact matches. There is no handler `options()` inventory or generic clear assertion. Compare raw option value and `form.getAttribute(...).formatted` independently. See [Multi-select controls](#ref-field-multiselect).

## ref-field-multiselect | Multi-select controls

Source modules: `src\lib\handlers\form\multiselect-control.mjs`, `src\lib\handlers\form\choice-control.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

Multi-select inherits the rendered choice picker. Its array input means sequential option interactions, not replacement of the entire selection set.

### Contract

`setValue(values)` calls `selectMany` for arrays and inherited `select` otherwise. `selectMany(optionMatches)` awaits each selection, reads afterward, and returns all action results with `ok` equal to every action succeeding. It does not diff requested options against selected values, remove omitted selections, or stop at the first failure. An empty array performs no selection; it is not clear-all.

### Example

```js
const route = await fsm.controlRouter.forField('<multi-select-field>');
if (!route.ok) throw new Error(route.reason);
const changed = await route.handler.selectMany([
  /^<first-label>$/i,
  /^<second-label>$/i,
]);
if (!changed.ok) throw new Error('One or more selections failed');
```

### Effects and recovery

Repeated selection may toggle an already-selected item according to the renderer. Assert the resulting value set rather than assuming idempotence. There is no built-in exact-set, clear-all, option-list, or deselect method. OOB coverage can report absence of a suitable editable multiselect. See [Choice controls](#ref-field-choice).

## ref-field-lookup-standard | Standard lookups

Source modules: `src\lib\handlers\form\standard-lookup-control.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\form-control-router.unit.mjs`, `tests\f2-standard-lookup.spec.mjs`

Standard lookup actions operate the rendered popup or inline selected tag. A selected record's identity should be verified separately from its displayed name.

### Contract

`setValue(value, options)` accepts a search string or `{ name }`; null clears. Missing search text throws. `search(searchText, { resultMatch = searchText, commit = true })` opens/searches and selects a rendered result, with inline fallback. `inspect`, `detect`, `open`, `close`, `openNewRecord`, `changeView`, and `probeClickThrough` delegate to control helpers.

`clear({ commit = true, settleDirty = true })` removes a selected tag, optionally applies popup selection, captures blank readback, and normally settles/discards dirty state. This is not a promise that the field remains blank afterward.

### Example

```js
const route = await fsm.controlRouter.forField('<lookup-field>');
if (!route.ok) throw new Error(route.reason);
const surface = await route.handler.inspect();
```

### Effects and recovery

Clear/probe helpers may discard other pending edits. New-record surfaces can navigate away; they are not automatic safe creation. Use disposable fixtures, verify lookup ID/entity, and recover the original context. See [Navigation discovery](#ref-navigation-discovery).

## ref-field-lookup-custom | LookupControl

Source modules: `src\lib\handlers\form\lookup-control.mjs`, `src\lib\handlers\form\standard-lookup-control.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\f2-lookupcontrol.spec.mjs`, `tests\form-control-router.unit.mjs`

`LookupControlHandler` is the routed handler for the detected `LookupControl` family. It currently adds no methods beyond `StandardLookupControlHandler`.

### Contract

The available methods are therefore standard lookup inspection, detection, popup opening/searching, `setValue` by string or `{ name }`, clearing, view changes, new-record opening, click-through probing, and closing. `detect()` is the source of family/configuration evidence; a custom-looking field is not automatically this family. The router returns `lookup-control`, not an arbitrary customer PCF adapter.

### Example

```js
const route = await fsm.controlRouter.forField('<lookup-field>');
if (!route.ok) throw new Error(route.reason);
const detection = await route.handler.detect();
const probe = await route.handler.probeClickThrough();
```

### Effects and recovery

The click-through probe is a diagnostic of rendered behavior and configured restrictions, not a guarantee of allowed navigation. An intentionally disabled record link is not repaired by API navigation. Standard cleanup caveats apply: some helpers settle/discard dirty state and popup actions can replace context. Unknown customer namespace/constructor identities still require a registered adapter. See [Standard lookups](#ref-field-lookup-standard).

## ref-field-lookup-drawer | Drawer lookups

Source modules: `src\lib\handlers\form\drawer-lookup-control.mjs`, `src\lib\core\fsm-controls.mjs`, `tests\f2-drawerlookupcontrol.spec.mjs`, `tests\form-control-router.unit.mjs`

Drawer lookup handling has its own surface contract. It is not a standard lookup with an alternative root selector.

### Contract

The handler exposes `detect`, `open(options)`, `inspect(options)`, `probeFeatures(options)`, `select(resultMatch, options)`, `selectDeep(options)`, `createAndSelect(options)`, and `close()`. Component detection options are retained for nested controls. There is no implemented `set`; inherited base `setValue` therefore throws rather than setting a drawer value.

`select` finds or searches a visible matching row and verifies rendered value text. `selectDeep` defaults to index 100, scrolls, selects, optionally restores `options.original.name`, closes, and discards dirty state. `probeFeatures` can open recent/search/new-record surfaces. `createAndSelect` creates a record and selects it.

### Example

```js
const route = await fsm.controlRouter.forField('<drawer-lookup-field>');
if (!route.ok) throw new Error(route.reason);
const surface = await route.handler.inspect();
await route.handler.close();
```

### Effects and recovery

Feature/deep probes are not passive and can discard edits. Create-and-select uses internal form population/save helpers, so it is not proof of UI-only field creation. Several labels are English-specific. See [Unsaved changes](#ref-dialog-dirty-form).

## ref-control-coverage | Built-in control coverage

Source modules: `src\lib\discovery\control-capability.mjs`, `src\lib\discovery\mobile-control-catalog.mjs`, `src\lib\handlers\form\oob-field-coverage.mjs`, `tests\oob-field-coverage.unit.mjs`, `tests\f2-oob-field-controls.spec.mjs`

Coverage tools distinguish configured control identities, rendered capabilities, and successfully exercised actions. A discovered implementation is not automatically a supported action handler.

### Contract

`readControlCapabilities({ form, controls, native })` combines form structure, native-mode detection, and DOM identity, returning bound/unbound controls and type counts. `focusRepresentativeControls(deps, capabilities, maxPerType = 1)` focuses eligible controls and deliberately skips picker/flyout-opening cases. It returns focused/skipped evidence and notifications.

`exerciseOobFieldControlsOnOpenForm(deps, options)` selects representative editable fields, drives routed actions, and reports covered/missing keys and skips. Core keys are text, memo, number, boolean, datetime, and optionset; money and multiselect are additional coverage. Summary/rendering functions produce reports, not more interactions. Mobile-control catalog functions describe configured app controls and routes.

### Effects and recovery

OOB exercise is mutating and must use safe fixtures with restoration, not arbitrary business records. Missing editable money/multiselect controls remain reported gaps. Focus alone cannot establish value-entry coverage, and catalogs do not authorize unknown PCF actions. Validate concrete handlers on your app and current dependencies. See [Field routing](#ref-control-routing).

## ref-list-routing | List routing and renderer selection

Source modules: `src\lib\routers\list-view-router.mjs`, `src\lib\handlers\list\list-surface.mjs`, `src\lib\handlers\list\registry.mjs`, `tests\list-view-router.unit.mjs`

`ListViewRouter` chooses a handler from the visible renderer, not from a table name alone. It can scope routing to a particular dataset root.

### Contract

`route({ table = null, requestedRenderer = null, scope = null, source = 'runtime', timeoutMs = 30000 })` waits for a stable route and returns a handler plus family/mode/registration/evidence. Implemented handlers cover agenda, booking calendar, Power Apps grid, and read-only grid. `scope` carries DOM identity such as `{ dataId, lpId }`; missing scoped surfaces fail explicitly.

`openSitemapTable(table, options)` requires a sitemap dispatcher, opens it, then routes. `switchRenderer(renderer, { table, timeoutMs })` uses rendered Show As controls and reroutes. `returnToList({ table, requestedRenderer, maxBacks = 3 })` navigates back and checks stable routing.

### Example

```js
const list = await fsm.list.route({ table: '<table-logical-name>' });
if (!list.ok) throw new Error(list.reason);
const inventory = await list.handler.inventory();
```

### Effects and recovery

Renderer switching changes app presentation and may affect later scenarios. Preserve the configured renderer where possible. Routing success does not imply a common row/mutation API across handlers. See [Power Apps grid](#ref-list-powerapps-grid).

## ref-list-agenda | Agenda control

Source modules: `src\lib\handlers\list\agenda-control.mjs`, `src\lib\handlers\list\list-surface.mjs`, `tests\agenda-control.unit.mjs`, `tests\list-view-router.unit.mjs`

The agenda handler discovers rendered booking rows across scrolling and opens them through the UI. Its inventory is a viewport snapshot, not an offline database query.

### Contract

`inventory()` reads the list surface. `rows({ timeoutMs = 15000 })` accumulates rows while scrolling, stops on completion/stagnation or a bounded pass count, and returns `{ ok, rows, count, ... }`; successful discovery resets scroll to the start. `openRow(match = null, { timeoutMs = 30000 })` searches rendered rows, scrolls as needed, clicks, and waits for record context.

`previousDay`, `nextDay`, `today`, `availableViews`, `selectView`, `openDatePicker`, `readDatePicker`, `changeMonth`, and `selectDate` implement date/view navigation. Supported view names are agenda/day/map. Month direction is previous/next; date selection bounds month traversal to 36 changes. `showAs` delegates to the list router.

### Effects and recovery

Date/view labels rely substantially on English accessibility text. Capture selected date/view and restore it after a scenario. Opened rows must be checked against the intended ID, especially when labels repeat. See [Booking calendar control](#ref-list-calendar).

## ref-list-calendar | Booking calendar control

Source modules: `src\lib\handlers\list\booking-calendar-control.mjs`, `src\lib\handlers\list\agenda-control.mjs`, `tests\list-view-router.unit.mjs`, `tests\m2-booking-list-router.acceptance.spec.mjs`

`BookingCalendarControlHandler` is a deliberately small calendar-facing wrapper. Calendar detection must not be interpreted as a complete appointment scheduling API.

### Contract

`inventory()` asks the list-surface reader for the booking-calendar renderer and returns its observed mode and surface data. `agenda()` constructs an `AgendaControlHandler` sharing the same page, table, and router. `showAs(renderer, options)` delegates to renderer switching.

There are no direct calendar `openRow`, drag, resize, create-booking, arbitrary date-range, resource-lane, or map-pin interaction methods on this class. Date and view helpers are on the agenda helper; those operations still need a compatible rendered surface.

### Example

```js
const route = await fsm.list.route({
  table: 'bookableresourcebooking',
  requestedRenderer: 'booking-calendar-control',
});
if (!route.ok) throw new Error(route.reason);
const surface = await route.handler.inventory();
```

### Effects and recovery

Inspect the returned route before invoking calendar-specific members. A renderer request does not manufacture a missing control. Keep booking navigation on rendered rows rather than bypassing an unsupported calendar interaction with hidden navigation. Restore any changed date/view. See [Agenda control](#ref-list-agenda).

## ref-list-powerapps-grid | Power Apps grid

Source modules: `src\lib\handlers\list\powerapps-grid-handler.mjs`, `src\lib\handlers\list\powerapps-grid-control.mjs`, `tests\list-view-router.unit.mjs`, `tests\f2-standard-subgrid-commands.spec.mjs`

Grid support consists of a small routed handler plus separate functions for concrete scoped grids. Do not assume all exported helpers are methods on `PowerAppsGridHandler`.

### Contract

The handler provides `inventory()`, `openRow({ timeoutMs = 30000 })`, and `showAs`. Opening requires a `scope.dataId` beginning with `dataSetRoot_`; otherwise it returns `powerapps-grid-identity-unavailable`. It opens the first row, not a supplied text/ID match.

Standalone helpers accept `page` and a grid definition containing control/root identity. They include `readGridInventory`, `readRoutedGrid`, `openFirstGridRow`, selection read/select/clear, more-menu read/click, quick-find enter/clear, and sort capability/application. Sort can be unsupported or unverifiable with insufficient rows. Rendered create helpers inspect requirements, fill supported types, save, and discard. `fillRequiredCreateFields` fills visible text/numeric/lookup requirements; boolean/defaulted choices are accepted, but missing choices and unsupported required types remain failures.

### Example

```js
const route = await fsm.list.route({
  table: '<table>',
  scope: { dataId: 'dataSetRoot_<control-id>' },
});
if (!route.ok) throw new Error(route.reason);
const opened = await route.handler.openRow();
```

### Effects and recovery

Clear selection/search and restore sort/view. Create/save changes business data; validation notifications and save timeout are explicit outcomes. See [Selected-row command bar](#ref-command-selected).

## ref-list-readonly-grid | Read-only grid

Source modules: `src\lib\handlers\list\readonly-grid-control.mjs`, `src\lib\handlers\list\powerapps-grid-control.mjs`, `tests\list-view-router.unit.mjs`

Read-only grid means the list handler does not expose cell editing; it does not mean opening a row cannot lead to an editable form.

### Contract

`inventory()` returns the detected list surface. `rows({ timeoutMs = 15000 })` waits for nonempty rows and returns `{ ok, rows, count, surface, elapsedMs }`; empty readiness timeout is a failure rather than a successful empty query.

`openRow(match = null, options = {})` has two paths. A truthy match finds a visible legacy list row by case-insensitive text inclusion and returns click evidence; it does not wait for final form identity. Without a match, it locates a read-only grid definition and delegates to the first-row opener. `showAs` delegates to list routing.

### Example

```js
const route = await fsm.list.route({ table: '<table>' });
if (!route.ok) throw new Error(route.reason);
const rows = await route.handler.rows();
```

### Effects and recovery

Only call `rows` after verifying this handler route; Power Apps grid has a different contract. The class has no inline editing, selection setter, delete, or create method. After a matched row click, independently wait for expected context and check unavailable-record state. See [Record navigation](#ref-record-navigation).

## ref-datasets | Dataset routing and access

Source modules: `src\lib\routers\dataset-control-router.mjs`, `src\lib\handlers\dataset\registry.mjs`, `src\lib\adapters\dataset-control-sdk.mjs`, `src\lib\core\dynamic-app-model.mjs`, `tests\dataset-control-router.unit.mjs`

Dataset routing is metadata-backed access to registered dataset adapters, not a universal grid API. Action methods are defined by the actual registered handler.

### Contract

`DatasetControlRouter` requires `page`, `metadataCatalog`, and `form`. `forControl(controlName, options)` resolves the active form's custom dataset control, then tries unique nested metadata matches, optionally restricted by `options.table`. It returns `form-context-unavailable`, `dataset-control-unavailable`, `dataset-control-ambiguous`, or handler-resolution failure where appropriate. Success contains handler, registration, and control evidence; the adapter receives a root scoped to the control ID.

Runtime `fsm.datasets.<id>` supports awaiting the handler and lazy method forwarding. Record access additionally supports `record.dataset(id)` and `record.datasets.byId(id)`, checks record identity, and augments the handler. Missing forwarded methods throw; raw return values remain raw.

### Effects and recovery

The default dataset registry has no built-in dataset action handlers: it selects registrations with `surface: 'dataset'` from supplied adapters. There is no guaranteed `readRows`, `selectRow`, or mutation contract for every dataset. Those names in a customer adapter's tests describe that adapter only. Missing handlers must remain explicit rather than falling back to model writes. Re-resolve after navigation/page replacement. See [Form-component routing](#ref-form-components).

## ref-command-routing | Command routing and discovery

Source modules: `src\lib\routers\command-bar-router.mjs`, `src\lib\handlers\commands\command-surface.mjs`, `src\lib\handlers\commands\registry.mjs`, `tests\command-bar-router.unit.mjs`

Command routing discovers rendered command buttons and menus in form, list, or selected-row context. Exported target lists are inventories of intended targets, not specialized executable methods.

### Contract

`route({ context = null, source = 'runtime', timeoutMs = 30000 })` accepts form/list/selected context and waits for a usable surface. Success includes handler and surface/registration evidence. Form requires an edit-form root; selected context requires detected selected rows.

Every command handler inherits `inventory`, `execute(match, options)`, `openOverflow`, and `dismissMenu`. Strings match identity substrings case-insensitively; regular expressions test individual identities. `execute` defaults to opening overflow, waits up to the configured post-action delay (`waitAfterMs: 750`, `timeoutMs: 10000`), and returns clicked command plus after-inventory. This timeout limits that delay; it is not an end-to-end business-operation deadline. Missing/disabled commands fail explicitly. `openOverflow` verifies menuitems and can retry a rendered click.

### Example

```js
const route = await fsm.commands.route({ context: 'list' });
if (!route.ok) throw new Error(route.reason);
const inventory = await route.handler.inventory();
```

### Effects and recovery

Execution is not a completion waiter for every command's business effect. Match exact identities, inspect enablement, and handle resulting dialogs/context independently. See [Form command bar](#ref-command-form).

## ref-command-form | Form command bar

Source modules: `src\lib\handlers\commands\form-command-bar.mjs`, `src\lib\handlers\commands\command-surface.mjs`, `tests\command-bar-router.unit.mjs`

`FormCommandBarHandler` adds exactly two conveniences to generic rendered-command execution: save and discard.

### Contract

`save(options = {})` executes the quick-create Save or Save-not-Save-&-Close match with `openOverflow: false` unless overridden. `discard(options)` similarly matches quick-create Discard/Discard and returns action failure on an unavailable action. Both retain generic `execute` options.

Other form actions, including Save & Close, Refresh, and Remote Assist, are invoked only through inherited `execute` when actually available; there are no corresponding specialized methods on this handler. Inventory reports enabled state and current form dirty/identity data. A successful result proves a rendered command was activated, not that save completed or a remote application returned safely.

### Example

```js
const route = await fsm.commands.route({ context: 'form' });
if (!route.ok) throw new Error(route.reason);
const saved = await route.handler.save();
if (!saved.ok) throw new Error(saved.reason);
```

### Effects and recovery

Save persists business data; discard can lose edits and may require confirmation. Check notifications, dirty state, identity, and independent server/offline readback as appropriate. Reacquire if the action replaces the page. See [Unsaved changes](#ref-dialog-dirty-form).

## ref-command-list | List command bar

Source modules: `src\lib\handlers\commands\list-command-bar.mjs`, `src\lib\handlers\commands\command-surface.mjs`, `tests\command-bar-router.unit.mjs`, `tests\command-surface.unit.mjs`

`ListCommandBarHandler` only specializes route identity. All behavior comes from `CommandSurfaceHandler`; it does not provide table-specific business operations.

### Contract

Use inherited `inventory()`, `execute(match, options)`, `openOverflow()`, and `dismissMenu()`. The exported list target inventory contains Search, New, Refresh, and Show As, but these are not `search()`, `new()`, or `refresh()` class methods. Surface discovery excludes form context when explicitly requested as a list and reports unavailable/empty context rather than inventing commands.

### Example

```js
const route = await fsm.commands.route({ context: 'list' });
if (!route.ok) throw new Error(route.reason);
const refreshed = await route.handler.execute(/^Refresh$/i);
if (!refreshed.ok) throw new Error(refreshed.reason);
```

### Effects and recovery

Select the intended table/view first; generic command discovery does not validate that the current list is your target table. Refresh can change loaded data, New can open a mutating create form, and Show As changes renderer. Inspect the resulting surface and close menus with the handler. Restore search/view state after scenarios. See [List routing](#ref-list-routing).

## ref-command-selected | Selected-row command bar

Source modules: `src\lib\handlers\commands\selected-command-bar.mjs`, `src\lib\handlers\commands\command-surface.mjs`, `src\lib\handlers\list\powerapps-grid-control.mjs`, `tests\command-bar-router.unit.mjs`

Selected-row commands require actual rendered selection. A record ID alone does not establish selected-command context.

### Contract

`SelectedCommandBarHandler` inherits only generic inventory, execution, overflow, and dismissal. The reader discovers selected grid roots through checked/selected accessibility state and scopes selected commands to that dataset or open menu. `route({ context: 'selected' })` fails when context is not ready.

Use grid selection helpers to establish and inspect selection before routing. There are no built-in `delete`, `assign`, `activate`, `share`, or bulk-update convenience methods on the selected handler. A rendered command can be executed by a matching identity if present/enabled; its confirmation and business outcome remain separate contracts.

### Example

```js
const route = await fsm.commands.route({ context: 'selected' });
if (!route.ok) throw new Error(route.reason);
const inventory = await route.handler.inventory();
```

### Effects and recovery

Selection can encompass unintended rows if state is left from a prior scenario. Verify selected scope/count and fixture identity before destructive actions. Cancel confirmation unless mutation is explicitly authorized, clear selection afterward, and delete/restore only owned records. See [Power Apps grid](#ref-list-powerapps-grid).

## ref-chrome-routing | App chrome routing

Source modules: `src\lib\routers\app-chrome-router.mjs`, `src\lib\handlers\chrome\chrome-surface.mjs`, `src\lib\handlers\chrome\registry.mjs`, `tests\app-chrome-router.unit.mjs`

App chrome routing resolves a requested application surface to its concrete handler. It does not imply every surface is already open.

### Contract

`route({ surface = 'header', source = 'runtime', timeoutMs = 10000 })` accepts `header`, `navigation`, `sitemap`, `search`, and `create`. Other values return `unsupported-chrome-surface` with supported names. It reads visible chrome, resolves the handler registry with platform/form-factor context, and returns handler plus registration/evidence.

`bindPage(page, { controls, presentation })` updates its own bindings and sitemap dispatcher. `readAppChrome(page)` returns visible action/context evidence; `tapVisibleChrome(page, controls, match)` activates a discovered rendered target. There is no router-level `back()` convenience: route the header and call its handler.

### Example

```js
const header = await fsm.chrome.route({ surface: 'header' });
if (!header.ok) throw new Error(header.reason);
const inventory = await header.handler.inventory();
```

### Effects and recovery

Chrome can disappear during navigation/loading and return after page replacement. Use fixture reacquisition for the complete runtime rather than rebinding just one handler. A route result is not proof that its underlying action is enabled or safe. See [App header](#ref-chrome-header).

## ref-chrome-header | App header

Source modules: `src\lib\handlers\chrome\app-header.mjs`, `src\lib\handlers\chrome\chrome-surface.mjs`, `tests\app-chrome-router.unit.mjs`

The header handler implements contextual back/home navigation and connectivity presentation readback.

### Contract

`inventory()` reads current chrome. `back({ timeoutMs = 10000, waitAfterMs = 750 })` waits for a Back target, clicks it, checks title/root/navigation changes, retries a visible DOM click if necessary, and fails on no detected transition. `connectivity()` returns the rendered `offlineButton` status or `connectivity-chrome-unavailable`; it does not prove hydration or server reachability.

`backHome({ durationMs = 1000, timeoutMs = 30000, maxAttempts = 3 })` long-presses Back through controls and requires stable root samples. `returnToRoot({ maxBacks = 4 })` uses bounded ordinary back navigation until the sitemap button appears.

### Example

```js
const route = await fsm.chrome.route({ surface: 'header' });
if (!route.ok) throw new Error(route.reason);
const home = await route.handler.backHome();
if (!home.ok) throw new Error(home.reason);
```

### Effects and recovery

Back can encounter dirty-form prompts, not just page history. Declare and resolve expected prompts through shared handlers. Root detection is a UI heuristic, not proof of a particular table. See [Navigation drawer](#ref-chrome-navigation).

## ref-chrome-navigation | Navigation drawer

Source modules: `src\lib\handlers\chrome\navigation-drawer.mjs`, `src\lib\handlers\chrome\chrome-surface.mjs`, `tests\app-chrome-router.unit.mjs`

The navigation drawer handler opens the application menu, inventories visible destinations, and selects exact destination labels.

### Contract

`open({ timeoutMs = 15000 })` returns already-open success or clicks Site Map and polls drawer visibility. `inventory()` returns destinations and current area, or `navigation-drawer-not-open`. `openDestination(name)` opens first, then uses a case-insensitive exact escaped name match. For `Apps`, it invokes an optional reacquire callback and binds the returned page. `close({ timeoutMs = 10000 })` presses Escape and waits for the drawer to disappear.

### Example

```js
const route = await fsm.chrome.route({ surface: 'navigation' });
if (!route.ok) throw new Error(route.reason);
const opened = await route.handler.open();
if (!opened.ok) throw new Error(opened.reason);
const inventory = await route.handler.inventory();
await route.handler.close();
```

### Effects and recovery

The drawer reader uses the English “Navigate Dynamics 365” label. Visible destinations are evidence, not a fixed supported destination catalog. Selecting Apps or other shell destinations can invalidate page bindings; sign-out or reconfiguration is not automatic cleanup. For table navigation use metadata-backed sitemap dispatch. See [Sitemap and dispatch](#ref-chrome-sitemap).

## ref-chrome-sitemap | Sitemap and dispatch

Source modules: `src\lib\handlers\chrome\sitemap-handler.mjs`, `src\lib\handlers\chrome\sitemap-dispatcher.mjs`, `src\lib\routers\list-view-router.mjs`, `tests\list-view-router.unit.mjs`

`SitemapHandler` wraps a dispatcher that joins configured sitemap metadata with rendered navigation.

### Contract

`inventory()` loads the app catalog's sitemap XML and returns areas, groups, subareas, table identities, URL/web-resource targets. Missing XML returns `sitemap-xml-unavailable`. `openTable(table, { area = null, timeoutMs = 30000 })` normalizes the logical name, finds a configured entity subarea, opens the drawer, selects its area, clicks its rendered subarea, and waits for list evidence/title transition.

Only table dispatch is implemented by this handler. Discovering URL or web-resource entries does not provide an `openUrl`, dashboard dispatcher, or arbitrary subarea method. `fsm.list.openSitemapTable` additionally routes the resulting renderer.

### Example

```js
const route = await fsm.list.openSitemapTable('<table-logical-name>');
if (!route.ok) throw new Error(route.reason);
```

### Effects and recovery

Metadata presence is necessary but does not guarantee mobile/offline availability or permissions. `sitemap-table-target-unavailable`, invisible subarea, missing area switcher, and open timeout retain diagnostics. Navigating away from edits can trigger prompts; clean up deliberately before dispatch. See [List routing](#ref-list-routing).

## ref-chrome-search | Global search

Source modules: `src\lib\handlers\chrome\global-search.mjs`, `tests\app-chrome-router.unit.mjs`

`GlobalSearchHandler` opens categorized search and enters a query. It does not provide a reusable record-result selection abstraction.

### Contract

`open({ timeoutMs = 15000 })` waits for `SearchRoot`, returning already-open success when appropriate. `inventory()` reports search input, submit button, and visible filter/control summaries; missing input/submit fails explicitly. `search(query, { submit = true })` stringifies the query (falsy input becomes empty), fills the rendered input, optionally clicks submit, waits 750 ms, and returns query/submission/inventory evidence.

`close({ timeoutMs = 10000 })` uses rendered Back, retries a visible click if the root remains, then fails if search is still open. There is no handler `results()`, `openResult`, table-filter setter, or guarantee that returned inventory contains normalized result records.

### Example

```js
const route = await fsm.chrome.route({ surface: 'search' });
if (!route.ok) throw new Error(route.reason);
await route.handler.search('<search-text>', { submit: false });
await route.handler.close();
```

### Effects and recovery

Submission can disclose query text to the configured environment and changes application state. Use neutral fixture identities. Result navigation needs its own rendered implementation and identity assertion. See [Record navigation](#ref-record-navigation).

## ref-chrome-quick-create | Quick create

Source modules: `src\lib\handlers\chrome\quick-create.mjs`, `src\lib\handlers\list\powerapps-grid-control.mjs`, `tests\app-chrome-router.unit.mjs`, `tests\f2-time-entry-create.spec.mjs`

The quick-create chrome handler controls the launcher/menu only. It is not a generic create-record wizard.

### Contract

`open({ timeoutMs = 10000 })` activates the rendered global Create New Record launcher and polls options. `inventory()` returns visible create/new options or `quick-create-options-unavailable`. `close()` presses Escape and checks whether options remain. These are the complete implemented methods.

There is no `create(table, values)`, option-selection method, automatic required-data resolver, or save/cancel form method on this handler. The Time Entry scenario selects its menu item with local rendered locators, verifies the resulting form contract, fills routed controls, and uses the separate `saveCreateForm`/`discardCreateForm` helpers.

### Example

```js
const route = await fsm.chrome.route({ surface: 'create' });
if (!route.ok) throw new Error(route.reason);
const opened = await route.handler.open();
if (!opened.ok) throw new Error(opened.reason);
await route.handler.close();
```

### Effects and recovery

Closing the launcher is not discarding an already-open dirty create form. Saving creates business data and requires ownership-scoped cleanup plus independent identity/readback checks. See [Time entry scenarios](#ref-time-entry).

## ref-form-components | Form-component routing

Source modules: `src\lib\routers\form-component-router.mjs`, `src\lib\handlers\form-components\form-component-surface.mjs`, `src\lib\handlers\form-components\registry.mjs`, `tests\form-component-router.unit.mjs`

Form-component routing discovers visible nested surfaces beneath configured form-component roots. Configured-but-unrendered controls remain diagnostics rather than actionable surfaces.

### Contract

The constructor requires `page`; field/list/chrome routers are optional dependencies used by relevant actions. `inventory({ timeoutMs = 15000, stableProbes = 2 })` waits for stable routable surface signatures and no hydration-pending state. `route({ target, source = 'runtime' })` selects a surface by supported identity criteria, resolves registry, and returns handler/evidence. Missing, ambiguous, unavailable, or unstable targets fail explicitly.

Surface routes distinguish the form component itself, standard/Power Apps/read-only lists, Field Service task/service/product lists, quick view, iframe, web resource, and custom children. Built-in Field Service specialist-child routes use the read-only child handler; use their concrete standalone helpers for actions. Classification alone does not grant editing inside those children.

### Example

```js
const inventory = await fsm.formComponents.inventory();
const route = await fsm.formComponents.route({
  target: { name: '<component-name>' },
});
if (!route.ok) throw new Error(route.reason);
```

### Effects and recovery

Use explicit targets; a form can contain several components. `byId(id)` supports lazy component field access, not all child methods. Re-resolve after tab changes or hydration. See [Child form component](#ref-form-component-child).

## ref-form-component-child | Child form component

Source modules: `src\lib\handlers\form-components\form-component-handler.mjs`, `src\lib\routers\form-component-router.mjs`, `src\lib\core\dynamic-app-model.mjs`, `tests\form-component-router.unit.mjs`

Child handlers preserve nested-surface identity without pretending that iframes, web resources, and embedded forms share all operations.

### Contract

`FormComponentChildHandler.read()` refreshes inventory and returns the same surface or `form-component-surface-no-longer-visible`. Its `capabilities()` returns `readOnly: true` and no actions. `close(options)` asks the router to return to the captured parent identity.

`FormComponentHandler` adds `field(logicalName, options)` and advertises the field action. This returns a routing result, not directly the field handler. It supplies component name and parent form ID to the form router; an explicit quick-form name match can enable a runtime-name fallback. Lazy `fsm.formComponents.byId(id).field(name)` instead resolves and returns the field handler, throwing on routing failure.

### Example

```js
const field = await fsm.formComponents.byId('<component-id>')
  .field('<field-logical-name>');
const value = await field.read();
```

### Effects and recovery

There is no universal child-form `save`, `setAll`, or iframe execution method here. Closing restores context, not saved business data. Parent identity validation matters when nested navigation opens another record. See [Field routing](#ref-control-routing).

## ref-form-component-list | List form component

Source modules: `src\lib\handlers\form-components\form-component-handler.mjs`, `src\lib\handlers\form-components\registry.mjs`, `src\lib\routers\list-view-router.mjs`, `tests\form-component-router.unit.mjs`

`FormComponentListHandler` bridges a discovered nested list surface to the list router. Row behavior belongs to the resulting renderer handler.

### Contract

Inherited `read()` returns the current component surface. `capabilities()` advertises `inventory`/`route-list` actions and `readOnly: false`; this describes routing ability, not universal edit capability. `routeList(options)` delegates with `source: 'form-component'` and `scope: surface.dom`, returning a routing result. If no list router is supplied it returns `list-view-router-unavailable`.

### Example

```js
const component = await fsm.formComponents.route({
  target: { name: '<nested-list-name>' },
});
if (!component.ok) throw new Error(component.reason);
const list = await component.handler.routeList({ table: '<child-table>' });
if (!list.ok) throw new Error(list.reason);
const inventory = await list.handler.inventory();
```

### Effects and recovery

Check the routed handler before calling `rows` or `openRow`; signatures differ by renderer. Overriding `scope` in options can defeat nested targeting, so retain discovered scope unless deliberately testing another surface. After child navigation, use component close/parent verification and expected dirty-form handling. See [List routing](#ref-list-routing).

## ref-dialogs | Dialog routing and facades

Source modules: `src\lib\routers\dialog-router.mjs`, `src\lib\core\fsm-dialogs.mjs`, `src\lib\handlers\dialogs\registry.mjs`, `src\lib\handlers\dialogs\dialog-surface-handler.mjs`, `src\lib\adapters\dialogs\webview-dialog-adapter.mjs`, `tests\dialog-router.unit.mjs`

Dialog routing separates native Android modals from WebView dialogs. Classification is structural/best-effort and must not be treated as confirmation of business intent.

### Contract

`DialogRouter` requires `page`, `device`, and the WebView `dialog` facade. `current()` reads native first, then WebView; absence returns `{ present: false }`. `route()` returns a handler or `dialog-unavailable`. Handler `read`, `capabilities`, `act(action, options)`, and `close` delegate to the chosen adapter. Capabilities include available/destructive actions and safe-close indication.

`BUILT_IN_DIALOG_HANDLERS` registers script-error/progress routes at priority 20,
Android-native dialogs at 10, and WebView dialogs at the default priority.
`createDialogHandlerRegistry(customerAdapters)` adds customer registrations
with default priority 100 and source `customer`; explicit adapter properties
can override those defaults. The shared `HandlerRegistry` rejects duplicate
IDs and ambiguous highest-priority matches.

`FsmDialog(page, channel)` exposes raw `read`, boolean `isOpen`, `waitForOpen` returning dialog info, and `waitForClose` returning boolean. `press(match)` uses text/aria/data-ID regex matching and returns whether the dialog disappeared. Family convenience methods include confirm/cancel/save/discard/delete. `captureAndDismiss` reports `matched` but still presses if a dialog exists; inspect intent first.

### Effects and recovery

Routed evidence is bounded: title/message/buttons/details are truncated. Actions such as delete, discard, ignore, reload, or allow can be destructive. Close is not blanket permission to confirm. See [Android dialogs](#ref-dialog-native).

## ref-dialog-native | Android dialogs and native controls

Source modules: `src\lib\adapters\dialogs\android-dialog-adapter.mjs`, `src\lib\core\fsm-native-controls.mjs`, `tests\dialog-router.unit.mjs`, `tests\form-control-router.unit.mjs`

Android dialog support reads UIAutomator hierarchy and taps discovered native bounds. It is limited to the connected Android adapter, not an iOS/native-app abstraction.

### Contract

`AndroidDialogAdapter({ device })` requires a device. `read()` parses hierarchy and classifies known modal, picker, permission, booking-status, loading, and coachmark surfaces. Full-screen application exposure as `AlertDialog` is not sufficient by itself. `act(action, { match = null })` selects a permitted action-label pattern or explicit match, taps bounds, and requires a changed dialog state. Selected cancel cases may use Back; a focused unchanged button can get an Enter retry.

`close()` prefers safe negative labels and refuses unknown/destructive-only surfaces with `safe-close-action-unavailable`. `parseUiAutomatorNodes` and `classifyAndroidDialog` are exported parsing/classification helpers. `FsmNativeControls` handles date/time pickers, native text, mode detection, and cancellation.

### Effects and recovery

Permission Allow, booking status, picker Set, and Discard are deliberate state changes, not generic cleanup. Declare expected modal scopes in tests. Hierarchy transport can throw; preserve evidence rather than retrying blind input. See [Date and time controls](#ref-field-datetime).

## ref-dialog-progress | Progress and script-error dialogs

Source modules: `src\lib\handlers\dialogs\dialog-surface-handler.mjs`, `src\lib\handlers\dialogs\mobile-script-error.mjs`, `src\lib\core\fsm-ui-policy.mjs`, `src\lib\evidence\system-error-store.mjs`, `tests\dialog-router.unit.mjs`, `tests\fsm-ui-policy.unit.mjs`

Progress is waited out; script errors are captured incidents. Neither should be silently converted into a passing functional step.

### Contract

`ProgressDialogHandler.act()` returns `progress-dialog-is-not-actionable`. `close({ timeoutMs = 30000, pollMs = 250 })` waits for disappearance and returns success or `progress-dialog-timeout`. A loading surface with Cancel can still be intentionally classified as progress with no actions.

`readMobileScriptErrorDialog(page)` captures title/message/details/buttons plus page/form context. `captureMobileScriptErrorDialog(page, { outDir, showDetails = true, downloadLog = true, downloadTimeoutMs = 15000 })` optionally writes before/after/final JSON and fallback Markdown. Android WebView may not emit a Playwright download event; `downloadResult.ok: false` can coexist with successful capture. `ScriptErrorDialogHandler` adds details availability, not automatic incident resolution.

### Effects and recovery

The fixture UI-policy monitor determines expected-error handling/failure and persistent system-error evidence. Capture before dismissal; a closed error is still a failure unless explicitly expected by policy. Do not treat safe-close capability as approval to continue a broken workflow. See [Notifications](#ref-notifications).

## ref-dialog-dirty-form | Unsaved changes and leave-page prompts

Source modules: `src\lib\core\playwright-mobile-overlays.mjs`, `src\lib\core\fsm-lifecycle-prompts.mjs`, `tests\fixtures.mjs`, `tests\playwright-mobile-overlays.unit.mjs`, `tests\lifecycle-prompts.unit.mjs`

Dirty-form recovery is an explicit discard/navigation workflow, not passive cleanup. A native Unsaved changes dialog can be followed by a separate leave-page prompt.

### Contract

`readMobileFormDirtyState(page)` returns current form identity and dirty state. `cleanupDirtyFormBeforeNavigation(page, { maxActions = 6, nativeDialogAdapter })` attempts discard and overlay cleanup with before/after evidence. `navigateWithDirtyFormDiscard(page, navigationAction, options)` invokes the action then settles overlays; it throws if the action argument is not a function.

`expectAndDiscardUnsavedChanges(page, nativeDialogAdapter, { timeoutMs = 30000, pollMs = 250, leavePromptTimeoutMs = 5000 })` requires the native adapter, waits for the expected unsaved dialog, presses Discard changes, and tries WebView/native leave confirmation. It throws if expected discard cannot be established. Fixture wrappers supply dependencies. General overlay cleanup stops at blocking errors and bounds repeated targets/actions.

### Effects and recovery

Register expected prompts before triggering navigation. After edits use the fixture's `fsm.expectAndDiscardUnsavedChanges()` when that prompt is the intended outcome. Inspect follow-up results; discard success does not guarantee every optional prompt appeared. Saved data is not restored by discard. See [Form command bar](#ref-command-form).

## ref-notifications | Notification controller

Source modules: `src\lib\notifications\notification-controller.mjs`, `src\lib\core\fsm-ui-policy.mjs`, `src\lib\core\fsm-lifecycle-prompts.mjs`, `tests\notification-controller.unit.mjs`, `tests\fsm-ui-policy.unit.mjs`

Two notification mechanisms coexist: `fsm.notifications` controls Android push notifications, while the UI-policy monitor handles in-app lifecycle notifications. Do not use one as evidence for the other.

### Contract

`NotificationController({ android, reacquire })` requires an Android notification adapter. `inventory(options)` returns its raw array. `waitFor(match, options)` returns a decorated notification with `ok`, `open`, and `openBooking`; `waitForPush` supports matching criteria/options shorthand. `waitForBooking` accepts identity data with useful tokens of at least three characters and throws if none exist. Matching any identity token is sufficient; it is not exact multi-field correlation.

`open(notificationOrBooking, options)` opens the notification and invokes reacquisition, returning the notification and page. `waitForPayload` delegates to push-payload observation.

### Example

```js
const notification = await fsm.notifications.waitForBooking({
  bookingId: '<booking-id>',
});
```

### Effects and recovery

Push waits can throw timeouts. In-app preserve/auto-dismiss behavior instead comes from fixture `fsmUiPolicy.notifications`, including selected notification types; monitor waits observe those events. Preserve the expected notification before testing it, and do not assume the push controller has dismiss/preserve methods. See [Push notifications](#ref-notifications-push).

## ref-notifications-push | Push notifications

Source modules: `src\lib\adapters\notifications\android-push-notification-adapter.mjs`, `src\lib\notifications\notification-controller.mjs`, `tests\notification-controller.unit.mjs`

The Android push adapter observes package-scoped notification state and opens a visible notification-shade row. Payload observation and UI notification observation are distinct.

### Contract

`inventory({ includeService = false, includeGroupSummaries = false })` parses notification state and returns newest-first records. `waitFor(match, { timeoutMs = 120000, pollMs = 1000, includeExisting = true, afterMs, exclude = [] })` accepts string, regex, predicate, or object criteria. Timeout throws `NOTIFICATION_WAIT_TIMEOUT` with bounded observations.

`waitForPayload` polls logged Dynamics 365 Field Service Mobile URI payloads, with separate `NOTIFICATION_PAYLOAD_WAIT_TIMEOUT`. `open(notification, { timeoutMs = 15000, tapOnly = false, preTapDwellMs = 0, settleMs = 3000 })` requires a keyed record for the configured package and rejects service notifications. It expands the shade/groups, locates a row, taps, and normally checks Dynamics 365 Field Service Mobile foreground. Unexpected app foreground is an error.

### Effects and recovery

Opening pauses media and manipulates system UI; tap-only deliberately omits foreground verification. It does not use a hidden pending-intent/deep-link substitute for the tap. Payload IDs help correlate delivery but do not prove a rendered booking opened. Assert final booking identity and reacquire. See [Booking journey handler](#ref-booking-journey).

## ref-document-picker | Android document picker

Source modules: `src\lib\handlers\field-service\work-order-execution.mjs`, `tests\android-document-picker.unit.mjs`

`pickAndroidDocument` selects an already-available file through native Documents UI. It is not a file upload API, file generator, or general-purpose native picker abstraction.

### Contract

`pickAndroidDocument(device, filename, timeoutMs)` requires an explicit timeout, device shell access, interactive-focus readback, and app package identity. It reads native nodes, looks for filename/text/content-description evidence, prefers a suitable clickable container, avoids Preview affordances, and can back out of a document preview. It may navigate to Downloads or use the visible search field. Success returns filename, matched target, actual tap target, and app-focus return evidence; timeout returns `file-not-found-in-picker` and visible-node summaries.

### Example

When an attachment flow has already opened Documents UI:

```js
const picked = await pickAndroidDocument(
  fsm.device,
  '<fixture-file-name>.txt',
  45000,
);
if (!picked.ok) throw new Error(picked.reason);
```

### Effects and recovery

The helper does not transfer a local file or remove device files. `workOrder.notes.addFile` performs transfer separately, then saves a business note. Use a uniquely named neutral fixture, verify app focus and attachment readback, and remove both owned note and device fixture when appropriate. See [Work-order execution](#ref-work-order).

## ref-booking-lifecycle | Booking statuses and lifecycle

Source modules: `src\lib\handlers\field-service\booking-lifecycle.mjs`, `tests\booking-lifecycle.unit.mjs`, `tests\m3-booking-lifecycle.acceptance.spec.mjs`

Lifecycle handling selects booking status through the rendered control and separates client/offline/server confirmation. It is mutating advanced functionality, not a harmless readiness helper.

### Contract

`resolveBookingStatus(value, statuses = {})` recognizes Scheduled,
Traveling/Travelling, In Progress, and Completed identities/labels. A
`BookingLifecycleHandler` accepts the same `statuses` map and the shared fixture
supplies local `fixture.statuses`. Keys such as `InProgress` override standard
platform status IDs. Placeholder/invalid overrides and unknown values return
null, preventing a transition. Callers without overrides retain standard
Field Service platform constants; those are not tenant status discovery.

`readLocal()` requires a booking form and returns context, status identity/label, and timing fields. `transition(statusMatch, { save = true, completionMinutes = 45, timeoutMs = 90000 })` selects status, optionally saves visibly, and waits for saved status. Completion additionally writes `endtime` through `form.setAttribute` using start plus completion minutes: this is a hidden precondition write. `save` waits for clean client state. `readServer`, `readOfflineRecord`, `waitForOfflineRecord`, and `waitForServerStatus` provide separate readback paths.

### Effects and recovery

Status transitions can trigger Field Service automation, timestamps, and downstream records. Scenario mutation gates belong to the test/fixture, not an automatic safety interlock in `transition`. Verify status configuration, register restoration, and independently confirm server/offline outcomes. Do not claim completion timing was UI-entered. See [Booking journey handler](#ref-booking-journey).

## ref-booking-journey | Booking journey handler

Source modules: `src\lib\handlers\field-service\booking-journey.mjs`, `src\lib\journeys\booking-dispatch-arrangement.mjs`, `tests\booking-lifecycle.unit.mjs`, `tests\m3-complete-existing-booking.acceptance.spec.mjs`

`BookingJourneyHandler` coordinates arrangement, notification delivery, rendered opening, lifecycle, and work-order dependencies. It is not the same object as lower-level `fsm.booking`.

### Contract

`arrange({ namePrefix })` creates server-side dispatch fixtures using configured org/tenant/resource data, retrying transient failures up to three times. It returns arrangement and a journey-record object. `dispatch({ namePrefix, pushTimeoutMs = 900000 })` additionally correlates new payload and notification observations; missing notification dependency or delivery yields action failures.

`openFromAgenda({ id, customer, status, starttime, timeoutMs = 45000, settleMs = 1000, forceHydration = false })` requires identity, uses configured booking lists/rendered rows, verifies the opened ID and interactive values, and attempts bounded recovery. It does not force a renderer switch just because a read-only list is configured. Returned journey records expose open-from-notification, open-from-agenda, go-home, and save operations with bound arrangement identity.

### Effects and recovery

Arrangement is an API business-data write. Force hydration/sync can reload the SPA. Preserve correlation evidence and register deletion/restoration for the entire arrangement, not just booking form edits. Offline opening requires actual local hydration. See [Booking page facade](#ref-booking-page).

## ref-work-order | Work-order execution

Source modules: `src\lib\handlers\field-service\work-order-execution.mjs`, `src\lib\handlers\field-service\field-service-specialist-controls.mjs`, `tests\android-document-picker.unit.mjs`, `tests\m3-complete-existing-booking.acceptance.spec.mjs`

`WorkOrderExecutionHandler` automates work from the booking's Service and Timeline surfaces. It relies on specific Field Service controls/tabs, not every possible customer work-order form.

### Contract

Aliases expose `serviceTasks.complete(options)`, `products.add(options)`, `notes.addText(text, options)`, and `notes.addFile(options)`. `completeServiceTasks({ count = 2, tasks = [], timeoutMs = 45000 })` selects requested matching interactable tasks or falls back to incomplete candidates, returning completed evidence. Verify `matchedRequested` if exact fixtures matter.

`addProduct({ workOrderId, timeoutMs })` opens New and delegates to specialist creation, returns to booking Service, refreshes, and requires the new row visible. It rejects a reported Web API creation route, but internal creation preparation still needs scrutiny. `addTextNote` requires nonblank text and verifies new visible evidence. `addFileNote({ path, text, timeoutMs })` requires an existing local file, transfers it, uses the native picker, saves, and checks filename evidence.

### Effects and recovery

These are real task/product/note writes. File transfer leaves a device copy; note/product deletion is not automatic. Capture identities and restore owned data explicitly. See [Specialist rows and forms](#ref-specialist-controls).

## ref-service-tasks | Service task controls

Source modules: `src\lib\handlers\field-service\service-task-view-control.mjs`, `src\lib\handlers\field-service\field-service-specialist-controls.mjs`, `tests\f2-service-task-view-control.spec.mjs`, `src\lib\testing\specialist-control-closeout.mjs`

Service Task View helpers combine rendered completion circles/title state with optional independent record readback.

### Contract

`readServiceTaskViewControlState(page, options)` defaults to `FsWorkOrderServiceTasksGrid`, returns title/completion-rate text, visible rows, completion targets, and record state. The completion rate is read from the rendered title, not calculated from discovered rows. Supply `recordId`/`taskName` to narrow record and row evidence.

`toggleServiceTaskCompletionByCircle(page, options)` waits for title readiness, resolves the target, taps, and polls for observed change. Defaults include root/ready waits of 15000 ms, settle 1000 ms, and change timeout 30000 ms. It returns before/after/target evidence or `task-toggle-target-not-found`/`toggle-not-observed`. Specialist wrapper `completeServiceTaskByCircle` delegates for the concrete control definition.

### Example

```js
const state = await readServiceTaskViewControlState(fsm.page, {
  recordId: '<service-task-id>',
  taskName: '<task-name>',
});
```

### Effects and recovery

A toggle is not idempotent completion. The result can be uncertain after timeout, so reread before retrying. Row completion may persist independently of parent-form dirty state. Restore/delete the scoped task fixture rather than relying only on Discard. See [Work-order execution](#ref-work-order).

## ref-services | Service controls

Source modules: `src\lib\handlers\field-service\service-view-control.mjs`, `tests\f2-service-view-control.spec.mjs`, `src\lib\testing\specialist-control-closeout.mjs`

Service View helpers support rendered usage toggling and changing duration through expanded row details. They are concrete Field Service helpers, not generic grid-cell setters.

### Contract

`readServiceViewControlState(page, options)` defaults to `FsWorkOrderServicesGrid`; `recordId` and `serviceName` narrow identity. Results include rows, target row, circle/expand/duration targets, rendered status/duration, and record state.

`toggleServiceUsageByCircle` taps the selected circle and polls for observed usage change, defaulting to 1200 ms settle and 30000 ms timeout. `changeServiceDurationFromExpandedDetails` first checks the service for usage if necessary, expands details, opens a rendered duration picker, chooses an available option different from current state, and waits for readback change. It does not accept a guaranteed target minute value.

### Example

```js
const state = await readServiceViewControlState(fsm.page, {
  recordId: '<work-order-service-id>',
  serviceName: '<service-name>',
});
```

### Effects and recovery

Duration editing can also mutate usage status. Capture both baseline fields and the selected option, then independently verify/restoration after any persisted row changes. Missing expanded targets/options are explicit failures; do not replace them with model writes in the acceptance step. See [Duration controls](#ref-field-duration).

## ref-products | Product controls

Source modules: `src\lib\handlers\field-service\product-view-control.mjs`, `tests\f2-product-view-control.spec.mjs`, `src\lib\testing\specialist-control-closeout.mjs`

Product View helpers drive the row's usage circle and quantity buttons, preserving evidence of each change.

### Contract

`readProductViewControlState(page, options)` defaults to `FsWorkOrderProductsGrid`; identity options include `recordId` and `productName`. Results include target row, rendered usage/quantity, check/expand/plus/minus targets, and record state. `clickProductSeeAll` exposes additional rendered rows when available.

`toggleProductUsageByCircle` can try See All when the target is not matched, taps the usage circle, and polls for change. `changeProductQuantityByButtons` checks usage if needed, expands details, clicks plus and waits for increase, then clicks minus and waits for decrease. It is an exercise of both buttons, not a `setQuantity(n)` method. Default polling timeout is 30000 ms.

### Example

```js
const state = await readProductViewControlState(fsm.page, {
  recordId: '<work-order-product-id>',
  productName: '<product-name>',
});
```

### Effects and recovery

Plus/minus does not guarantee exact restoration to the original quantity, and usage may remain changed. Reread all affected fields and restore the dedicated fixture independently. Failed intermediate steps can leave a partially changed row. See [Specialist rows and forms](#ref-specialist-controls).

## ref-address | Address input control

Source modules: `src\lib\handlers\field-service\address-input-control.mjs`, `tests\f2-address-input-control.spec.mjs`

AddressInputUCI support includes structural probes, rendered suggestion selection, and the pencil edit dialog. It is more than a generic text setter and can affect multiple address attributes.

### Contract

`readAddressInputControlState(page, fieldName = 'msdyn_address1')` returns attribute/client-control/rendered-input evidence. `probeAddressInputControl({ page, controls }, fieldName)` taps and closes transient UI, reporting capabilities.

`selectAddressInputSuggestion(deps, fieldName, query, { restoreAfterSelection = true })` captures baseline address attributes, opens/types, picks the first discovered suggestion, reads back, and optionally restores model values. Always supply your neutral fixture query rather than depending on the implementation's sample default.

`exerciseAddressInputPencilDialog(deps, fieldName, options)` fills discovered fields using `values` keys such as street1/city/postalCode, exercises Done/Discard/Close, and reports writeback/restore evidence. Restoration and dismissal probes default on.

### Effects and recovery

Suggestion availability depends on environment/network and language. Restoration uses model writes, not UI reverse entry, and does not necessarily restore clean-state bookkeeping. Capture baseline before the first mutation; early selection failures need caller cleanup. Never count the restoration API as the address action under test. See [Unsaved changes](#ref-dialog-dirty-form).

## ref-map | Map control

Source modules: `src\lib\handlers\field-service\first-party-field-controls.mjs`, `tests\m4-map-control.acceptance.spec.mjs`

Map support proves configured coordinate/map presentation. It does not implement map gesture or route-planning acceptance automation.

### Contract

`probeMapControl(page, { fieldName = 'msdyn_mapcontrol', latitude, longitude, applyValues = true })` requires finite numeric coordinates. By default it writes latitude/longitude attributes using `setFormValues`, waits, then reads the control and coordinate surface. Pass `applyValues: false` for an already-geocoded fixture. Success reports `presentation: 'visual-map'` or `'coordinate-fields'`; the latter is valid fallback evidence for configured MapControl plus visible numeric coordinate controls.

`readFirstPartyFieldControl(page, fieldName)` exposes control type, value/text, visual counts, and diagnostics. There are no exported map pan, zoom, marker click, directions-launch, geocoding, or GPS-mocking operations in this module.

### Example

```js
const map = await probeMapControl(fsm.page, {
  latitude: 0,
  longitude: 0,
  applyValues: false,
});
```

### Effects and recovery

Use coordinates that match the hydrated dedicated fixture; the neutral example is not its setup. The acceptance spec requires a synced geocoded Work Order and active Location tab. Default probe writes are preconditions only; restore changed values/dirty state. See [Not-to-exceed control](#ref-not-to-exceed).

## ref-not-to-exceed | Not-to-exceed control

Source modules: `src\lib\handlers\field-service\first-party-field-controls.mjs`, `tests\m4-not-to-exceed.acceptance.spec.mjs`

Not-to-exceed support checks rendered warning state against configured Work Order limits. It does not implement arbitrary limit configuration or financial approval actions.

### Contract

`probeNotToExceedControl(page, { percentField, estimateField, percent, estimate = 100, applyValues = true })` requires named fields and finite numbers. Default behavior writes both fields through model setters, waits, and checks configured control type plus warning visibility against `percent >= 95`. Pass `applyValues: false` only when your setup already establishes the tested values.

`readFirstPartyFieldControl` provides type/value/warning evidence. `readFormValues` captures a baseline; `setFormValues` writes model attributes. `persistFormValues` additionally calls model save/refresh and therefore persists business data.

### Effects and recovery

The current acceptance scenario instead uses a dedicated synced fixture with NTE enabled and Price NTE limit 100, modifies the estimate to exercise 50/95/105%, reads derived percentage/warnings, then restores. These are rendering probes with hidden precondition writes, not proof of UI amount entry. Missing NTE settings, initial percentage, or limits invalidate the fixture. No override/approval/cap editor handler is implemented. See [Form facade](#ref-form-api).

## ref-inspection-survey | Inspection survey controls

Source modules: `src\lib\handlers\field-service\inspection-survey-control.mjs`, `tests\inspection-workflow.unit.mjs`, `tests\m4-inspection-types-answer.acceptance.spec.mjs`, `tests\m4-inspection-pages-logic.acceptance.spec.mjs`

Inspection survey helpers describe rendered SurveyJS-style state, visibility, validation, and navigation. They are not a generic typed question-answering SDK.

### Contract

`readInspectionSurveyState(page)` returns page title, visible question descriptors, required/focused/number state, rectangles, navigation, current question, and density. Density is a title/input distance heuristic, not a style audit. `waitForInspectionSurveyState(page, { timeoutMs = 60000, intervalMs = 250 })` requires a title and at least one question. `readInspectionQuestionState(page, title)` uses exact normalized title equality; `readInspectionValidationState` returns visible errors and `blocked`.

`navigateInspectionPage(page, direction, { timeoutMs = 30000 })` supports next/previous only and waits for changed page title. There is no generic complete/save/all-question-types method.

### Example

```js
const question = await readInspectionQuestionState(
  fsm.page,
  '<localized-question-title>',
);
const validation = await readInspectionValidationState(fsm.page);
```

### Effects and recovery

Acceptance specs use concrete rendered locators for text, choices, numbers, barcode, and matrix rows; other focused specs cover dates/files/layout/localization. Those examples do not imply reusable handler methods for each type. Required/conditional logic may block navigation. Save/complete can create response data; use scoped inspection fixtures. See [Inspection workflow](#ref-inspection-workflow).

## ref-inspection-workflow | Inspection workflow and readback

Source modules: `src\lib\journeys\inspection-workflow.mjs`, `src\lib\journeys\inspection-template-fixture.mjs`, `tests\inspection-workflow.unit.mjs`, `tests\m4-inspection-answer.acceptance.spec.mjs`

Inspection workflow helpers combine rendered opening with fixture-specific answers and independent Dataverse response readback.

### Contract

`openInspectionTask({ fsm, bookingId, serviceTaskId, serviceTaskName, attempts = 3, contextTimeoutMs = 60000 })` opens the booking through rendered rows, opens its service task, waits for exact context/survey, and retries with recovery. `answerInspection(page, { safeToOperate, observation, meterReading, outcome })` uses fixed English question labels from the supplied fixture; it is not arbitrary question dispatch. `readInspectionAnswers` returns a raw answer object, not `{ ok }`.

`readInspectionTaskServer`/`readInspectionResponseServer` use configured org/auth and support request injection. `waitForInspectionResponse` defaults to 60000 ms/2000 ms polling and compares expected answer subsets. Response parsing decodes content and recursively collects only keys beginning `fsm_`; object comparison uses JSON serialization.

### Example

```js
const response = await waitForInspectionResponse({
  fixture,
  serviceTaskId: '<service-task-id>',
  expected: { fsm_observation: '<expected-answer>' },
});
```

### Effects and recovery

Server polling does not trigger saving or sync. Complete the intended UI action, reconnect/sync where required, then verify. Decode/read failures retain evidence. Register cleanup for response/task/booking fixtures and do not generalize fixture-specific parsing to every customer's inspection schema. See [Inspection survey controls](#ref-inspection-survey).

## ref-specialist-controls | Specialist rows and forms

Source modules: `src\lib\handlers\field-service\field-service-specialist-controls.mjs`, `src\lib\testing\specialist-control-closeout.mjs`, `tests\f2-service-task-view-control.spec.mjs`, `tests\f2-service-view-control.spec.mjs`, `tests\f2-product-view-control.spec.mjs`

Specialist helpers target concrete Service Task View, Service View, and Product View controls under booking Service. These are not interchangeable with Power Apps grid coverage.

### Contract

`BOOKING_SERVICE_TAB_SPECIALIST_CONTROLS` supplies control definitions. Readiness helpers include `readSpecialistControl`, `waitForSpecialistControl`, and scrolling. Navigation helpers open first/matching rows or New, then verify expected child context. `refreshSpecialistControl` calls the client control's refresh method, not a rendered Refresh command; even the no-refresh-method case is reported with a route. `waitForSpecialistControlRowText` separately checks visible evidence.

`findBookingWithSpecialistFixture` discovers existing child fixtures. `ensureSpecialistFixture` can create missing fixtures. `createCurrentSpecialistFormRecord(page, controlDef, { workOrderId, skipSave = false })` prepares and normally saves; `saveCurrentSpecialistFormRecord` handles prepared forms.

### Effects and recovery

Important boundary: current specialist creation includes model-field population, model save, and Web API fallback routes; it can also arrange supporting records. Opening New first does not make all subsequent writes UI-driven. Report the returned route and never claim fallback creation as UI acceptance coverage. Prefer pre-arranged scoped fixtures plus concrete rendered control actions. Capture created IDs and related artifacts for cleanup; refresh/navigation does not delete them. See [Work-order execution](#ref-work-order).

## ref-time-entry | Time entry scenarios

Source modules: `tests\f2-time-entry-create.spec.mjs`, `src\lib\handlers\chrome\quick-create.mjs`, `src\lib\handlers\list\powerapps-grid-control.mjs`, `src\lib\handlers\form\duration-control.mjs`

Time Entry creation exists as a focused scenario, not a reusable `TimeEntryHandler` or `fsm.timeEntries.create` API. Its local helper functions are implementation details of that spec.

This mutating scenario is implemented advanced coverage, outside the existing-synced-booking first run. Its source is not evidence of validation against the current app or dependencies.

### Contract

The scenario opens Time Entries through sitemap/list routing, opens global quick create, chooses the Time Entry menu option using rendered locators, and verifies the create form. Expected fields include `msdyn_start`, `msdyn_end`, `msdyn_duration`, `msdyn_type`, and `msdyn_bookableresource`. It fills start/end with dates, duration with numeric minutes, and description through routed field setters, then uses rendered `saveCreateForm` and captures the saved identity.

Independent server readback checks description, duration, dates, type, and resource. Cleanup deletes the created entry by captured identity; if creation never completed, it recovers/discards stale UI instead.

### Effects and recovery

The scenario requires available Quick Create configuration, valid resource/type defaults, correct device time handling, and online credentials for server confirmation/deletion. Saving writes business time records. Its English/French menu matching is not a general localization guarantee. Run the focused scenario against your own configuration and restore owned data. See [Quick create](#ref-chrome-quick-create).

## ref-time-off | Time-off request scenarios

Source modules: `tests\f2-time-off-request-create.spec.mjs`, `src\lib\handlers\list\powerapps-grid-control.mjs`, `src\lib\discovery\offline-profile.mjs`

Time-off request creation is an existing end-to-end spec, not a reusable `TimeOffRequestHandler` or `fsm.timeOffRequests.create` API. It composes sitemap navigation, routed fields, rendered command bars, and independent Dataverse readback. This is mutating advanced coverage, outside the existing-synced-booking first run. Validate it separately against the current dependencies and app configuration.

### Contract

The scenario needs an authenticated Dynamics 365 Field Service Mobile session, the `msdyn_timeoffrequest` table in the selected app's sitemap, an accessible list with the English `New` command, and a create form exposing `msdyn_resource`, `msdyn_starttime`, and `msdyn_endtime`. The configured org/tenant must support authenticated server readback and deletion, and the configured resource name must resolve if no resource defaults on the form. Use a dedicated test resource and disposable request; native date/time dialogs must be supported by the device configuration.

The spec first calls `fsm.cleanupDirtyFormBeforeNavigation()`, then `fsm.list.openSitemapTable('msdyn_timeoffrequest')`. It routes the list command bar and executes `/^New$/i`, waits up to 45 seconds for the expected entity, and checks that the create-form ID is empty. It chooses local device dates two days ahead, 09:00–10:00, and calls `fsm.field.set` for the start and end. If the resource is empty, it attempts the resource setter using the configured name. Every attempted field result must report `ok`; the facade does not guarantee every lookup renderer supports that setter. Native date/time picker routes are explicitly allowed through `fsmModal`.

Before saving, the scenario reads form values and requires end after start. It routes the form command bar and calls its rendered `save()`, then waits up to 45 seconds for a record ID. A successful activation alone is not persistence proof. Server polling allows 60 seconds for `/msdyn_timeoffrequests(<created-id>)`, selecting identity, name, dates, duration, status, and resource. Assertions require the captured ID, nonempty name/dates/resource, end after start, nonnegative duration, and `statuscode === 2`. These checks do not assert exact requested timestamps or resource identity; status 2 is this scenario's expectation, not a portable approval-state guarantee.

### Example

For read-only inspection after the scenario has opened its create form, import the public helper explicitly:

```js
import { readCreateFormCapability } from '../src/lib/index.mjs';

const capability = await readCreateFormCapability(fsm.page);
if (!capability.ok || capability.entity !== 'msdyn_timeoffrequest') {
  throw new Error('Expected the Time Off Request form');
}
```

This reads the current form model; it does not create, save, synchronize, or delete a request.

### Effects and recovery

Saving creates a real time-off request and may trigger environment-specific scheduling or business automation. Neither a field read nor Discard reverses a saved request. The scenario does not explicitly bring the device online or invoke manual sync: server connectivity and timely upsync are prerequisites, not consequences of its polling. Hidden API writes must not replace the rendered field/save actions being tested.

The spec's `finally` block deletes only the captured ID through `deleteDataverseRecordWithRetry`, attaches cleanup evidence, and requires `ok`. The helper defaults to eight attempts, retries recognized transport/throttling/service failures with increasing delays, and treats a 404 as already deleted; it does not perform a separate post-delete absence query. When no ID was captured, the spec only attempts dirty-form UI cleanup and attaches its result. A save that succeeded before identity capture failed can therefore leave server data: retain evidence, investigate the owned request, and verify cleanup independently rather than assuming UI cleanup removed it. Server deletion also does not prove the device's offline copy has disappeared.

See [List command bar](#ref-command-list), [Form command bar](#ref-command-form), [Date and time controls](#ref-field-datetime), and [Unsaved changes and leave-page prompts](#ref-dialog-dirty-form).
