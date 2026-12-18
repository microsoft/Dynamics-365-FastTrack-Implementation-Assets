# Foundation, discovery, tooling, and maintenance reference

Reference for the reviewed source checkout.
Documentation coverage is not device validation.
Examples are instructions for an authorized operator, not actions performed
while preparing this manual. All commands run from the repository root.
The source-derived [API](#index-api), [command](#index-commands), and
[configuration](#index-config) indexes complement the semantic contracts here.
An exported helper can be experimental, legacy, or unsupported for a particular
scenario. No agent or skill is required to read this Markdown.

## ref-architecture | Framework architecture
Source modules: `src\lib\index.mjs`, `tests\fixtures.mjs`, `src\lib\core\fsm-connect.mjs`, `src\lib\core\fsm-testkit.mjs`, `tools\check-library-boundaries.mjs`.

### Contract

Playwright Test is the execution engine: it selects tests, creates fixtures,
records steps, evaluates assertions, and produces reports. The normal transport
is Playwright's `chromium.connectOverCDP` into the already-running Android Dynamics 365 Field Service Mobile
System WebView through an ADB forward. It does not launch a desktop browser or
an emulated Dynamics 365 Field Service Mobile application. Android shell operations remain device-adapter
responsibilities. Raw-WebSocket CDP and the legacy Appium-backed `WebView`
primitive are separate, existing surfaces, not interchangeable fixture settings.

The public library composes core facades and the dynamic app model, routers,
registries, and per-surface handlers. Form fields, datasets, lists, command bars,
chrome, dialogs, related content, form components, and sync have distinct routing
responsibilities. Adapters provide device- or customer-specific behavior.
Discovery supplies metadata and capability evidence; evidence and telemetry
modules describe what happened rather than replacing UI actions.

### Example

A spec imports `test` and `expect` from `tests\fixtures.mjs`; it consumes the
provided `fsm` runtime instead of opening another device/CDP session.

### Effects and recovery

Fixture setup prepares the device and attaches to a live customer application.
Consequently, a test can change business data and device state. Keep shared
transport logic in the library, use a dedicated device, and follow
[cleanup](#ref-cleanup). See [public imports](#ref-exports),
[execution](#ref-execution-model), and [architecture decisions](#ref-architecture-decisions).

## ref-exports | Package exports and import boundaries
Source modules: `package.json`, `src\lib\index.mjs`, `src\lib\adapters\adapter-sdk.mjs`, `tools\check-library-boundaries.mjs`, `tools\check-test-framework-boundaries.mjs`.

### Contract

The package declares exactly two package export entry points: the root maps to
`src\lib\index.mjs`, and `./adapter-sdk` maps to the adapter SDK barrel. The package
name is `@field-service-mobile/playwright-testkit`; it is currently private.
These declarations do not establish an npm installation or published project
generator. The supported documentation workflow is a reviewed source checkout.
The shared Playwright test fixture is a repository test module, not a third
package export.

Subsystem `index.mjs` barrels that only re-export declarations share this
entry-point contract. Implementation contracts belong to the declaration's
origin module; the generated source-ownership matrix distinguishes the two.
Barrel paths are not additional package export entry points.

The main barrel includes aliases, utilities, host-side Dataverse helpers, legacy
primitives, and experimental profile helpers as well as current runtime classes.
In particular, `normalizeDataverseOrgUrl` aliases the profile helper's
`normalizeOrgUrl`. A symbol's presence does not mean every action is supported
on every discovered control. Consult its owning contract and the
[API index](#index-api).

### Example

In a repository-root Node ESM program:

```js
import { assertResultOk, readFixtureConfig } from './src/lib/index.mjs';
const { fixture } = readFixtureConfig();
```

In a spec directly under `tests`, use `../src/lib/index.mjs` for framework
imports and `./fixtures.mjs` for the shared `test` extension.

### Effects and recovery

Importing a module is not permission to execute its device or mutation helpers.
Avoid internal deep imports in new consumer tests and do not move reusable
behavior into `tests\lib`. See [boundary checks](#ref-test-boundaries) and
[adapter registration](#ref-pcf-registration).

## ref-execution-model | Execution and concurrency model
Source modules: `playwright.config.mjs`, `tests\fixtures.mjs`, `tests\lib\fixture-cleanup.mjs`, `tests\fixture-cleanup.unit.mjs`.

### Contract

The runner discovers `**/*.spec.mjs` under `tests`, uses one worker,
`fullyParallel: false`, and zero retries. The default test timeout is 180,000 ms;
the default expectation timeout is 30,000 ms. These values reflect one physical
device and potentially slow offline/sync operations. Another CLI process is not
serialized by this configuration: two independently started runs can still
interfere with each other.

The `device` fixture is worker-scoped. `fsm`, `fsmCleanup`, `fsmStep`, and
`fsmModal` are test-scoped. The runtime prepares the device and attaches afresh
for each test, while the dependency cleanup fixture encloses setup and teardown
in `try/finally`. Cleanup actions run last-in-first-out and aggregate errors
instead of stopping after the first rejection.

### Example

```powershell
npx playwright test partner-starter.spec.mjs --list
```

Listing selects/discovers tests without executing their test bodies. Remove
`--list` only when device, environment, and mutation prerequisites are satisfied.

### Effects and recovery

Do not increase workers to accelerate a single-device run. Retries can repeat
real writes, so investigate the first failure before authorizing a repeat.
Page replacement after reconnect requires `fsm.reacquire()`, not a second
concurrent fixture. See [runner configuration](#ref-runner-config),
[fixture lifecycle](#ref-test-fixtures), and [restoration](#ref-cleanup).

## ref-result-contracts | Results, errors, and utility contracts
Source modules: `src\lib\core\result.mjs`, `src\lib\core\util.mjs`, `src\lib\core\text.mjs`, `src\lib\core\guarded-step.mjs`, `tests\result-contract.unit.mjs`.

Internal text helpers keep Markdown table cells on one line, escape literal
backslashes and pipes, and trim trailing URL slashes with a linear scan.

### Contract

`routerSuccess` requires both a nonempty route and a handler. It returns an
object with `ok: true`, `route`, `handler`, `family`, `source`, `evidence`, and
additional supplied details. Defaults are `family: null`, `source: 'runtime'`,
and empty evidence. `routerFailure` requires a reason and returns `ok: false`
with nullable route/family and the same default source/evidence fields.
`actionSuccess(details)` and `actionFailure(reason, details)` are lighter
contracts; they do not supply a handler.

`assertResultOk(result, message)` returns the original result when its `ok` value
is truthy and otherwise throws an ordinary `Error`, appending `result.reason`
when present. A returned failure is not automatically a failed Playwright test.
Other APIs also throw; do not assume all errors are encoded as results.
Guarded execution introduces `UnexpectedFsmDialogError`, carrying evidence, and
`DeviceTransportError`.

### Example

```js
const opened = assertResultOk(result, 'Expected rendered navigation to succeed');
```

`result` here is a result already obtained from the relevant documented action,
not a constructed success substituted for the action.

### Effects and recovery

Keep diagnostic evidence when asserting; do not silently convert failures to
success. `sleep(ms)` only delays; `formatBytes` and `formatDuration` produce
display strings, not validated measurements or waits. See [assertions](#ref-assertions),
[guarded steps](#ref-steps), and [routing diagnostics](#ref-errors-runtime).

## ref-architecture-decisions | Architecture decisions and constraints
Source modules: `src\lib\core\fsm-connect.mjs`, `src\lib\core\cdp-eval-channel.mjs`, `src\lib\core\playwright-eval-channel.mjs`, `docs\test-device-debugging-exception.md`.

### Contract

The shared fixture uses Playwright Test and attaches over CDP to the actual
Android app WebView. Page facades depend on an eval-channel seam rather than a
specific mobile driver; raw-CDP channels remain available for advanced callers.
Routers and handlers own reusable rendered-surface behavior.

ADB and an authorized dedicated device are required. Appium does not remove
those requirements. Corporate debugging restrictions are an authorization
boundary, not something the testkit bypasses. Android is the built-in backend.

### Example

Use the public fixture for ordinary specs and an eval-channel contract when
maintaining a page facade. Do not copy direct transport actions into tests.

### Effects and recovery

ADB and remote debugging expose privileged access. Obtain the appropriate
permission and remove exposure afterward. See [architecture](#ref-architecture),
[compatibility](#ref-compatibility), and [device preparation](#guide-device).

## ref-fixture-config | Local fixture configuration
Source modules: `src\lib\core\fixture-config.mjs`, `config\fixture.example.json`, `tests\fixture-config.unit.mjs`, `tests\fixtures.mjs`.

### Contract

`resolveFixturePath(explicit)` selects the first nonempty explicit argument or
`FSM_FIXTURE_CONFIG`; otherwise it checks `config\fixture.local.json`. An
explicitly selected missing file throws `Fixture configuration not found`;
it never silently falls back. When the local default is also absent, resolution throws with instructions
to copy the public template; bundled samples are never selected automatically. Paths are resolved against the
process working directory.

`readFixtureConfig(explicit)` synchronously reads the selected file, parses JSON,
and returns `{ path, fixture }`. It rejects non-object configuration and missing/placeholder/non-hostname
`org.url` values before returning. It does not merge files, expand environment
variables inside JSON, validate GUIDs, or enforce other scenario-specific fields. Read/JSON errors propagate. Required-value
checks therefore belong to each consuming scenario.

### Example

```powershell
$env:FSM_FIXTURE_CONFIG = 'config\fixture.local.json'
npx playwright test partner-starter.spec.mjs --list
```

Prepare that local file from the public template and review its values before
executing any test. Discovery alone does not validate those values.

### Effects and recovery

Use the [customer configuration guide](#guide-configure) to replace only the
placeholders needed by the selected scenario. A stale working directory can select the wrong default file.
Use an explicit reviewed path for controlled runs; do not print the entire
fixture into logs. See [sections](#ref-config-sections),
[environment settings](#ref-environment), and [local files](#ref-local-files).

## ref-config-sections | Fixture configuration sections
Source modules: `config\fixture.example.json`, `tools\arrange-m4-inspection.mjs`, `tools\ensure-inspection-template.mjs`, `src\fixtures\seed-upsync-bookings.py`, `tests\fixtures.mjs`.

### Contract

The public template documents distinct scenario inputs:

| Section | Meaning and safe use |
|---|---|
| `org` | Host/URL, app ID, unique name, tenant ID, and cache name. Consumers differ: some normalize a host to HTTPS; deep-link builders expect their own documented shape. |
| `resource` | Bookable-resource identity and display/user names; not a substitute for authenticating the intended mobile user. |
| `statuses` | Scheduled, Traveling, InProgress, Completed, and Canceled booking-status IDs. Template values are samples requiring environment verification. |
| `target` | Existing Booking ID/name, customer, timing, and rendered-row identity hints for scenarios that need them. |
| `journey` | Explicit lifecycle-mutation consent and journey settings such as note text, name prefix, and relaunch delay. Template consent is `false`; delay is 5,000 ms. |
| `controls` | Specialist NTE and map Work Order IDs with scenario-specific data requirements. |
| `applicationInsights` | Optional customer resource group/app for explicit query CLI `--config` inputs; flags and environment override file values. |
| `report` | Customer-approved `organizationLabel` for optional document generation. |

### Example

For NTE acceptance, the template calls for enabled not-to-exceed behavior and an
exact Price NTE limit of 100. The map scenario needs non-null latitude and
longitude. Both records must remain in the assigned user's offline scope; the
template recommends a Scheduled technician booking in today's/next-seven-day
window. These are fixture requirements, not automatic seed operations.

### Effects and recovery

Inspection arrangement requires `org.url`, `org.tenantId`, and `resource.id`;
template preparation needs the first two. Consent flags are not global
Dataverse firewalls: unrelated tools can write without consulting `journey`.
See [data commands](#ref-cli-data), [hydration](#ref-hydration), and
[mutation safety](#guide-data).

## ref-environment | Environment variables
Source modules: `src\lib\core\fixture-config.mjs`, `src\lib\device\android-device-adapter.mjs`, `src\lib\device\device-adapter-factory.mjs`, `src\lib\core\fsm-connect.mjs`, `src\lib\adapters\registry.mjs`, `tests\sync-wait.spec.mjs`, `tools\run-upsync-report.mjs`, `tools\offline-profile-advisor.mjs`, `src\lib\discovery\offline-profile.mjs`.

### Contract

Environment values are strings interpreted by individual consumers; there is no
single `.env` loader or global precedence engine in these modules. The
[configuration index](#index-config) is the source-derived variable inventory.
Important consumer-specific rules are:

| Variable | Consumer semantics |
|---|---|
| `FSM_FIXTURE_CONFIG` | File selection after an explicit function argument; missing configured file is an error. |
| `FSM_DEVICE_PLATFORM` | Factory default `android`; normalized to lowercase. No built-in iOS factory. |
| `ADB`, `DEVICE_SERIAL`, `APP_PKG` | Android binary, device, and package overrides; constructor arguments take precedence. |
| `FSM_ADB_COMMAND_TIMEOUT_MS` | Default 30,000 ms; must be finite and at least 1,000 ms, then truncated. |
| `FSM_CDP_PORT` | Normal fixture attachment default 9222, converted with `Number`. |
| `FSM_PRESERVE_ADB_FORWARDS` | Only string `1` enables preservation by default. |
| `FSM_CONTROL_ADAPTERS` | Adapter module path after explicit loader option. |
| `FSM_SYNC_TIMEOUT_MS`, `FSM_SYNC_POLL_MS` | Sync-wait spec positive integers; defaults 600,000 and 2,000 ms. |
| `FSM_UPSYNC_*` | Explicit upsync wrapper configuration; see its command contract. |
| `DATAVERSE_TOKEN` | Sensitive bearer-token override; never log it. |
| `DATAVERSE_AUTH` | Profile helper authentication selection: `auto`, `msal`, `az`, or `none`. |

### Example

```powershell
$env:FSM_PRESERVE_ADB_FORWARDS = '1'
$env:FSM_SYNC_TIMEOUT_MS = '900000'
```

These settings affect only consumers that read them; neither makes a device
ready nor proves data hydration.

### Effects and recovery

PowerShell environment changes survive for that shell's later child processes.
Clear one-off settings after a run. Profile advisor variables such as `ORG_URL`
and `OFFLINE_PROFILE_ID` are not universal fixture overrides; workflow resolution
also has specialized fallbacks. Treat identifiers, usernames, URLs, cache paths,
and telemetry join keys as sensitive context. See [local files](#ref-local-files),
[profile commands](#ref-profile-commands), and [setup diagnostics](#ref-errors-setup).

## ref-runner-config | Playwright configuration
Source modules: `playwright.config.mjs`, `tests\fixtures.mjs`, `tests\upsync-onsave.spec.mjs`, `package.json`.

### Contract

The configuration sets `testDir` to `tests`, matching only `.spec.mjs` files.
It uses list and HTML reporters; HTML opens only on explicit request and is
written to `playwright-report`. Playwright's output directory is `test-results`.
The shared fixture separately manages tracing against the attached context:
there are no browser-launch projects, browser download requirements implied by
this file, or desktop `page` fixture substitutions for Dynamics 365 Field Service Mobile.

Default worker count, retries, test timeout, and assertion timeout are described
in [execution](#ref-execution-model). A spec can override its timeout.
For example, `sync-wait` reserves its requested wait plus 60 seconds; the upsync
wrapper uses its normalized matrix timeout. This means the 180-second default
does not bound every tool or test.

### Example

```powershell
npx playwright test partner-starter.spec.mjs --list
npm run test:report
```

`test:report` opens an existing report; it does not rerun or certify its tests.

### Effects and recovery

CLI arguments can override runner settings. Do not override workers/retries
without accounting for physical-device exclusivity and repeated writes.
Report directories can contain earlier or overwritten content; identify the
intended run before sharing. Not every spec consumes the shared `fsm` fixture:
readiness and the raw-CDP upsync wrapper have their own execution paths.
See [test commands](#ref-cli-tests), [evidence commands](#ref-cli-evidence), and
[fixture options](#ref-fixture-options).

## ref-local-files | Local files and secrets
Source modules: `.gitignore`, `config\fixture.example.json`, `config\control-adapters.example.mjs`, `src\lib\adapters\registry.mjs`, `src\lib\core\fixture-config.mjs`, `tools\evidence-bundle.mjs`.

### Contract

Local fixture JSON and `config\control-adapters.local.mjs` are ignored.
The latter is executable customer code, not declarative data: the adapter loader
imports it into the host process. It accepts a named `controlAdapters` export
or a default export, normalizes single objects/arrays, and reports import failures
as `{ ok: false, path, adapters: [], error }`. A missing adapter file instead
returns success with an empty list, including when a configured path is absent.
The shared fixture treats actual import failures as fatal.

Ignored run directories include artifacts, evidence bundles, Playwright output,
local artifacts, benchmark/storyboard/battery output, and PCF loop reports.
Ignoring a file prevents routine tracking, not disclosure through copied
folders, logs, screenshots, traces, or attachments. `.env` files are ignored
but are not automatically loaded by the fixture resolver.

### Example

Keep sanitized templates in source control and real identifiers only in reviewed
local files. Supply `FSM_CONTROL_ADAPTERS` only for a trusted module.

### Effects and recovery

Adapter imports can execute arbitrary host-side module code. Review them before
running tests. Authentication caches are private state, not support attachments.
The evidence bundler copies supplied paths without content redaction, so never
include secret/config/cache directories. See [privacy](#guide-safety),
[adapter registration](#ref-pcf-registration), and [evidence packaging](#ref-cli-evidence).

## ref-test-fixtures | Shared Playwright fixtures
Source modules: `tests\fixtures.mjs`, `tests\lib\fixture-cleanup.mjs`, `tests\lib\fixture-metadata.mjs`, `tests\fixture-cleanup.unit.mjs`.

### Contract

Import `test` and `expect` from `tests\fixtures.mjs` for ordinary connected
specs. `device` is the worker-scoped adapter; `fsm` is a test-scoped
`FsmTestkit` bound to the current page, eval channel, metadata catalog,
facades, routers, lifecycle, network, notifications, and business helpers.

The `fsm` fixture loads configuration before calling `device.prepare()`.
Missing/malformed explicit configuration fails without preparing the device
or attaching to the application. The worker-scoped adapter may already have
enumerated devices; this is not a promise of zero ADB reads.
`fsmCleanup` holds teardown actions. `fsmStep` and `fsmModal` wrap guarded
execution and expected-dialog scopes.

Setup prepares the device, reads fixture configuration, attaches to Dynamics 365 Field Service Mobile,
settles configured lifecycle prompts, starts UI monitoring, captures
presentation context, starts optional tracing/recorders, loads customer
adapters, and constructs the runtime. Metadata attachment is wired through
the catalog's load callback; enabling it is not itself an unconditional
eager metadata download.

### Example

```js
import { test, expect } from './fixtures.mjs';

test('connected FSM exposes a live page', async ({ fsm, fsmStep }) => {
  await fsmStep('Check current page', async () => {
    expect(fsm.page.isClosed()).toBe(false);
  });
});
```

### Effects and recovery

The fixture produces lifecycle/UI-policy, reproduction, resource, normalized
facts/summary/insights, and failure evidence where capture succeeds.
`fsm.reacquire()` returns the active page and rebuilds/rebinds runtime surfaces
when the page changes; previously retained handler/page references may be stale.
Dependency cleanup survives setup failure, while later evidence capture is
best-effort in several places. See [options](#ref-fixture-options),
[steps](#ref-steps), and [cleanup](#ref-cleanup).

JavaScript `alert`/`confirm`/`prompt` dialogs on attached context pages are
automatically dismissed by the fixture's page listener. This differs from
routed native/DOM dialog handling and is not proof every unexpected modal is
detected or failed. Do not rely on that listener as an assertion of business
intent or add a competing per-test handler.

## ref-fixture-options | Fixture options
Source modules: `tests\fixtures.mjs`, `src\lib\core\fsm-ui-policy.mjs`, `src\lib\evidence\webview-console-capture.mjs`.

### Contract

The extension declares five options. `fsmAttachMetadata`, `fsmTraceEnabled`,
and `fsmTraceSnapshots` default to `true`. `fsmConsoleCapture` defaults to `false`; `fsmUiPolicy` defaults to an empty
object that is normalized to the standard policy. Trace start includes
screenshots and the chosen snapshot setting. Turning snapshots off does not
disable screenshots; turning tracing off does not disable every other evidence
capture.

Console recorders attach to the initial page and subsequently
reacquired pages. Recorder data is flushed before potentially stalled closeout
work. Capture failures, unsupported tracing, or console capture errors can be
caught rather than failing the functional action. Absence of an attachment is
therefore not evidence of zero activity.

### Example

```js
test.use({
  fsmTraceSnapshots: false,
  fsmConsoleCapture: true,
  fsmUiPolicy: { notifications: { mode: 'preserve' } },
});
```

### Effects and recovery

More capture increases output size, collection overhead, and privacy exposure.
Console files can contain identifiers and application data.
Preserving notifications can leave an intentional blocker for the scenario to
resolve; it does not disable guarded-step dialog checks. Use narrow policies
for negative tests and restore normal defaults outside their scope.
See [UI policy](#ref-ui-policy), [evidence](#ref-evidence-model), and
[local files](#ref-local-files).

## ref-steps | Guarded steps and expected modals
Source modules: `src\lib\core\guarded-step.mjs`, `tests\fixtures.mjs`, `tests\guarded-step.unit.mjs`.

### Contract

`fsmStep(title, body, { allowDialogs })` uses Playwright steps and checks
unexpected native/WebView dialogs before, during, and after the body. Default
poll intervals in the underlying guard are 300 ms for WebView and 5,000 ms for
native dialogs. Blocking progress dialogs are excluded from unexpected-dialog
failure classification. Allowances accept route strings or matcher objects;
they apply inside that step, not permanently.

`fsmModal(title, { route, routes }, body)` requires at least one expected route.
The body receives `step` for nested report steps. The scope allows the dialog
while actions occur but its final guard checks without allowances: close the
modal before returning. Allowing `dialog-script-error` also scopes expected
script-error handling in the UI policy.

### Example

For a normal guarded read, the callback can return its result:

```js
const context = await fsmStep('Read current form context',
  () => fsm.form.context());
expect(context.entity).toBe('bookableresourcebooking');
```

An expected-modal body additionally owns triggering, asserting, and resolving
its expected dialog; the scope does not create or dismiss one for you.

### Effects and recovery

Unexpected dialogs persist bounded incident evidence and throw.
Device-state probes distinguish disconnection from adapter-read failure using
a short grace period. Racing the action against monitors does not forcibly
cancel arbitrary promises inside a test body. Stop further mutations after a
guard failure. The fixture's expected-script-error callback dereferences
`fsm.uiPolicy`; the initial runtime construction does not explicitly supply
that member, whereas the page-replacement binding does. Review that binding
before relying on an expected-script-error scope on the initial page; this
manual does not claim that path was freshly validated. See [results/errors](#ref-result-contracts),
[UI policy](#ref-ui-policy), and [dialogs](#ref-dialogs).

## ref-assertions | Assertions and read-only oracles
Source modules: `src\lib\core\result.mjs`, `tests\result-contract.unit.mjs`, `tools\check-test-framework-boundaries.mjs`, `tests\sync-wait.spec.mjs`, `tests\upsync-onsave.spec.mjs`.

### Contract

Use the shared `expect` for ordinary equality, locator, and polling assertions.
Assert returned `ok`/`reason` values or call `assertResultOk`; awaiting a
router/action alone may return a failure object without throwing. A rendering
assertion proves visible state, a local offline read proves local availability,
and a host Dataverse read proves server state. None is automatically equivalent
to the others.

Actions under test must operate rendered controls/commands through framework
handlers. `page.evaluate` and Xrm reads can inspect context or independently
confirm hydration, but must not set the field, save, navigate with
`Xrm.Navigation.openForm`, or replace a human action being tested. The boundary
checker rejects several known shortcuts, but passing a regex-based check does
not establish that every test respects this principle.

### Example

Use a bounded `expect.poll` around a documented readback when waiting for a
specific postcondition. Name whether the assertion concerns the UI, offline
database, or server; keep the logical record identity constant across them.

### Effects and recovery

Avoid fixed sleeps as proof of completion. Polling should be read-only and have
an explicit timeout, because retries of writes can duplicate business effects.
On timeout preserve the last observed state rather than treating missing data
as success. See [hydration](#ref-hydration), [data diagnostics](#ref-errors-data-sync),
and [test-boundary rules](#ref-test-boundaries).

## ref-ui-policy | UI policy and lifecycle prompts
Source modules: `src\lib\core\fsm-ui-policy.mjs`, `src\lib\core\fsm-lifecycle-prompts.mjs`, `tests\fixtures.mjs`, `tests\fsm-ui-policy.unit.mjs`, `tests\lifecycle-prompts.unit.mjs`.

### Contract

Default notification mode is `auto-dismiss`, for `configuration-reload`,
`offline-ready`, `dataverse-capacity-warning`, and `data-refresh`. Alternative
mode `preserve` records without auto-dismissal. An explicitly supplied `types`
array replaces the default list, including an empty array. Script-error modes
are `fail` (default), `ignore`, and `wait`; unsupported mode names throw during
normalization.

`wait` means at least one script error must be observed before policy
satisfaction, not “wait forever without failing.” `ignore` still detects,
records, and attempts dismissal. In the fixture, an unexpected error under
`fail` persists evidence and closes connected CDP browser sessions to interrupt
the in-flight action, leaving the app itself untouched. Scoped
`allowScriptErrors(fn)` marks expected observations rather than turning off
monitoring.

### Example

```js
test.use({
  fsmUiPolicy: {
    notifications: { mode: 'auto-dismiss', types: ['offline-ready'] },
    scriptErrors: 'fail',
  },
});
```

### Effects and recovery

Startup settling defaults to 30 seconds with a 1.5-second quiet window.
The monitor defaults to 250-ms polling and records its own inspection errors.
Prompt classification uses specific English text/button patterns. Reload and
Refresh are rendered application actions that may replace pages and trigger
follow-up overlay cleanup; they are not harmless log acknowledgements.
Policy satisfaction is checked during teardown and can fail an otherwise
passing body. See [expected modals](#ref-steps), [dirty forms](#ref-dialog-dirty-form),
and [localization limits](#ref-compatibility).

## ref-cleanup | Cleanup and state restoration
Source modules: `tests\lib\fixture-cleanup.mjs`, `tests\fixtures.mjs`, `tests\fixture-cleanup.unit.mjs`, `src\lib\core\playwright-mobile-overlays.mjs`.

### Contract

`fsmCleanup.add(label, action)` registers a callback. `run()` removes the
current registration list, executes it in reverse order, and throws
`AggregateError` containing labeled causes after attempting every action.
There is no general per-action timeout, retry, or transactional rollback in
`FixtureCleanup`; individual owners add bounds where needed.

The fixture registers manifest finalization, device cleanup, CDP disconnection,
UI-monitor stop, network restoration, and active measurement stop. Dependency
cleanup runs even when setup fails after device preparation. Normal runtime
closeout first flushes recorders and attempts dirty-form cleanup for up to
30 seconds; a closed page is recorded as skipped, not as proof the form was
clean. Browser close is bounded at 30 seconds and trace stop at 60 seconds.

### Example

```js
fsmCleanup.add('scenario network restoration', async () => {
  const restored = await fsm.network.restore();
  assertResultOk(restored, 'Scenario network restoration failed');
});
```

Import `assertResultOk` from the public library. Registering a network callback
does not provide automatic business-data rollback.

### Effects and recovery

`fsm.expectAndDiscardUnsavedChanges()` waits for an already-triggered native
Unsaved changes dialog; it does not initiate navigation. It waits up to
30 seconds, confirms Discard changes, then looks for a leave-page OK action
for up to five seconds. Its outer `ok: true` does not require a successful
`leavePrompt` result: inspect that nested outcome if the scenario requires the
second prompt. Automatic dirty-form cleanup also treats unavailable form
context as not dirty before doing non-discard overlay cleanup; this is not
proof that pending changes were absent.

After edits, trigger and handle the appropriate discard flow, resolving prompts
before proceeding with navigation. Network cleanup failure is surfaced,
not silently accepted. Saved records, completed Bookings, created Notes, and
published configuration are not undone by fixture shutdown. Hard termination
can bypass all callbacks: verify network, dirty forms, device settings, and
business-data cleanup manually before reusing the device. See
[data safety](#guide-data), [offline transitions](#ref-offline-transitions), and
[diagnostics](#ref-errors-data-sync).

## ref-metadata | App metadata catalog
Source modules: `src\lib\discovery\app-metadata-catalog.mjs`, `src\lib\discovery\mobile-control-catalog.mjs`, `tests\dynamic-app-model.unit.mjs`, `tests\fixtures.mjs`.

### Contract

`AppMetadataCatalog` holds a page, loader, options, optional `onLoaded` callback,
cached `manifest`, and in-flight `loading` promise. `load()` reuses the cached
manifest, or the in-flight non-refresh request; `{ refresh: true }` requests a
new load. A connected page is required when loading. Normalization lowercases
logical names, strips braces/lowercases form/view IDs, and organizes tables,
attributes, forms, views, and controls. The original source result is retained.
The manifest's `ok` reflects the source's truthiness; consumers must inspect it.

`table(name)` loads and throws if missing. Synchronous `getTable` and `getField`
do not load: absence returns `null`. Dataset lookup methods select the
custom-subgrid category/route, optionally restricted to table/form, and use
case-insensitive control names.

### Example

```js
const manifest = await fsm.metadata.load();
const table = await fsm.metadata.table('bookableresourcebooking');
```

For code not already holding the fixture runtime, construct the catalog with a
connected page and use the same methods.

### Effects and recovery

`bindPage(page)` changes the page reference, not the cached manifest. Refresh
after relevant app/schema changes; avoid concurrent forced refreshes when a
single stable snapshot is needed. Metadata loading issues reads against the
selected app and can collect sensitive schema and identity context.
See [mobile catalog](#ref-mobile-catalog), [inventory](#ref-app-inventory),
and [dynamic tables](#ref-dynamic-model).

## ref-mobile-catalog | Mobile control catalog
Source modules: `src\lib\discovery\mobile-control-catalog.mjs`, `src\lib\discovery\app-metadata-catalog.mjs`, `tests\mobile-control-catalog.unit.mjs`, `tests\f2-mobile-control-catalog.spec.mjs`.

### Contract

`readMobileControlCatalog(page, options)` starts from the connected app,
resolves app components, reads entity metadata and selected forms/views,
and classifies configured controls. It loads customer adapters using the
optional `adapterPath`. Configured implementation names, DOM/client-API
identities, route classification, known first-party specialists, and registered
adapters provide different evidence; none should be silently substituted for
another when diagnosing a mismatch.

The catalog's support labels include supported, adapter-required, planned,
and unknown. Those labels are a classification map, not a fresh execution of
every handler method. Some classification labels retain older backlog wording;
check the owning implemented router/handler and its focused tests before
concluding an entire family is unavailable or fully supported. Gap priorities
distinguish Field Service first-party, platform, legacy class IDs, and
customer/unknown PCFs.

### Example

Use `npm run test:control-catalog` only on a prepared dedicated device and
review the attached catalog for the selected Dynamics 365 Field Service Mobile app. Supply that sanitized
catalog to adapter scaffolding when choosing an exact configured PCF.

### Effects and recovery

This is metadata discovery, not control mutation acceptance. App-wide form XML
and runtime identity context can be large and private. Missing registration can
legitimately yield adapter-required controls. Do not broaden analysis to every
PCF in the organization. See [metadata](#ref-metadata),
[capability probes](#ref-capability-discovery), and [scaffolding](#ref-cli-pcf).

## ref-capability-discovery | Control and command discovery
Source modules: `src\lib\discovery\control-capability.mjs`, `src\lib\discovery\command-surface.mjs`, `src\lib\routers\control-routing.mjs`, `tests\command-surface.unit.mjs`, `tests\control-routing.unit.mjs`.

### Contract

`readControlCapabilities({ form, controls, native })` reads form structure,
correlates attribute/control names, native-mode probes, and DOM identities,
and returns routed rows plus unbound controls and type counts. No form returns
`{ ok: false, reason: 'no-form', structure }`. A route is evidence of a match,
not proof that an editing method is safe on the current record.

`focusRepresentativeControls(context, capabilities, maxPerType = 1)` focuses
bounded representatives. It intentionally skips datetime, option-set, lookup,
and date/time-mode controls when focus would open a picker/flyout. Cleanup
attempts native cancel, Escape, and a short settle after focus; notification
state is read afterward. Command inventories describe rendered commands and
their availability; listing “Delete” is not an instruction to invoke it.

### Example

```js
const capabilities = await readControlCapabilities({
  form: fsm.form, controls: fsm.controls, native: fsm.native,
});
```

Import the helper from the public library and check `capabilities.ok` before
using its collections.

### Effects and recovery

Even focus discovery changes focus and can expose validation or overlays.
Use a suitable test record; do not run broad exercise helpers against arbitrary
customer forms. Discovery cleanup is best-effort, so inspect blockers before
continuing. See [control routing](#ref-control-routing),
[rendered commands](#ref-command-routing), and [runtime diagnostics](#ref-errors-runtime).

## ref-app-inventory | Model-driven app inventory
Source modules: `src\lib\discovery\model-driven-app-inventory.mjs`, `tests\model-driven-app-inventory.unit.mjs`, `tools\offline-profile-advisor.mjs`.

### Contract

`resolveModelDrivenApp(opts)` requires `orgUrl` plus `appId` or
`appUniqueName`; ID takes precedence. GUIDs are checked and normalized.
Unique-name resolution requires exactly one match, rejecting none or multiple.
This host-side inventory uses authenticated Dataverse requests rather than
assuming the connected mobile user's visible form is the whole application.

`getModelDrivenAppInventory(opts, { request, maxConcurrency = 6 })` reads
selected-app component IDs, tables/attributes/relationships, forms, views,
workflows, web resources, charts, sitemaps, and command-related material.
Referenced form libraries and deployed PCF resources are resolved from those
forms; unrelated organization-wide PCF bundles are not the analysis scope.
Legacy entity ribbon reads retry timeout/abort once with longer timeouts and
retain per-ribbon error status.

### Example

An authorized analysis program can pass `appUniqueName: 'msdyn_FSMobile'`
alongside reviewed connection settings, then call
`buildModelDrivenAppInventorySummary(inventory, { appAlias: 'Test FSM' })`.
Default summaries omit selected source identifiers unless explicitly requested.

### Effects and recovery

This reads potentially sensitive customization code/XML and incurs server load.
Fixed query bounds and per-source failures mean an inventory is not an exhaustive
proof that all dependencies were found. Preserve unresolved/error entries.
See [dependency graphs](#ref-dependency-graph), [profile analysis](#ref-profile-analysis),
and [telemetry/privacy](#guide-safety).

## ref-dependency-graph | App dependency graphs
Source modules: `src\lib\discovery\app-dependency-graph.mjs`, `src\lib\discovery\offline-usage-recommendations.mjs`, `tests\app-dependency-graph.unit.mjs`.

### Contract

`buildAppDependencyGraph(appInventory, profileInventory)` combines selected-app
inventory with profile scope. Its evidence scanners identify form-bound fields,
layout references, subgrids/relationships, FetchXML roots/links/projections/
filters/sorts, PCF bindings/manifests, and known table/column tokens in code and
rules. Evidence records source and direct/indirect context. Summaries and usage
recommendations are separate transformations of that graph.

Static token scans are not execution analysis. A PCF's status can explicitly
be `bundle-unavailable`, `dynamic-unresolved`, or
`static-token-scan-completed`. Dynamic attribute/record access, generated query
strings, inaccessible bundles, and ambiguous references remain unresolved.
An offline-profile table classified outside visible app scope is a review
candidate, not a safe deletion.

### Example

```js
const graph = buildAppDependencyGraph(appInventory, profileInventory);
const summary = buildDependencyGraphSummary(graph);
```

Both inventory variables must come from the corresponding documented inventory
helpers; do not invent missing dependencies as empty successful evidence.

### Effects and recovery

Graph construction is local analysis of supplied data; acquisition may have
required authenticated reads. It neither edits forms nor removes columns.
Keep dependency uncertainty with the report, and review scripts, commands,
relationships, security, and offline journeys before proposing profile changes.
Any relationship to M9 benchmarking remains experimental.
See [app inventory](#ref-app-inventory), [analysis](#ref-profile-analysis),
and [candidate safeguards](#ref-profile-candidates).

## ref-profile-inventory | Offline-profile inventory and assignment
Source modules: `src\lib\discovery\offline-profile.mjs`, `src\lib\discovery\offline-profile-advisor.mjs`, `src\lib\benchmarking\offline-profile-device-hooks.mjs`, `tests\offline-profile.unit.mjs`.

**Experimental; outside the supported first-run path.**

### Contract

Profile listing/name resolution, user lookup by domain, and current-assignment
reads are host-side Dataverse operations. Name/domain lookup requires exactly
one match. Returned user records include ID, optional names, and nullable
profile. GUID inputs are validated before identity-specific requests.
`getOfflineProfileInventory` reads the selected profile and its items/filter
metadata for analysis, not the device's actual hydrated rows.

`setUserOfflineProfile({ userId, profileId, ...connection })` PATCHes the real
`systemuser.mobileofflineprofileid` lookup and then reads the user back.
`setUserOfflineProfileByName` resolves both identities before that mutation.
These low-level helpers do not themselves require approval evidence, verify
non-production status, establish dedicated-user ownership, or publish an app.

### Example

Prefer read-only `getUserOfflineProfile` while documenting the baseline
assignment. Retain the original exact profile ID privately before authorizing
any switch. Never use a production technician identity for exploratory work.

### Effects and recovery

Assignment changes affect the user's next mobile behavior and can interact
with app-profile links and other users of that app. The assignment switcher
requires an existing original profile so it has something to restore; it
throws if none exists. API permission/authentication failures are not bypassed.
Use dedicated identities/control/candidate scope and verify restoration by
readback. See [candidate copies](#ref-profile-candidates),
[benchmark hooks](#ref-profile-benchmarks), and [data diagnostics](#ref-errors-data-sync).

## ref-profile-analysis | Profile analysis and recommendations
Source modules: `src\lib\discovery\offline-profile-advisor.mjs`, `src\lib\discovery\offline-fetchxml-analyzer.mjs`, `src\lib\discovery\offline-usage-recommendations.mjs`, `src\lib\discovery\offline-volume-analysis.mjs`, `tests\offline-profile-advisor.unit.mjs`, `tests\offline-volume-analysis.unit.mjs`.

**Experimental; outside the supported first-run path.**

### Contract

Analysis combines profile-item distribution criteria, selected-column metadata,
configured filters, and optional selected-app dependency evidence.
`parseSelectedColumns` distinguishes unspecified, all, explicit, and unknown
formats; JSON strings, attribute/column XML, and delimited names have different
parsing paths. Unrecognized XML preserves a warning rather than proving a
narrow projection.

FetchXML review describes query shape and conservative recommendations;
usage recommendations incorporate direct/indirect/unresolved app evidence.
Optional `measureOfflineFilterVolumes` runs bounded connected row-count
measurements, after which `applyVolumeMeasurements` enriches the analysis.
An online count does not reproduce the mobile user's security, server
normalization, related-row expansion, local storage footprint, or sync duration.
Advisor reports redact selected identifiers by default, not every possible
reference inside all supplied content.

### Example

Run the advisor without `--measure-volume` for the initial metadata-only review;
select the app explicitly if usage-scoped recommendations are needed.
See [profile commands](#ref-profile-commands) for parsed options.

### Effects and recovery

Analysis does not remove tables/columns or apply hints. Read-only acquisition
still requires authorized Dataverse access and can be costly. Treat confidence
and unresolved dependencies as decision inputs; “not observed” is not “unused.”
Before benchmarking, create a platform-normalized control and an approved
candidate with a recorded rollback path. See [dependencies](#ref-dependency-graph),
[candidates](#ref-profile-candidates), and [decision limits](#ref-profile-decisions).

## ref-profile-candidates | Solution copies and candidate preparation
Source modules: `src\lib\discovery\offline-profile-candidate.mjs`, `src\lib\discovery\offline-profile-solution-copy.mjs`, `tests\offline-profile-candidate.unit.mjs`, `tests\offline-profile-solution-copy.unit.mjs`.

**Experimental; outside the supported first-run path.**

### Contract

Two strategies exist. `prepareOfflineProfileCandidate` invokes
`CloneMobileOfflineProfile`, waits for stable items, optionally replaces the
target item, and compares configured fields to source. Approval evidence and
different source/candidate names are required. The platform controls the actual
clone name; the requested candidate name is a local label. Passing a known
candidate ID verifies reuse rather than discovering duplicates by that label.
Verification recognizes specific platform-normalized null fields and omitted
platform-generated managed items; it is not byte identity.

The solution-copy strategy exports through a temporary solution, remaps only
profile/item/association IDs, removes entity components/dependencies, imports an
independent copy, and can reimport its changed filter under stable copy IDs.
It may create the testkit publisher. Import uses unmanaged-customization
overwrite and workflow-publish options. App link changes explicitly call
`PublishXml`; they are not read-only analysis.

### Example

Use `cloneOnlyMutation()` for a normalized control and
`inspectionLateMaterializeMutation()` only for the approved inspection candidate.
The latter adds `latematerialize="true"` and rejects conflicting root values.

### Effects and recovery

Keep Dynamics 365 Field Service Mobile closed during assignment, copy, link, and publish changes. App linkage
is shared configuration, so even a dedicated user is insufficient isolation
without a dedicated app/environment or equivalent approved safeguards.
Low-level delete-copy functions accept exact IDs without independently proving
ownership; stale cleanup uses name prefixes. Record exact created IDs privately,
restore original user/app links, verify readback, and only then delete owned
copies. Clone validation does not imply publish readiness.
See [workflow](#ref-profile-modes) and [commands](#ref-profile-commands).

## ref-profile-modes | Execution modes and workflow plans
Source modules: `src\lib\discovery\offline-profile-execution-modes.mjs`, `tools\offline-profile-workflow.mjs`, `src\lib\benchmarking\offline-profile-benchmark-runner.mjs`, `tests\offline-profile-execution-modes.unit.mjs`.

**Experimental; outside the supported first-run path.**

### Contract

Normalized modes are `analyze`, `benchmark-fetchxml`, and
`validate-candidate`; aliases are `report`, `benchmark`, and `validate`.
`buildOfflineProfileExecutionPlan` returns a schema-versioned local description
of purpose, stages, required inputs, policy, and outputs. A plan describes
intended safeguards; it does not authenticate, enforce environmental isolation,
or prove completion of listed stages.

The CLI dispatches analyze to the read-only advisor. Real benchmark mode
creates one working copy, measures it as the normalized control, changes that
same copy, measures the candidate phase, then restores. Validation adds the
primary journey or supplied journey specs and emits a human recommendation.
`--plan-out` names the output report; in these executable branches it is not
a dry-run switch. Use explicit `--dry-run` to simulate benchmark/validation.

### Example

```powershell
npm run profile:optimize -- --mode benchmark-fetchxml --dry-run --plan-out artifacts\offline-profile\simulation.json
```

### Effects and recovery

Real modes require explicit approval evidence and a data-state label; they can
change assignment, import/publish app configuration, terminate/relaunch Dynamics 365 Field Service Mobile,
and delete working copies. The CLI resolves user identity through WhoAmI; it
does not prove that identity is dedicated or that the org is non-production.
Benchmark and validation results never automatically promote configuration.
See [candidate scope](#ref-profile-candidates), [measurements](#ref-profile-benchmarks),
and [CLI limitations](#ref-profile-commands).

## ref-profile-benchmarks | Profile benchmark drivers
Source modules: `src\lib\benchmarking\offline-profile-sync-benchmark.mjs`, `src\lib\benchmarking\offline-profile-device-hooks.mjs`, `src\lib\benchmarking\offline-profile-benchmark-runner.mjs`, `tests\offline-profile-sync-benchmark.unit.mjs`, `tests\offline-profile-device-hooks.unit.mjs`.

**Experimental; outside the supported first-run path.**

### Contract

The benchmark accepts exactly two ordered roles, baseline then candidate,
with safe labels. Sync types are unique nonempty selections from `initial`,
`grid`, `delta`, and `single-record`; the generic library default includes all
four, while the workflow CLI defaults to initial only. Driver validation
requires profile selection, matched-context capture, preparation, network
bracketing, trigger/completion, storage, hydrated-record, and sync-error readers.
Each measurement closes its network bracket even when trigger/wait fails.

Matched-context comparison requires stable device/user/data/network evidence.
The device hook's data fingerprint is supplied by the caller; a constant CLI
label is not an independently measured data hash. Hooks require observing sync
start before accepting idle. Delta/single-record need injected server-change
behavior; grid/delta need a Check-for-updates hook. The CLI does not supply all
of these scenario hooks.

### Example

Use focused, matched control/candidate measurements and repeat only when
variance prevents comparison. The generic measurement loop does not add a
statistical repetition policy automatically.

### Effects and recovery

`cleanInitial` defaults to false: an “initial” hook can measure a cold-launch
sync rather than a wiped complete hydration. Enabling clean initial can clear
app data. Hydrated-record defaults can be null and default error readers empty,
so inspect actual channel coverage. Workflow `finally` restores assignment/app
links and cleans copies, but close failures can require manual restoration.
See [decisions](#ref-profile-decisions) and [sync distinctions](#ref-sync-actions).

## ref-profile-decisions | Benchmark decisions and reports
Source modules: `src\lib\benchmarking\offline-profile-decision.mjs`, `src\lib\benchmarking\offline-profile-sync-benchmark.mjs`, `src\lib\benchmarking\offline-profile-dry-run.mjs`, `src\lib\benchmarking\offline-profile-spec-journey.mjs`, `tests\offline-profile-decision.unit.mjs`.

**Experimental; outside the supported first-run path.**

### Contract

Benchmark reports contain schema version, safe profile labels, sync types,
matched context, measurements, comparisons, and `promotionAllowed: false`.
`decideCandidate` prioritizes functional correctness. A failed/missing baseline
journey yields blocked/revise; candidate failure or new failure findings yields
functional-regression/reject. No comparisons containing both duration and byte
ratios yields insufficient-evidence/revise.

Default material improvement and regression limits are both 10 percent.
Candidate sync-error increases reject. A duration or byte ratio strictly above
1.10 rejects; strictly below 0.90 can recommend promote if no stronger failure
applies. Values at those boundaries are not counted as material by these
strict comparisons. Otherwise the outcome is no-material-change/revise.
Every outcome still requires human approval and forbids automatic promotion.

### Example

Inspect `classification`, `recommendation`, `reasons`, measured channels, and
restoration fields together. A recommendation string alone does not establish
complete functional coverage, statistical significance, or a safe deployment.

### Effects and recovery

Dry-run fixtures exercise orchestration without real organization/device
evidence. Do not present their passing journeys or improvements as measurements.
The decision function uses supplied comparisons and journeys; it cannot detect
omitted dependencies or fabricated fingerprints. Cleanup outcomes such as
`deleted: false` must be reviewed independently of performance recommendations.
The spec-journey hook recursively reads summaries from its selected output
directory, skips unreadable summaries, and can report `ok` for a zero-exit
Playwright run with no failure findings even when `testCount` is zero. Ordinary
fixture summaries live in persistent run folders, so verify actual summary
collection rather than assuming the output-directory override collected them.
Retain the report privately and resolve restoration failures before another
experiment. See [workflow modes](#ref-profile-modes),
[benchmark contracts](#ref-profile-benchmarks), and [report commands](#ref-profile-commands).

## ref-profile-commands | Experimental profile commands
Source modules: `tools\offline-profile-advisor.mjs`, `tools\offline-profile-candidate.mjs`, `tools\offline-profile-workflow.mjs`, `tools\generate-offline-profile-analysis-docx.cjs`, `package.json`.

**Experimental; outside the supported first-run path.**

### Contract

These are source-checkout tools, not general production administration commands:

| Entry | Parsed input and behavior |
|---|---|
| `profile:advise` | Requires org URL and profile name or ID. Optional app unique name/ID, safe aliases, tenant, auth, output, identifier inclusion, volume measurement, and maximum volume tables. Defaults to `auto` auth, no volume queries, no identifier inclusion, maximum 25 volume tables, and an advisor JSON under `artifacts\offline-profile-advisor`. |
| `profile:candidate` | Org/tenant/auth, source name, candidate label/ID, approval evidence, mutation, and output. Default auth `msal`, mutation `inspection-latematerialize`; supported alternative `clone-only`. Prints JSON if no output path. |
| `profile:optimize` | Mode, `--dry-run`, `--plan-out`, `--keep-copy`, identifier inclusion, and workflow values: org/tenant/auth/app, source profile, approval, sync types, data state, trim entity/attributes, sync start/completion timeouts, journey spec, close mode. Analyze forwards to the advisor. |
| Direct DOCX generator | Positional input JSON and output document paths; no flag parser. Requires the optional `docx` Node module, which is not declared in the current package dependencies. |

All three profile npm tools implement `--help`/`-h` with zero exit; advisor and
candidate reject unknown arguments. The workflow forwards otherwise unhandled
arguments to analyze, so options are mode-specific, not universally validated.
Failures are logged and set exit code 1. Emitting a report is not equivalent to
an acceptance assertion on every report field.

### Example

```powershell
npm run profile:advise -- --help
npm run profile:candidate -- --help
```

Help does not authorize or execute an experiment.

### Effects and recovery

Advisor reads require authorized authentication and write a local report.
Candidate creates/modifies a real clone. Workflow can change shared app links,
publish, terminate Dynamics 365 Field Service Mobile, assign the WhoAmI user, and remove stale copies.
`--keep-copy` retains the copy but does not mean “skip original-assignment
restoration.” Non-background close modes take the terminate path; do not assume
an arbitrary value was validated. Clone/import strategies have different
verification/publishing behavior. No helper verifies non-production status.
Use dedicated identities, app/environment isolation, explicit approval, exact
ID manifests, and an independently reviewable rollback plan.
See [CLI lookup](#ref-cli-profiles), [candidate effects](#ref-profile-candidates),
and [decision interpretation](#ref-profile-decisions).

## ref-cli-readiness | Readiness and sync commands
Source modules: `package.json`, `tests\readiness.spec.mjs`, `tests\lib\readiness.mjs`, `tests\sync-status.spec.mjs`, `tests\sync-wait.spec.mjs`.

### Contract

| Command | Prerequisites, output, and success meaning |
|---|---|
| `npm run preflight:smoke` | Runs readiness against ADB/device/package/socket/attached app and configuration. Writes/attaches `readiness-report.json` and `.md`; any failed check fails the test, while warnings can pass. |
| `npm run sync:status` | Requires the shared Dynamics 365 Field Service Mobile fixture. Writes/attaches `sync-status.json` and `.md`; successful collection is not an assertion that sync is ready. |
| `npm run sync:wait` | Requires the shared fixture and readable native/WebView sync signals. Writes `sync-wait.json`/`.md` and asserts readiness before timeout. |

`sync:wait` consumes positive-integer `FSM_SYNC_TIMEOUT_MS` and
`FSM_SYNC_POLL_MS`, defaulting to ten minutes and two seconds. Its test timeout
is wait plus 60 seconds. Playwright reports nonzero when execution/assertions
fail; malformed settings fail rather than silently selecting the default.

### Example

```powershell
npm run preflight:smoke
npm run sync:status
```

Run them only after device authorization. A reported Refreshing state can be
a readiness warning rather than a failure; tests needing idle should wait.

### Effects and recovery

Preflight is not observational only: it requests stay-awake/wakeup, can foreground
Dynamics 365 Field Service Mobile, force-stops Chrome, attaches CDP, and settles lifecycle prompts. It does
stop immediately when configuration cannot be loaded, before constructing the
ADB device adapter. Missing/ambiguous ready-device selection also returns a
failed readiness report before preparation or attachment. It does
not use the shared dependency cleanup fixture, so do not assume its stay-awake
request is restored automatically. Sync commands use the normal fixture and
may therefore dismiss configured prompts. None proves a specific seeded record
is hydrated. See [setup diagnostics](#ref-errors-setup),
[hydration](#ref-hydration), and [UI policy](#ref-ui-policy).

## ref-cli-tests | Test execution and discovery
Source modules: `package.json`, `playwright.config.mjs`, `tests\fixtures.mjs`, `tests\partner-starter.spec.mjs`, `tests\upsync-onsave.spec.mjs`.

### Contract

`npm test` invokes unrestricted Playwright discovery/execution; it is not the
recommended first run against a live organization. `test:partner` selects
the partner starter. `test:smoke` first runs readiness and then the basic
journey; `test:journey` selects that journey without its own preflight.
`test:report` opens existing HTML output. `check:tests` lists discovered tests.
The [command index](#index-commands) supplies each exact script expansion,
including focused milestone and control aliases.

Selection families have materially different prerequisites:

| Aliases/family | Intended scope and effects |
|---|---|
| `test:m1`, `test:m2:*`, `test:m2` | Dynamic runtime, list/command/chrome/sync/dialog/component/related acceptance; some exercise rendered actions, not just reads. |
| `test:m3:*` | Booking lifecycle/offline/push/reproduction/spike scenarios; can create, complete, or edit real records and change connectivity. |
| `test:m4:*` | Inspection/specialist/localization cases needing their specific fixtures; answering, file, and language scenarios are not generic read-only checks. |
| `test:m5:*` | Custom rating/dataset adapters plus the deployed matching PCFs. |
| `test:m6:evidence` | Connected evidence acceptance, not only local report rendering. |
| `test:m9:sync-traffic` | Experimental profile/sync traffic work, outside the supported first-run path. |
| `test:navigation`, `test:commands`, `test:controls`, `test:lookups`, `test:lookup:*`, `test:oob-*`, `test:control-catalog` | Focused form/navigation/control discovery and actions. |
| Address, time-entry, time-off, subgrid, service-task/service/product, and sitemap `test:*` aliases | Specialized records, forms, and rendered create/update actions; read the selected spec before execution. |
| `test:whoami-connectivity-gate`, `test:client-online-mode` | Dedicated connectivity/client-mode acceptance, not universal readiness replacements. |
| `test:metadata`, `test:upsync*` | Separate metadata and upsync contracts below. |

### Example

```powershell
npx playwright test partner-starter.spec.mjs --list
npx playwright test partner-starter.spec.mjs --grep "partner starter"
```

The grep is a title filter, not an assurance of a match; verify discovery.
Arguments after `npm run <alias> --` go to that script. Multi-command aliases
such as `test:m2:commands` are shell chains, so do not assume an appended
argument scopes every constituent run.

### Effects and recovery

Device tests write reports/evidence and can mutate data even if their final
assertion fails. Skips are not passes demonstrating capability. Use one focused
spec/title per investigation, and review teardown and prerequisite gates before
execution. See [acceptance](#ref-device-acceptance),
[upsync](#ref-cli-upsync), and [restoration](#ref-cleanup).

## ref-cli-checks | Checks and release gates
Source modules: `package.json`, `tools\check-js-syntax.mjs`, `tools\check-library-boundaries.mjs`, `tools\check-test-framework-boundaries.mjs`, `docs\release-notes.md`.

### Contract

| Entry | Work performed |
|---|---|
| `check:package` | Parses package and lock JSON. It does not prove a clean install or full dependency agreement. |
| `check:syntax` | Explicit Node/Python unit-script chain, recursive JS syntax checks, and listed Python compilation. |
| `check:architecture` | Required library structure/exports and source import boundaries. |
| `check:test-boundaries` | Scans tests for known prohibited helpers/actions. |
| `check:tests` | `playwright test --list`, not device execution. |
| `docs:build` | Rebuilds the handbook HTML and source catalog from canonical content and statically parsed source. |
| `docs:check` | Rejects stale generated outputs without rewriting them; source ownership and chapter validation also run. |
| `release:check:no-device` | Package, syntax/unit, architecture, test boundaries, documentation freshness/ownership, and discovery, in a fail-fast shell chain. |
| `release:check` | Package, syntax/unit, discovery, then connected preflight. It is not the no-device gate plus everything. |
| `release:smoke` | `release:check` followed by the basic journey. |

Documentation build/check commands do not execute device modules. They verify
declarations, ownership, examples, and output freshness, not connected behavior.

### Example

```powershell
npm run release:check:no-device
```

This requires installed checkout dependencies and Python for the wired checks.
Do not install packages merely to make a documentation-only edit appear tested.

### Effects and recovery

No-device means no deliberate live-device acceptance path, not zero filesystem
effects: tests may create isolated fixtures, reports, or Python bytecode.
Syntax checking itself invokes `node --check` over `.mjs`/`.js` under source,
tests, and tools; `.cjs` tools are not in that scanner's extension filter.
Nonzero stops chained gates. A passing gate does not certify fresh device
compatibility, release clearance, privacy, or public publication readiness.
See [unit conventions](#ref-unit-tests), [release process](#ref-release-process),
and [boundaries](#ref-test-boundaries).

## ref-cli-pcf | PCF adapter command
Source modules: `tools\create-pcf-adapter.mjs`, `src\lib\adapters\scaffold.mjs`, `tests\pcf-adapter-scaffold.unit.mjs`, `package.json`.

### Contract

`pcf:adapter:create` accepts a positional `Namespace.Constructor` or
`--implementation`, and optionally `--catalog`, `--table`, `--field`,
`--control`, `--template`, `--slug`, and `--force`. It has no `--help` parser:
an unknown flag, including assumed help, is an error. Without identity or
catalog it prints usage through its error path and exits nonzero.

Catalog selection must resolve exactly one custom PCF. Template choices are
`text`, `rating`, and `dataset`; catalog attribute/kind checks reject incompatible
templates. Default choice is dataset for a dataset, text for string/memo or
unknown type, and rating only for a suitable integer rating identity.
It writes an adapter under `tests\adapters`, a spec under
`tests\custom-controls`, and creates/updates recognized registration structure.
Unrecognized existing registration syntax yields manual registration guidance
rather than a wholesale replacement.

### Example

```powershell
npm run pcf:adapter:create -- Contoso.Controls.Notes --table account --field description --template text
```

Use only a real deployed identity selected from the intended app; the example
identity is safe illustrative text, not an installed control.

### Effects and recovery

This is local scaffolding and does not connect to a device or deploy a PCF.
Existing generated adapter/spec files require `--force` to overwrite. Generated
selectors and methods need review before device execution; scaffolding success
is not adapter acceptance. Inspect the printed file/registration results and
diff, retain custom work before overwriting, and run a focused spec only when
ready. See [adapter registration](#ref-pcf-registration),
[SDK](#ref-pcf-overview), and [test boundaries](#ref-test-boundaries).

## ref-cli-evidence | Evidence and run-management commands
Source modules: `tools\evidence-bundle.mjs`, `tools\runs.mjs`, `src\lib\evidence\run-folder.mjs`, `tests\run-folder.unit.mjs`, `package.json`.

### Contract

`evidence:bundle` accepts `--out-dir`, repeatable `--include`, and `--help`/`-h`;
unknown arguments throw. It copies entire existing `playwright-report` and
`test-results` directories plus each include path into a timestamped default
under `evidence-bundles`, then writes schema-version-2 `manifest.json`.
Missing paths are silently skipped. Files are copied by source basename;
avoid includes with colliding basenames or an output nested inside a source.
This is a folder copy, not a zip, upload, redactor, or exact-run selector.
Contrary to its introductory file comment, implementation also attempts a
best-effort Android device fingerprint; missing ADB/device is recorded in the
manifest rather than required.

`runs list` lists persistent runs under `FSM_RUNS_DIR` or
`local-artifacts\runs`. `runs search <term>` searches case-insensitive run
metadata/incident summaries, not every artifact body. `runs delete` supports
IDs, `--older-than <days>`, `--failed-only`, and `--yes`; filters combine.
Without `--yes` it previews. No selectors means no selected runs.

### Example

```powershell
npm run runs -- list
npm run runs -- delete --older-than 30 --failed-only
npm run evidence:bundle -- --out-dir evidence-bundles\reviewed-case
```

### Effects and recovery

Run deletion recursively removes selected folders; there is no undo.
Validate age input and preview exact IDs before applying. Persistent run
folders are not included by default in the bundle: explicitly include the
intended run directory when needed. Broad report directories can contain stale
or unrelated evidence. Successful copy/zero exit does not prove completeness.
Review all copied data, absolute source paths, and device identifiers before
sharing. See [evidence](#evidence), [run management](#guide-runs), and
[privacy](#ref-local-files).

## ref-cli-upsync | Upsync runner command
Source modules: `tools\run-upsync-report.mjs`, `tests\upsync-onsave.spec.mjs`, `tests\lib\upsync-config.mjs`, `tests\lib\upsync-thresholds.mjs`, `package.json`.

### Contract

`test:upsync` and `test:upsync:smoke` select preset smoke; `test:upsync:full`
selects full and enforces thresholds. The launcher maps `--preset`, `--modes`,
`--conditions`, `--reps`, `--out`, `--timeout-min`, and
`--enforce-thresholds` to `FSM_UPSYNC_*` variables, sets `FSM_UPSYNC=1`,
and invokes the installed Playwright command with `upsync-onsave.spec.mjs`.
Other tokens pass through to Playwright; this is not a general launcher help
parser. Child exit status is propagated, defaulting to 1 if spawning fails.

Smoke is plain/good, one repetition, 30 minutes. Full uses plain/inject and the
implemented condition catalog, three repetitions, 180 minutes. Comma-separated
mode/condition overrides are validated against allowed values; duplicates are
removed. Repetitions and timeout must parse as positive integers.

### Example

```powershell
npm run test:upsync -- --modes plain --conditions good --reps 1
```

This is a write-capable experiment, not a readiness command.

### Effects and recovery

Requires prepared seeded Booking data, real device/debugging, and authorized
Dataverse readback. The underlying experiment changes values and network
conditions; inject is a distinct instrumentation mode, not the normal baseline.
Outputs include `results.json`, `report.md`, and attachments under the selected
output or Playwright's per-test upsync directory. The wrapper fails on failed
repetitions, partial matrices, inconsistent cell count, or missing readback
file. Threshold failures are asserted only when enforcement is string `1`;
reports still show evaluations otherwise. Missing samples are not fast successes.
See [experiment semantics](#ref-upsync-experiment),
[seeding](#ref-cli-data), and [network restoration](#ref-cleanup).

## ref-cli-data | Seed and arrangement commands
Source modules: `tools\arrange-m4-inspection.mjs`, `tools\ensure-inspection-template.mjs`, `src\fixtures\seed-upsync-bookings.py`, `src\lib\journeys\inspection-template-fixture.mjs`, `package.json`.

### Contract

| Entry | Inputs, output, and real data effects |
|---|---|
| `seed:m4-inspection-journey` | Reads fixture org URL/tenant/resource; missing values throw. Calls inspection dispatch arrangement and prints its JSON result, including created/reused identities. |
| `seed:m4-inspection-template` | Requires fixture org URL/tenant. Ensures the basic mobile inspection template and prints JSON. It can create/update solution data; “ensure” is not read-only. |
| `seed:upsync-bookings` | Python parser accepts `--count` (default 4), `--date` (host-local today), `--fixture`, `--resource-id`, and `--hero-booking-id`. Reads fixture defaults, authenticates through the repository token helper, and creates additional Work Orders/Bookings using the hero Work Order's foundation references. |

The two JavaScript wrappers have no flag parser; do not assume `--help` prevents
their execution. Python argparse supplies ordinary help. The Python slot pool
limits creation to six bookings and clamps higher counts. Its name-based
create-or-skip behavior is not a concurrency-safe alternate-key upsert and
does not reconcile existing records' fields.

### Example

First review the fixture and target-day ownership. Only then, in an authorized
test environment:

```powershell
npm run seed:upsync-bookings -- --count 2 --date 2026-11-19
```

Choose a day actually covered by the signed-in user's offline profile rather
than copying the example date unchanged.

### Effects and recovery

These commands require server permissions, Python/MSAL support where used,
and valid existing foundation records. They print identifiers and may leave
partially created data on failure. They do not automatically hydrate mobile
data or delete created records after a test. Keep an ownership manifest and
remove only exact test-owned records through the agreed cleanup process.
See [arrangement APIs](#ref-data-arrangement),
[seed reference](#ref-data-seeds), and [hydration](#ref-hydration).

## ref-cli-discovery | Metadata and debugging tools
Source modules: `tests\app-metadata-report.spec.mjs`, `tools\capture-metadata-sync.mjs`, `tools\debug-booking-onload.mjs`, `package.json`.

### Contract

`test:metadata` runs the connected metadata report spec; it is not a
standalone offline parser. It needs the intended app and sufficient discovery
access and writes Playwright attachments/reports.

`node tools\capture-metadata-sync.mjs` accepts `--seconds` (default 180,
finite and at least 1), `--out-dir`, and `--help`/`-h`. Environment defaults are
`METADATA_CAPTURE_SECONDS` and `METADATA_CAPTURE_OUT_DIR`. It attaches raw CDP,
captures Network events during the window, classifies metadata/record/other
traffic, samples metadata-like response bodies, and writes
`metadata-sync-network.json` and `.md`. It does not itself trigger the sync.
Body previews are bounded; some non-base64 bodies up to two million characters
are retained in full, so “preview capture” is not a privacy guarantee.

`debug:booking-onload` is a specialized long-running debugger, not a generic
doctor. It uses `FSM_BOOKING_ONLOAD_DEBUG_OUT`, `FSM_DEBUG_CDP_PORT`
(default 9222), and `FSM_DEBUG_HOLD_ON_EXCEPTION` (hold unless `0`).
There is no CLI flag parser.

### Example

```powershell
node tools\capture-metadata-sync.mjs --help
```

Read-only help is distinct from starting capture. Prepare the real device and
authorize the bounded reproduction before invoking the tool without help.

### Effects and recovery

Capture can include URLs, request bodies, response metadata, and user context.
The Booking debugger prepares the device, enables pause-on-all-exceptions,
captures handler entry and matching null-`getName` exception scopes, and can
hold the application paused. Ctrl+C/SIGTERM attempts resume/release/detach and
exits zero; operational failure sets code 1. Capturing a pause is not a passing
test or a complete root-cause diagnosis. Do not combine with another run.
See [metadata](#ref-metadata), [transport](#ref-errors-setup), and
[incident sharing](#guide-share).

## ref-cli-demos | Primitive and storyboard demos
Source modules: `package.json`, `src\demos\device-info.mjs`, `src\demos\sync-attribution.mjs`, `src\demos\offline-probe.mjs`, `src\demos\storyboard-skeleton.mjs`, `src\demos\storyboard-fsm-day.mjs`, `src\demos\battery-baseline.mjs`, `src\demos\cdp-throttle-demo.mjs`, `src\demos\wait-for-sync.mjs`, `src\demos\render-storyboard.mjs`, `src\demos\bench-profile-compare.mjs`, `src\demos\appinsights-telemetry-slice.mjs`, `src\demos\capture-telemetry-envelope.mjs`, `src\demos\correlate-performance-markers.mjs`, `src\demos\telemetry-backed-journey.mjs`.

### Contract

Every `demo:*` entry is a source-checkout script. They are advanced demonstrations,
not the supported first-run substitute for `test:partner`. Unless explicitly
noted, these scripts do not implement a flag parser: passing `--help` may start
the real workload rather than display help.

| npm entry | Prerequisites, input, outputs, and behavior |
|---|---|
| `demo:device-info` | ADB/dedicated device plus readable fixture. Prints device/package/UID/socket information and constructs, but does not launch, a fixture deep link. No action parser. Output includes private device/environment context. |
| `demo:sync-attribution` | ADB, Dynamics 365 Field Service Mobile, fixture org/app/tenant; `ORG_URL`, `APP_ID`, `TENANT_ID` override this demo's defaults. Opens network-counter brackets, launches forced-sync deep link, and waits for Enter or finite `WAIT_SECONDS`; prints interval/totals. It can trigger real sync and is not passive measurement. |
| `demo:offline-probe` | Legacy Appium/WebdriverIO path with running Appium server, matching Android setup, Dynamics 365 Field Service Mobile/debugging. Reads state/RTTs, toggles connectivity for a five-second drop, prints transitions, then disconnects. Not a current Playwright fixture example. |
| `demo:storyboard-skeleton` | Legacy Appium path with device/debugging. Captures labeled screenshots under `storyboard-output`; `RECORD=1` adds screen recording. Writes manifest, without Booking edits in this demo. |
| `demo:storyboard-fsm-day` | Legacy Appium path, real target Booking/status configuration. Restarts Dynamics 365 Field Service Mobile, opens a Booking, changes/saves Traveling, In Progress, and Completed, and modifies end time. Writes screenshots/DOM/manifest. Its old header suggests discovery-only behavior, but current executable body is mutation-capable. No automatic rollback. |
| `demo:battery-baseline` | ADB with readable battery channels. `DURATION_S` defaults 60; `ALLOW_ON_CHARGER=1` bypasses preflight. Soft-unplugs modeled battery state, resets batterystats, samples, attempts normal restoration, writes `battery-output\baseline-*.json`. Experimental measurement; an interrupted run may need explicit restoration. |
| `demo:cdp-throttle` | Raw CDP/debugging and online Dataverse reads. Measures baseline, `lag-1000`, recovery; prints p50 values and fails below an 800-ms shaping delta. Alters WebView network emulation, not real radio signal. |
| `demo:wait-for-sync` | ADB/Dynamics 365 Field Service Mobile; attempts CDP but can fall back to native-only sync signal. Polls up to 15 minutes, prints progress, exits 0 on idle or 1 on error/timeout. Idle is not per-record hydration. |
| `demo:render-storyboard` | Local storyboard manifest/assets only. Optional positional run-folder name/path; no argument selects lexically latest directory under `storyboard-output`. Writes HTML and prints its path. No device or upload. |
| `demo:bench-profile-compare` | Experimental; outside the supported first-run path. Dedicated device/user and explicit profile setup. Parser supports org/app/tenant, switch mode, domain, timeout/poll, output, skip-deeplink, repeatable profile `LABEL:Name`, and help. Default switch is interactive manual; `api` mutates assignment; `none` assumes external setup. Writes benchmark manifest. Do not assume it restores the original profile. |
| `demo:appinsights-telemetry` | Advanced customer-owned App Insights read. Requires resource group/app (flags, `--config`, or `APPINSIGHTS_RESOURCE_GROUP` / `APPINSIGHTS_APP`) and start/end/external-correlation ID; accepts user/output/wait/Azure-CLI-path, skip-query, print-KQL, and help. Missing resource configuration fails before output/querying; no lab-resource fallback. Writes context/KQL and queried JSON/Markdown; `--skip-query` only writes local query material. |
| `demo:capture-telemetry-envelope` | Raw CDP device/debugging. Parser supports seconds (default 20), output, test-run ID, probe, no-interactive, and help. Optional online read probe; otherwise captures correlation envelope/headers around the operator's action. Writes private join context. |
| `demo:correlate-performance-markers` | Requires resource group/app (flags, `--config`, or `APPINSIGHTS_RESOURCE_GROUP` / `APPINSIGHTS_APP`) before artifact reads, plus an existing timestamped artifact and envelope or explicit session/external/user join key. Supports artifact/envelope/resource/app/keys/output/pad/skip-query/help. Padding defaults 120,000 ms. Writes per-table KQL and, when queried, correlation outputs; needs authorized Azure CLI access unless skipping query. |
| `demo:telemetry-backed-journey` | Advanced historical diagnostic path. Raw CDP plus matching online Booking prefix (default count 4). Parser supports prefix/count/output/run ID/settle/tail/help. Uses direct `Xrm.Navigation.openForm`, not accepted rendered navigation for new acceptance specs. Writes envelope/performance markers and changes navigation context. |

### Example

For an already reviewed local storyboard:

```powershell
npm run demo:render-storyboard -- storyboard-output\reviewed-run
```

This path must contain the actual manifest and expected assets. It does not
reproduce or validate the original workload.

### Effects and recovery

Legacy demos lack the shared fixture's full guard/policy/cleanup guarantees;
normal disconnect does not imply server-state restoration. Many log operational
failure results without asserting every scene, so zero exit is not universal
functional acceptance. Timed scripts and interactive scripts have different
completion behavior. Keep only one device owner, review app/data effects before
execution, verify restoration after interruption, and sanitize all output.
See [compatibility](#ref-compatibility), [profile safeguards](#ref-profile-candidates),
[battery](#ref-battery), and [telemetry](#ref-app-insights).

## ref-cli-profiles | Experimental profile and report tools
Source modules: `package.json`, `tools\offline-profile-advisor.mjs`, `tools\offline-profile-candidate.mjs`, `tools\offline-profile-workflow.mjs`, `tools\generate-offline-profile-analysis-docx.cjs`.

**Experimental; outside the supported first-run path.**

### Contract

`profile:advise`, `profile:candidate`, and `profile:optimize` are the npm
lookups for the advisor, clone candidate, and executable workflow.
The standalone DOCX generator has no npm alias. Exact flags, defaults,
exit conventions, and mutation distinctions are centralized in
[experimental profile commands](#ref-profile-commands); do not infer options
from design examples or pass candidate-only flags into analyze.

The report generator reads an advisor JSON positional input and writes a DOCX
positional output; defaults point under `artifacts\offline-profile-advisor`.
It is a local transformation, not a profile analysis or Dataverse operation.
It requires the separately available `docx` Node package, absent from the
declared package dependencies. Do not promise it works after the standard
lockfile installation or treat its presence as a mandatory manual dependency.

### Example

```powershell
npm run profile:optimize -- --help
```

This displays actual supported mode syntax without performing the workflow.
For simulated orchestration, use the explicit dry-run example under
[execution modes](#ref-profile-modes).

### Effects and recovery

Advisor JSON creation is read-only with respect to Dataverse, but optional
volume measurement adds server load. Candidate/workflow tools are high-impact,
opt-in operations; output redaction does not reduce their authorization needs.
The document generator writes potentially sensitive local content and can fail
for missing module/input/output prerequisites. Retain reports with their source
version and real-versus-simulated status. See [assignment](#ref-profile-inventory),
[candidate preparation](#ref-profile-candidates), and [decisions](#ref-profile-decisions).

## ref-repository | Repository layout
Source modules: `package.json`, `src\lib\index.mjs`, `tests\fixtures.mjs`, `playwright.config.mjs`, `.gitignore`, `tools\check-library-boundaries.mjs`.

### Contract

`src\lib` is the reusable framework; its root is constrained to the public
`index.mjs` barrel. Core facades, routers, handlers, device/app adapters,
Dataverse helpers, journeys, evidence, telemetry, discovery, and experimental
benchmarking live in their own subdirectories. `src\demos` contains executable
demonstrations, including legacy paths; `src\fixtures` contains server-data
preparation, not Playwright dependency fixtures.

`tests\fixtures.mjs` extends Playwright for connected acceptance.
`tests\lib` supports test-specific reporting/arrangement; reusable framework
behavior belongs in the library. `.unit.mjs`/`.unit.py` files are standalone
checks; `.spec.mjs` files are runner-discovered tests. `tools` holds host CLIs
and checks. `config` holds public templates and ignored local values.
Canonical Markdown under `docs\manual` records contracts; the topic index
assigns documentation ownership and stable IDs.

### Example

When adding a reusable control action, edit its library handler and focused unit
test; do not add another copy to each spec or promote a demo into the public
API merely by importing it.

### Effects and recovery

Generated reports, evidence, pulled APKs, local configuration, and historical
spike material have explicit ignore/exclusion rules. Ignored does not mean safe
to distribute, and public templates must remain free of live/customer evidence.
Keep planning/scratch content outside tracked manual chapters unless requested.
See [public boundaries](#ref-exports), [maintenance](#ref-add-handler),
and [local files](#ref-local-files).

## ref-add-handler | Add or change a handler/router
Source modules: `src\lib\handlers\handler-registry.mjs`, `src\lib\handlers\form\field-control-handler.mjs`, `src\lib\handlers\form\registry.mjs`, `src\lib\routers\form-control-router.mjs`, `tests\control-routing.unit.mjs`, `tests\form-control-router.unit.mjs`.

### Contract

Choose the existing owning surface first: a field handler should not become a
parallel command, dataset, or native-dialog implementation. Reuse its base
contract and scoped root/context rather than global selectors. Add matching to
the appropriate registry with enough identity evidence to distinguish custom
implementations from standard type fallbacks. Preserve deterministic matching
and return explicit unsupported/ambiguous results instead of manipulating an
arbitrary first match.

Use the common result helpers for new routed/actions contracts, expose intended
public entry points through the barrel or SDK, and keep adapter extension
behavior consistent with customer registration. Existing handler signatures
differ by surface; consult the owning contract and focused tests rather than
assuming every handler supports `set`, `save`, or `click`.

### Example

For a changed form-control match, extend the current routing unit test with
one matching identity and one previously ambiguous/unsupported case. Then
select only the affected connected control acceptance when authorized.

### Effects and recovery

Matching changes can redirect real writes on many forms. Verify readback,
enabled/disabled behavior, failure evidence, and dirty-form cleanup for the
changed action. Update the owning manual topic and capability status without
claiming broader device validation. Run architecture/test-boundary checks when
imports, exports, or placement change. See [routing](#ref-control-routing),
[unit tests](#ref-unit-tests), and [acceptance](#ref-device-acceptance).

## ref-test-boundaries | Architecture and test-boundary rules
Source modules: `tools\check-library-boundaries.mjs`, `tools\check-test-framework-boundaries.mjs`, `src\lib\core\result.mjs`, `tests\record-navigation.unit.mjs`.

### Contract

Architecture checks require specific framework modules/exports, keep only
`index.mjs` at the library root, and reject source imports from `tests\lib`.
They import the public barrel to verify required exports, so dependencies must
be installed. They do not prove every package API has a valid contract.

The test-boundary checker scans JS/MJS/Python tests. It rejects known legacy
helper imports and duplicated named OOB navigation/reporting helpers.
Non-unit tests additionally cannot contain direct
`Xrm.Navigation.openForm`, `Network.emulateNetworkConditions`,
`Input.dispatchTouchEvent`, or raw ADB screencap patterns. Use RecordNavigator,
network controllers, human-interaction helpers, and framework evidence APIs.
The `.unit` exemptions permit isolated contract testing, not bypassing a
connected test by renaming it.

### Example

```powershell
npm run check:architecture
npm run check:test-boundaries
```

Both print a summary on success and throw/fail nonzero with violation detail.

### Effects and recovery

These are static/import checks, not device actions. They enforce known patterns,
not arbitrary semantic correctness; evading a pattern still violates the UI
testing boundary. Read-only Xrm context/hydration checks are allowed oracles,
whereas Xrm writes replacing the tested UI action are not. Fix reusable
behavior in its proper owner and import the public API rather than copying a
workaround into the spec. See [assertions](#ref-assertions),
[handler development](#ref-add-handler), and [imports](#ref-exports).

## ref-unit-tests | Unit and syntax checks
Source modules: `package.json`, `tools\check-js-syntax.mjs`, `tests\result-contract.unit.mjs`, `tests\fixture-config.unit.mjs`, `tests\fixture-cleanup.unit.mjs`, `tests\archiver-compatibility.unit.mjs`.

### Contract

Node unit files are executable ESM scripts using ordinary assertions, not a
separate universal test-runner discovery convention. Run a focused file with
`node tests\<name>.unit.mjs`; Python checks use their corresponding interpreter
invocation. `check:syntax` explicitly chains the current unit files. Adding a
new file is insufficient: wire it into that package script or the gate will
not run it.

The JS syntax tool recursively checks `.mjs`/`.js` in `src`, `tests`, and
`tools` using `node --check`. It does not execute those files or syntax-check
every extension. Unit scripts vary in side effects: fixture cleanup tests launch
an isolated Playwright worker with a fake adapter; archive compatibility tests
exercise the actual dependency-resolved archive implementation with local files.
They do not require live device acceptance.

### Example

```powershell
node tests\result-contract.unit.mjs
```

A failing assertion yields nonzero; the success line belongs only to that
contract, not the full suite.

### Effects and recovery

Prefer the smallest test covering the changed behavior and clean up its owned
fixtures. Mock transport/device effects for unit checks, not a customer's org.
Use existing isolated compatibility tests for dependency overrides rather than
adding redundant export-defined tests. Passing unit/syntax checks cannot prove
rendered UI behavior or fresh hardware compatibility. See
[checks](#ref-cli-checks), [dependencies](#ref-dependencies), and
[connected acceptance](#ref-device-acceptance).

## ref-device-acceptance | Connected acceptance tests
Source modules: `tests\fixtures.mjs`, `tests\partner-starter.spec.mjs`, `playwright.config.mjs`, `src\lib\testing`, `docs\release-notes.md`.

### Contract

Connected acceptance needs an authorized dedicated Android device, ADB,
unlocked/foreground Dynamics 365 Field Service Mobile, correct sign-in/app, remote debugging, reviewed local
fixture configuration, and records in the mobile user's scope. It runs the
rendered application, including real corporate customization and network/offline
behavior, rather than a mocked web page. Specialist controls require their
specific prepared records, selected forms, and applicable permissions.

Select one focused spec/control and title while debugging. A milestone alias
is not permission to execute all of its writes; use a broad closeout only when
necessary and authorized. Read source prerequisites and mutation gates before
running. Save evidence identifying source revision, app/WebView/device versions,
fixture scope, actual outcome, skips, cleanup, and missing capture channels.

### Example

```powershell
npx playwright test partner-starter.spec.mjs --list
```

After confirming its selection and prerequisites, execute that same focused
selection rather than an unrestricted suite.

### Effects and recovery

Fixtures may foreground Dynamics 365 Field Service Mobile, stop Chrome, dismiss prompts, change connectivity,
edit data, and capture private state. A failed assertion does not undo preceding
actions. Verify original connectivity and approved data cleanup before the
device returns to service. Validate the selected scenario on your own app/device configuration. See [fixtures](#ref-test-fixtures),
[cleanup](#ref-cleanup), and [compatibility](#ref-compatibility).

## ref-dependencies | Dependency and compatibility maintenance
Source modules: `package.json`, `package-lock.json`, `tests\archiver-compatibility.unit.mjs`, `tests\device-adapter.unit.mjs`, `docs\release-notes.md`.

### Contract

Use the package's actual engine declaration, not stale Node-20 onboarding text:
`>=22.23.4 <23 || >=24.22.1 <25 || >=26.12.1`. The checkout is Node ESM.
Declared runtime dependencies include XML parsing, ZIP support, WebdriverIO,
and WebSocket support; Playwright/Test are development dependencies used by
the source-checkout runner. WebdriverIO supports retained legacy paths and does
not make Appium mandatory for the normal smoke path.

Preserve the lockfile and review dependency/attribution impact when changing
versions. The scoped override applies `readdir-glob: 4.0.0` only below
`archiver@8.0.0`; its focused compatibility test resolves the archiver used by
WebdriverIO, creates real ZIPs, verifies CRC/readback, and checks directory/glob
behavior including hidden and excluded files.

### Example

After an authorized dependency change, run the focused compatibility check
affected by it before the broader no-device gate. Do not substitute an audit
summary for functional compatibility evidence.

### Effects and recovery

Install/restore only when dependency changes or missing-tool failures require
it, and record exact resolved versions. A zero-vulnerability audit is
time-specific and not release approval. Optional helpers can still have missing
extras: the profile DOCX generator's `docx` requirement is not in the manifest; its organization display label comes
from `report.organizationLabel` in the selected private fixture configuration.
After a dependency change, run the affected focused connected acceptance. See [unit tests](#ref-unit-tests),
[release validation](#ref-release-process), and [known limits](#ref-compatibility).

## ref-release-process | CI and release validation
Source modules: `package.json`, `.gitignore`, `playwright.config.mjs`, `docs\release-notes.md`.

### Contract

Teams should identify the exact source revision and lockfile for their tests.
The [local checks](#ref-cli-checks) cover syntax, units, boundaries,
documentation freshness and test discovery. They are separate from connected
acceptance on a customer's configured application and device.

The package is distributed as source; npm publication is not required.
Preserve license and third-party notices when redistributing.
No hosted CI service or particular device matrix is implied by package scripts.

### Example

Record command, source revision, runtime versions, selected configuration scope,
device/app versions and actual outcome for a team acceptance run. Keep sensitive
configuration and diagnostic captures private.

### Effects and recovery

Use focused connected tests only with authorization for their network/data
effects. Changes to code, dependencies, app forms or policies require relevant
checks again. Publication, tagging and visibility changes need maintainer
authorization. See [dependencies](#ref-dependencies),
[acceptance](#ref-device-acceptance), and [privacy](#guide-safety).

## ref-documentation | Handbook and agent-reference maintenance
Source modules: `docs\user-manual-index.md`, `docs\release-notes.md`, `docs\manual\reference-foundation.md`, `tools\build-user-manual.mjs`, `tools\manual-catalog.mjs`, `tools\manual-client.mjs`, `package.json`.

### Contract

The approved topic index defines stable IDs and exact titles, not a guarantee
that a feature is supported. Canonical Markdown is the readable source for
human chapters and agent references; generated HTML/search/catalog output
should derive from those sources rather than become a separately edited manual.
Keep source/test anchors, exact executable examples, prerequisites, effects,
recovery, and support/validation status with each reference.

Source-derived export/member/script/config catalogs enumerate declarations and
consumers. They complement semantic prose but cannot establish that an exported
method works on an arbitrary control or that a parser option is harmless.
The source-ownership check rejects library implementation modules or public
exports without an owning reference topic; re-export-only barrels map to the
entry-point contract. Canonical example imports are checked relative to their
documented repository-root, test, or adapter location.
Reconcile additions and aliases against the owning topics and command/config
indexes, including documentation tooling itself. Links must use approved IDs;
do not turn reference pages into mandatory first-run journey steps.

### Example

Build or check both generated outputs from the repository root:

```powershell
npm run docs:build
npm run docs:check
node tests\manual-builder.unit.mjs
```

The builder reads `docs\user-manual-index.md`, `docs\manual\*.md`, the approved
HTML template shell, and statically parsed public source. It writes
`docs\user-manual.html` and `docs\manual-catalog.json`. The check fails on stale
output without rewriting files. The no-device release gate includes that check.
Do not edit generated outputs directly or import device modules to enumerate APIs.

When a CLI parser changes, update its owning command page, source-derived
catalog expectations, focused examples, and related diagnostics together.
Check offline reading/search, links, escaping, keyboard use, responsive layout,
and print behavior in the built handbook.

### Effects and recovery

Documentation-only edits do not authorize device, auth, seed, or profile
operations. Do not paste customer captures into examples or replace source
verification with future design documents. The operator agent entry point is
the canonical `docs\manual\user-guide.md`, starting at `guide-agent-setup`;
its workflow chapters and the owning reference files are the shared contract.
Use any organization-approved CLI coding assistant with repository reading and
explicit tool approvals; no particular host is required or certified.
The canonical Markdown is the shared reference for optional coding assistants. See [release process](#ref-release-process),
[unavailable targets](#ref-unavailable), and [indexes](#index-api).

## ref-errors-setup | Setup and transport diagnostics
Source modules: `src\lib\device\android-device-adapter.mjs`, `src\lib\device\device-adapter-factory.mjs`, `src\lib\core\fsm-connect.mjs`, `src\lib\core\fixture-config.mjs`, `tests\lib\readiness.mjs`.

### Contract

Diagnose the earliest failing layer before retrying a business action:

| Symptom/error | Check and safe next step |
|---|---|
| ADB binary/path not found | Review explicit `adb` option or `ADB`, PATH, then supported Windows lookup locations. A supplied nonexistent path fails rather than falling through. |
| No device | Device enumeration selects authorized `device` entries; check approved debugging/authorization and cable/connection. Unauthorized/offline devices are not usable. |
| Multiple devices | Set the intended `DEVICE_SERIAL` explicitly; never choose an arbitrary device. |
| Unsupported platform | Built-in factory is Android only; changing `FSM_DEVICE_PLATFORM` does not install another backend. |
| Unresponsive device | Adapter timeout/responsiveness failure; restore device/Dynamics 365 Field Service Mobile health before another run rather than raising timeouts indefinitely. |
| Missing package/process/socket | Verify intended `APP_PKG`, foreground signed-in Dynamics 365 Field Service Mobile, WebView screen, and remote-debugging setting. |
| CDP attach/no pages | Verify unlocked app, compatible WebView, debug socket, port reachability, and competing sessions. |
| Fixture path/JSON failure | Review explicit path/environment selection and valid JSON without logging the whole private file. |

### Example

Use `preflight:smoke` only with authorization and awareness of its device effects.
For a configuration-only failure, fix configuration first; a device rerun adds
no useful evidence.

### Effects and recovery

Normal attachment uses port 9222 and removes all existing ADB forwards unless
preservation is explicitly enabled. This can disrupt unrelated debugging;
coordinate host/device ownership. Readiness is an active check, not a read-only
doctor. Older WebViews may need the separate raw-CDP path, but the shared fixture
does not automatically fall back. Do not clear application data or bypass MDM
to troubleshoot an attach failure. See [configuration](#ref-fixture-config),
[readiness commands](#ref-cli-readiness), and [compatibility](#ref-compatibility).

## ref-errors-runtime | Runtime and routing diagnostics
Source modules: `src\lib\core\fsm-testkit.mjs`, `src\lib\core\guarded-step.mjs`, `src\lib\core\fsm-ui-policy.mjs`, `src\lib\routers\form-control-router.mjs`, `tests\fixtures.mjs`.

### Contract

Different failure shapes identify different layers. An explicit
`{ ok: false, reason }` route means classification/availability failed; a thrown
missing-router error means the runtime lacks that registration. A handler
method may be unsupported even when its surface routed successfully. Lazy
dataset access throws if the control cannot be routed or the requested
member is not callable.

For missing/ambiguous controls, confirm current entity/form/tab, rendered
visibility, exact implementation/control identity, metadata freshness, and
customer-adapter registration. Do not broaden to unscoped first-match selectors.
Closed target/execution-context errors after reconnect often require
`fsm.reacquire()` and new handler references rather than another click.
Reacquisition has bounded polling and can fail if no live page or stable
presentation context appears.

### Example

After an expected reload, reacquire before reading `fsm.form`/`fsm.page` again.
Inspect returned `reason`, route evidence, and system-error attachments when
an action fails rather than discarding them in a generic catch.

### Effects and recovery

Unexpected blocking WebView/native dialogs cause guarded failure.
Unexpected script errors under default policy persist evidence and disconnect
CDP; do not suppress them globally to continue mutation. Expected modal scopes
must close the modal before exit. A monitor failure can also surface at teardown.
See [steps](#ref-steps), [UI policy](#ref-ui-policy),
[capability discovery](#ref-capability-discovery), and [cleanup](#ref-cleanup).

## ref-errors-data-sync | Data and sync diagnostics
Source modules: `src\lib\handlers\sync\sync-status.mjs`, `src\lib\handlers\sync\sync-trigger.mjs`, `src\lib\discovery\offline-profile.mjs`, `src\lib\discovery\offline-profile-solution-copy.mjs`, `tests\sync-wait.spec.mjs`, `tests\fixtures.mjs`.

### Contract

Connected, client-online mode, sync idle, local hydration, saved form, and server
persistence are independent signals. If a Booking is absent offline, first
confirm signed-in identity, current app, assignment/profile rules, date/status
scope, and exact record identity. Then use read-only offline retrieval to prove
availability. A connected label or elapsed sleep cannot establish hydration.

For sync timeouts, retain native notification, WebView overlay, last status,
and errors. Experimental benchmark hooks reject “no sync started” rather than
accepting immediate idle as successful sync. Profile assignment alone may be
insufficient: the solution-copy helpers also manage/publish app-profile links,
and conflicting links can block sync. Do not attempt profile changes as a
routine first-run troubleshooting step.

### Example

If local UI save succeeds but server confirmation times out, preserve the
record/value identity and connectivity timeline. Determine whether upsync was
triggered and whether the independent server read had valid authorization;
do not simply repeat the save.

### Effects and recovery

Reconnect can replace the SPA page. Restore Android network state, reacquire,
and use the rendered Check for updates path where the scenario requires it.
Saved data and queued offline writes can survive a failed test. Resolve dirty
forms without accidental saves, inspect cleanup errors, and stop if original
assignment/app/network state is uncertain. See [hydration](#ref-hydration),
[offline transitions](#ref-offline-transitions),
[profile safeguards](#ref-profile-candidates), and [upsync](#ref-cli-upsync).

## ref-compatibility | Compatibility and known limitations
Source modules: `package.json`, `src\lib\core\fsm-connect.mjs`, `src\lib\device\device-adapter-factory.mjs`, `src\lib\core\fsm-lifecycle-prompts.mjs`, `docs\release-notes.md`.

### Contract

The supported first-run scope is a Windows host, dedicated Android device,
and real Dynamics 365 Field Service Mobile environment. The framework does not
support iOS or Windows app targets; Windows is the host. Respect the current Node engine ranges
in [dependency maintenance](#ref-dependencies), plus scenario-specific Python,
ADB, optional Azure CLI, or legacy Appium prerequisites. A factory/adaptor
capability declaration is an implementation claim, not a tested version matrix.
No universal Android/Dynamics 365 Field Service Mobile/WebView combination is certified by this document.

`connectFsm` documents older WebView `/json/version` attachment problems and a
separate raw-CDP alternative. It does not implement automatic fixture fallback.
Selectors, native dialog labels, English lifecycle text, layout/form factor,
custom forms, and corporate policies can change behavior. Custom PCFs need a
matching built-in route or customer adapter, not merely a recognized metadata
name.

### Example

When reporting a regression, include privately the source revision, Node/
dependency versions, Android/app/WebView versions, form factor, selected app,
and the focused scenario's actual outcome. Label missing channels explicitly.

### Effects and recovery

MDM/Conditional Access can prevent debugging, shell actions, or authentication;
the testkit does not bypass those policies. Legacy demos and advanced
measurement code have narrower/different cleanup guarantees than current
fixtures. M9 remains experimental and outside the supported first-run path. Use bounded reproduction and stop on unsupported surfaces. See
[setup diagnostics](#ref-errors-setup), [acceptance](#ref-device-acceptance),
and [unavailable capabilities](#ref-unavailable).

## ref-unavailable | Planned and unsupported surfaces
Source modules: `package.json`, `src\lib\device\device-adapter-factory.mjs`, `src\lib\index.mjs`.

### Contract

Use the commands actually listed in the [command index](#index-commands).
This package does not provide generic init, doctor, test-generation, semantic
recording, MCP-server or ADB-free automation commands. A coding assistant can
author an ordinary spec using the public APIs, not a separate runtime.

The built-in device factory supplies Android only. iOS and Windows-device
targets are unsupported. Experimental profile helpers remain opt-in.
A routed family does not promise every control operation; inspect its handler
and preserve explicit unsupported results.

### Example

For a missing customer control, use the [adapter SDK](#ref-pcf-overview) and
focused evidence rather than claiming automatic generation.

### Effects and recovery

Do not install similarly named packages, invent flags, start unreviewed servers,
or bypass policy to approximate an unavailable feature. Stop safely and retain
private evidence. See [CLI-agent setup](#guide-agent-setup),
[compatibility](#ref-compatibility), and [architecture](#ref-architecture).

