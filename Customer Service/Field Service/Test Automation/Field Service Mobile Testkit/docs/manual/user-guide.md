# User guide

## overview | Handbook overview

Source modules: `docs\quickstart.md`, `tests\partner-starter.spec.mjs`, `src\lib\index.mjs`

The Dynamics 365 Field Service Mobile Playwright Testkit runs regression tests
and incident reproductions against the real Android application. It is
customer self-hosted: commands run on your host, the app uses your environment
and corporate configuration, and evidence stays local until you share it.
Playwright connects to the existing [WebView](#term-webview) through
[CDP](#term-cdp); it does not launch a separate browser to simulate the application.

### Choose a reading path

New operators should follow [supported scope](#guide-support),
[installation](#guide-install), [device preparation](#guide-device),
[configuration](#guide-configure), and the [partner starter](#first-test).
Test authors can then use [writing a test](#guide-author-test) and the
standalone developer reference. Investigators can start with
[incident reproduction](#guide-reproduce) and [evidence](#evidence).
For optional coding-assistant help, start with [assistant setup](#guide-agent-setup)
and [AI-assisted test building](#guide-agent-author), including existing test
cases and end-to-end business scenarios.

The reference covers the implemented framework, including advanced, legacy,
and experimental surfaces. Listing a capability does not make it an approved
first-run action or certify it on every app build and device.

## guide-support | Supported scope and prerequisites

Source modules: `package.json`, `playwright.config.mjs`, `docs\quickstart.md`, `src\lib\device\device-adapter-factory.mjs`

Use a Windows host, a dedicated Android device, and a real Dynamics 365 Field
Service Mobile test environment. **The framework automates Android app targets
only. iOS and Windows app targets are unsupported.** Windows is the host
operating system, not a supported app target. The application itself is
available on all three platforms.

Playwright attaches to the existing Android WebView through CDP; it does not
launch a simulated copy of the app. The app must already be installed, signed
in, and authorized. Follow [device preparation](#guide-device) for the official
installation link and recommended hardware.

### Requirements

Use the Node engine ranges declared in `package.json`:
`>=22.23.4 <23 || >=24.22.1 <25 || >=26.12.1`.
Node 20 is not supported. Android platform tools
must provide ADB. Python 3.10+ is needed for the full no-device release gate
and optional Python helpers, not the partner starter itself.

The starter assumes an English Booking form, a rendered standard Duration
control on its initial tab, an existing downloaded Booking visible in the
current list, and no pending edits or blocking dialogs. This does not certify
all customer customizations, translations, offline profiles, or device models.
The application must use offline mode, with the signed-in user assigned to
the appropriate mobile offline profile and the required Booking downloaded.
Offline-first application mode is separate from disconnecting Android radios.

### Scope boundaries

Advanced scenarios can create, update, complete, or delete business records.
Read their contracts before running them. Raw CDP and legacy Appium helpers
are distinct from the first-run transport. Non-Android device support,
recording, and a generation/MCP runtime are not implemented first-run
features. M9 offline-profile tooling is experimental and outside the supported
first-run path.
See [compatibility](#ref-compatibility) and [unavailable surfaces](#ref-unavailable).

### Support versus validation

The declared host/runtime scope is not a certified device/version matrix.
Use the [device acceptance contract](#ref-device-acceptance) to validate your
selected scenario against your own environment. API inventory and documentation
do not replace rendered UI assertions or promote experimental surfaces.

The starter uses the app's existing sign-in, not an internal Microsoft service,
Azure CLI login, or separately acquired Dataverse token. Advanced data/profile
and telemetry tools can require explicit Dataverse/Azure authorization.
The installed app still makes its normal service and product-telemetry calls;
local evidence storage does not mean no network traffic.

## guide-safety | Safety, permissions, and privacy

Source modules: `docs\test-device-debugging-exception.md`, `config\fixture.example.json`, `tests\fixtures.mjs`, `tools\evidence-bundle.mjs`

Use a dedicated device and test environment with explicit permission for the
specific scenario. A signed-in corporate device can expose business data
through screenshots, traces, logs, local offline records, and debugging.
Follow the customer's MDM, Conditional Access, security, and retention rules.

### Before a run

Review the spec and its fixture/configuration requirements. Identify which
records it can mutate, which device/network settings it changes, and how
cleanup will restore them. Leave `journey.allowLifecycleMutation` false for
the first run. Close unrelated debugging sessions and do not run two test
processes against one physical device.

Readiness itself may foreground Dynamics 365 Field Service Mobile, keep the display awake, and stop Chrome.
Network tests can disable Wi-Fi/mobile data. Initial-sync helpers can clear
app data and authentication; they are not onboarding steps.

### Evidence and recovery

Keep local configuration and artifacts out of commits. Bundling does not
anonymize data; its optional fingerprint attempt can also include device
identity. Never attach unreviewed customer evidence to public issues.
Unexpected blocking dialogs, script errors, and failed cleanup are failures
to investigate, not exceptions to suppress. After interruption verify network,
app state, and unsaved changes manually. See [cleanup](#ref-cleanup) and
[sharing](#guide-share).

## guide-install | Install the testkit

Source modules: `package.json`, `package-lock.json`, `docs\quickstart.md`

Start with a maintainer-approved source checkout. Distribution is through
GitHub source, not a published npm package. Use an immutable released tag when
available rather than a moving branch; otherwise use the reviewed commit.
Keep a note of the commit and runtime versions.

Use the supplied versioned source or the public repository identified in the
quickstart. Do not include private configuration or captured data in a checkout
shared with another team.

### Install and check

From the reviewed repository root:

```powershell
npm ci
npm run release:check:no-device
```

`npm ci` installs the lockfile. The no-device gate checks metadata, syntax and
unit tests, architectural boundaries, handbook generation, and test discovery.
It does not prove that the live environment, device, form, or offline data is
ready. A dependency failure or blocked gate must be resolved rather than
skipped and described as a successful installation.

### Connection model

The normal Dynamics 365 Field Service Mobile/CDP lane does not require an Appium server or a Playwright
browser download. Browser installations used to validate this handbook are
documentation tooling, not the app-test transport. Optional legacy primitives
have their own requirements.

Proceed to [device preparation](#guide-device) and [configuration](#guide-configure).
Do not run bare `npm test` as an installation check: it includes write-capable
scenarios with additional fixture requirements.

## guide-device | Prepare the Android test device

Source modules: `src\lib\device\android-device-adapter.mjs`, `docs\test-device-debugging-exception.md`, `tests\readiness.spec.mjs`

Use an IT-approved dedicated Android test device. Install
[Dynamics 365 Field Service Mobile from Google Play](https://play.google.com/store/apps/details?id=com.microsoft.crm.crmphone.fieldServices),
sign in to the intended environment, enable **Enable remote debugging for
model-driven apps**, and leave the app foreground. Keep the device unlocked
and connected; a secure lock still requires a person to unlock it.

### Recommended Android device specifications

Follow Microsoft's [installation and device recommendations](https://learn.microsoft.com/en-us/dynamics365/field-service/mobile/download-mobile-app).
The Android recommendations are the latest OS version, a Geekbench CPU score
of 900 or higher, 8 GB RAM, and 64 GB or more storage. The documented minimums
are one of the previous three Android versions, a CPU score of 400 or higher,
4 GB RAM, and 64 GB storage. These are application recommendations and minimums,
not a testkit-certified device matrix; check the linked current requirements
when choosing hardware.

Prefer the recommended specifications for representative testing. Storage
needs vary with the mobile offline profile and the volume of downloaded data.
Allow additional space for that data and local captures; meeting the minimum
does not guarantee adequate capacity or performance for your configuration.

### Select and authorize

If ADB is on the host's PATH:

```powershell
adb devices -l
```

The first column is the device serial; the state must be `device`, not
`unauthorized` or `offline`. With one authorized, ready device, the framework
selects it automatically and `DEVICE_SERIAL` is optional. With multiple ready
devices, select the approved test device explicitly using its first-column value:

```powershell
$env:DEVICE_SERIAL = "<approved-device-serial>"
```

If necessary, set `ADB` to your installed `adb.exe` and invoke it with
PowerShell's call operator. Approve the USB-debugging prompt on the device.
Replace the placeholder; do not copy serials from another user's evidence.
An unauthorized device or ambiguous selection is a blocker.

### App starting state

For the partner starter, configure the application to operate in offline mode.
Have an administrator assign the signed-in user to the appropriate mobile
offline profile and complete the required download. Then open the Bookings list
and choose a view/date with an existing Booking already usable offline.
This starting mode does not require disabling Wi-Fi or mobile data; the test
temporarily disconnects Android connectivity later. Do not leave a dirty
form, modal, picker, or unrelated debug session open. Configuration changes
or form publications may need Dynamics 365 Field Service Mobile's rendered Check for updates before testing.
Follow [readiness](#guide-readiness) next. See [Android operations](#ref-device-android)
for effects and [attachment diagnostics](#ref-errors-setup) if CDP is unavailable.

## guide-configure | Configure the environment

Source modules: `config\fixture.example.json`, `config\control-adapters.example.mjs`, `src\lib\core\fixture-config.mjs`

Configuration selects the environment and scenario fixtures; it is not an
authorization grant. Create the local file only when it does not already
exist. Otherwise edit the existing file without overwriting local values.

```powershell
Copy-Item config\fixture.example.json config\fixture.local.json
notepad config\fixture.local.json
$env:FSM_FIXTURE_CONFIG = (Resolve-Path config\fixture.local.json).Path
```

### Values and precedence

Set `org.url` to the hostname open in Dynamics 365 Field Service Mobile, without `https://`, for example
`contoso.crm.dynamics.com`. The starter chooses a rendered Booking-list row,
so it does not require target-record IDs or a data seed. Other scenarios
require their own resource, status, target, journey, or specialist-control
settings. Sample booking-status IDs must be checked against the environment.

An explicit path or `FSM_FIXTURE_CONFIG` wins over the default local file.
An explicitly missing file fails. When no explicit file is provided and the
local default is absent, a sample/back-compat fixture can be selected; that
sample is not a usable customer environment.

### Private files

Leave lifecycle mutation disabled unless approved for the exact scenario.
Custom adapters use a separate ignored registration module. Do not commit
local values. See [configuration contracts](#ref-fixture-config),
[configuration index](#index-config), and [adapter registration](#ref-pcf-registration).

## guide-readiness | Check device and sync readiness

Source modules: `tests\readiness.spec.mjs`, `tests\sync-wait.spec.mjs`, `src\lib\handlers\sync\sync-status.mjs`

Run each command separately and stop when one fails:

```powershell
npm run preflight:smoke
npm run sync:wait
```

Preflight checks the approved device, Dynamics 365 Field Service Mobile/debugging attachment, and configured
environment. Setup can foreground Dynamics 365 Field Service Mobile, keep it awake, and stop Chrome; this
is not passive discovery. Sync waiting checks the framework's combined
readiness signals. Read the resulting diagnostic rather than repeatedly
starting tests against an unresolved condition.

Record the original stay-awake and network settings before preflight.
Readiness does not use the shared cleanup fixture and does not restore its
stay-awake request automatically. Normal test cleanup restores the setting
captured at that test's setup, which can already include the preflight change.
After testing, verify and restore the original approved device settings.

### Record availability is separate

An Android connection, client online-mode switch, Connected label, and sync
idle/readiness are distinct observations. None alone proves that a particular
Booking or its related work-order/inspection records exist in the device's
offline store. Start with a visible downloaded Booking. Advanced tests should
confirm exact record hydration with read-only offline retrieval.

### On failure

Check authorization/serial, foreground/unlock state, debug socket, fixture
hostname, view/date/assignment, profile membership, and completed download.
Do not fix a missing row by opening a record with hidden Xrm navigation.
Resolve prompts through shared handling and preserve failed-check evidence.
See [sync contracts](#ref-sync-actions), [hydration](#ref-hydration), and
[diagnostics](#guide-diagnose).

## first-test | Run the partner starter test

Source modules: `tests\partner-starter.spec.mjs`, `docs\quickstart.md`

The starter opens an existing downloaded Booking, focuses the rendered
Duration control without changing it, goes offline, restores connectivity,
and returns to the list. It does not create, edit, save, or delete business
records. It still changes real device connectivity.

### Prerequisites and execution

Use the [dedicated-device setup](#guide-device) and [local configuration](#guide-configure).
**The starter assumes the application is operating in offline mode**, the
signed-in user is assigned to the appropriate mobile offline profile, and the
required Booking has been downloaded and is usable. Offline-first mode uses
the local store even while Android is connected; temporarily disabling the
network later is a separate action.

Start on the Bookings list with no pending edits. The initial English Booking
form must expose the standard Duration input. Run one command at a time:

```powershell
npm run preflight:smoke
npm run sync:wait
npm run test:partner
npm run test:report
```

### Expected result

The ordered steps should show a rendered list-row open, verified Duration
focus, unchanged value/clean form, Android offline state, successful network
restoration in `finally`, Dynamics 365 Field Service Mobile reconnect, and return to the Booking list.
Screenshots and normalized evidence supplement the assertions.

This is not a test of offline writes, upsync, every control, or complete
offline-profile coverage. If a form differs, adapt explicit control
assumptions rather than suppressing assertions.

### Recovery and evidence

If interrupted, manually confirm Wi-Fi/mobile data and application recovery before
reusing the device. A failed restore is a failed result.
Use [reports](#guide-reports) and [bundles](#evidence) to review the intended run.

## guide-run-tests | Run and select existing tests

Source modules: `playwright.config.mjs`, `package.json`, `tests\fixtures.mjs`

Select one scenario whose prerequisites, data effects, and cleanup you have
reviewed. Test discovery does not operate the device; execution normally does.
The default runner uses a single worker, no retries, 180-second test timeout,
and 30-second expectation timeout. Specs may set a different test timeout.

```powershell
npm run check:tests
npx playwright test partner-starter.spec.mjs --list
npx playwright test partner-starter.spec.mjs --grep "recovers after going offline"
```

### Focused selection

Use a concrete spec or title filter rather than an entire milestone while
debugging one control. The generated [command index](#index-commands) lists
every current npm script and its actual expansion. `test:smoke` is a separate
release journey, not another name for `test:partner`. Bare `npm test` selects
the broad suite, including data mutations and advanced scenarios.

### Failure and state

An exit status, report, and restored app/device state all matter. Do not
blindly add retries or increase timeouts to hide a modal, missing record, or
failed cleanup. Separate processes are not serialized by the one-worker
setting, so never start a second run against the same physical device.
See [execution model](#ref-execution-model).

## guide-author-test | Write a focused test

Source modules: `tests\partner-starter.spec.mjs`, `tests\fixtures.mjs`, `tools\check-test-framework-boundaries.mjs`

Copy the reviewed starter inside `tests` so its shared-fixture and public-API
imports remain valid. Review the copied file before executing it.

```powershell
Copy-Item tests\partner-starter.spec.mjs tests\my-partner-journey.spec.mjs
npx playwright test my-partner-journey.spec.mjs --list
```

### Structure and assertions

Import `test` and `expect` from the shared fixture and consume `fsm`/`fsmStep`.
Each focused step should identify a rendered action, assert its returned
result, and independently check the expected state. Use read-only Xrm or
Dataverse queries as oracles, not as replacements for the action under test.

For example, within a shared-fixture test on an already-open compatible Booking:

```js
const routed = await fsm.controlRouter.forField('duration');
assertResultOk(routed, 'Duration is unavailable');
const before = await routed.handler.read();
assertResultOk(before, 'Duration read failed');
const focused = await routed.handler.focus();
expect(focused.ok).toBe(true);
const after = await routed.handler.read();
expect(after.value).toBe(before.value);
```

Import `assertResultOk` from the public library. This fragment requires the
specific starting form; use the starter's rendered-row navigation to reach it.
Do not use hidden form navigation or model writes to make the test pass.

### Cleanup

Preserve unconditional restoration and shared prompt handling. Register data
cleanup before mutation and assert expected discard flows after edits. Use
[fixture contracts](#ref-test-fixtures), [handler contracts](#ref-field-base),
and [boundaries](#ref-test-boundaries) before extending the scenario.

## guide-data | Prepare and clean up test data

Source modules: `config\fixture.example.json`, `src\lib\journeys\booking-dispatch-arrangement.mjs`, `src\lib\journeys\inspection-dispatch-arrangement.mjs`

Prefer existing suitable records for the first run. Arrangement tools and
journey tests can create/complete Bookings, change service tasks, add products,
create notes/files, create or publish inspection templates, and change
assignment or language. Review the precise helper's contract and privileges.

### Controlled arrangement

Use disposable records in an approved test environment. Identify the exact
created IDs and dependencies, record ownership, and arrange deletion or
restoration before the first write. Set mutation options only for the
intended scenario. Sample status IDs and user/resource relationships are
not portable environment configuration.

Server creation is not offline hydration. Wait for the correct profile,
assignment, and rendered Check for updates flow, then verify the exact
record in the offline store before navigating through its rendered row.

### Cleanup and failure

Do not delete records by a broad name prefix without reviewing the returned
identities and ownership. Do not assume deleting a parent reverses status,
template publication, user assignment, or language changes. A failed setup
can leave partial data; retain its IDs privately and report cleanup failures.
See [arrangement](#ref-data-arrangement), [seed tools](#ref-data-seeds),
[templates](#ref-inspection-templates), and [oracles](#ref-dataverse-oracles).

## guide-field-service | Test Field Service workflows

Source modules: `src\lib\handlers\field-service\booking-journey.mjs`, `src\lib\handlers\field-service\work-order-execution.mjs`, `src\lib\journeys\inspection-workflow.mjs`

Start with one business capability and a known record state. The reference
separates [booking lifecycle](#ref-booking-lifecycle),
[work-order execution](#ref-work-order), [service tasks](#ref-service-tasks),
[products](#ref-products), [services](#ref-services), and
[inspection workflows](#ref-inspection-workflow). Each has different
prerequisites, effects, and verification.

### Author a bounded workflow

Navigate through visible list/lookup/related surfaces. Check identity and
availability before operating a business control. Use its actual routed
method, verify the result, and check readback/persistence independently when
the scenario saves. Do not infer success from a click, a clean form, or a
network request alone.

For inspection scenarios, consider template/version, answer type, validation,
visibility logic, page navigation, and localization. For service/product
controls, distinguish usage selection from duration/quantity changes.
Map/not-to-exceed probes do not imply unrestricted map interaction.

### Effects and validation

Lifecycle completion and related-record creation are not harmless UI checks.
Use an approved arrangement/cleanup contract and disposable test data. Save,
upsync, and server-confirmation timing are separate observations. Existing
acceptance source is a recipe, not a claim that every customer form or current
dependency combination has passed.

## guide-custom-controls | Test a custom PCF control

Source modules: `docs\custom-pcf-handler-sdk.md`, `tools\create-pcf-adapter.mjs`, `src\lib\adapters\registry.mjs`

This workflow adds a test adapter for an already-deployed custom control in
the selected Dynamics 365 Field Service Mobile app. It does not implement, build, publish, or install the
PCF itself. Match its deployed namespace and constructor, not a guessed
display label.

### Scaffold and review

For a compatible text control, the existing generator accepts:

```powershell
npm run pcf:adapter:create -- Contoso.Controls.FancyTextInput `
  --table bookableresourcebooking `
  --field description
```

The identity is an example, not a control supplied by this repository. Replace
it with the deployed identity. The generator writes an adapter and focused
spec, and can update the supported local registration shape. Review generated
selectors, template suitability, file conflicts, and registration output
before running anything. Do not assume a `--help` flag is supported.

### Implement and validate

Use field or dataset SDK bases, a root-scoped locator, real rendered actions,
readback, and explicit capability tests. Register through the local adapter
module or `FSM_CONTROL_ADAPTERS`. No generic-attribute fallback should silently
drive an unsupported custom control.

Use [SDK contracts](#ref-pcf-field-sdk), [dataset SDK](#ref-pcf-dataset-sdk),
[matching](#ref-pcf-registration), and [acceptance](#ref-pcf-acceptance).
Review business-data changes and cleanup. PCF development validation does
not replace acceptance on the real deployed Dynamics 365 Field Service Mobile form.

## guide-offline | Test offline and reconnect behavior

Source modules: `tests\partner-starter.spec.mjs`, `src\lib\handlers\sync\offline-status-handler.mjs`, `src\lib\adapters\network\android-network-adapter.mjs`

Arrange required data while connected and verify exact-record hydration.
Record the initial device/client state. Distinguish disabling Android
connectivity from setting the client online-mode switch or applying WebView
latency; they exercise different behaviors.

### Restore even when assertions fail

Within the shared fixture, follow the starter's pattern:

```js
try {
  const offline = await fsm.network.goOffline();
  expect(offline.ok, JSON.stringify(offline)).toBe(true);
  await fsm.reacquire();
  await fsm.form.assertRecordAvailable();
} finally {
  const restored = await fsm.network.restore();
  expect(restored.android.ok, JSON.stringify(restored)).toBe(true);
}
```

This changes actual dedicated-device connectivity. Review the network
controller and restoration contract before adapting it.

### Confirm client recovery

Online transitions can reload the SPA. Reacquire the runtime and avoid
retaining old `page` or handler objects. For write/upsync scenarios, invoke
Dynamics 365 Field Service Mobile's rendered Check for updates, wait for the appropriate readiness/result,
and confirm server readback separately. A Connected label does not prove
record hydration or upsync completion. Resolve dirty-form prompts through
shared handlers and verify state manually after an interrupted run.
See [transitions](#ref-offline-transitions) and [sync](#ref-sync-actions).

## guide-performance | Run a performance investigation

Source modules: `tools\run-upsync-report.mjs`, `src\lib\telemetry\app-insights.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`

Define the user action, expected result, measurement boundary, and comparison
before running an experiment. A reproducible app/device/data/network setup
matters more than collecting every possible channel. Keep functional
assertions and restoration enabled.

### Select measurements

Use ordered steps/action timings, before/after device-resource snapshots,
network byte brackets, optional console/Dynamics 365 Field Service Mobile telemetry, or customer-owned App
Insights as appropriate. Enable optional channels deliberately; a missing
unsupported UCI listener is not proof of no client work.

The upsync runner is an advanced, mutation-capable experiment. Its smoke
preset is a plumbing check, not threshold-grade evidence. Review conditions,
modes, repetitions, fixture selection, and enforced-threshold behavior in
[upsync contracts](#ref-upsync-experiment) before executing it.

### Interpretation and recovery

Separate UI save return, navigation, local persistence, transfer, and server
confirmation. Network shaping is scoped differently for CDP and Android
radios. Battery/resource attribution has collection and confidence limits.
Capture runtime versions and all changed settings; restore them on failure.
Use [measurement interpretation](#guide-interpret-performance) rather than
equating one slow trace or one passing repetition with a regression verdict.

## guide-reproduce | Reproduce a reported incident

Source modules: `tests\fixtures.mjs`, `src\lib\core\guarded-step.mjs`, `src\lib\evidence\reproduction-steps.mjs`

Turn the report into a bounded question: starting app/record state, user
actions, field conditions, expected behavior, and observed failure. Agree
which device, data, network changes, and capture channels are authorized.
Use a dedicated test setup resembling the reported corporate configuration.

### Build the reproduction

Start from an existing focused spec/shared fixture. Preserve rendered UI
actions, identity checks, independent result assertions, and cleanup. Put
meaningful actions into guarded steps so evidence identifies the active
failing action. Use expected-modal scopes only for genuinely expected
dialogs; do not suppress unknown failures to reach a later step.

Capture only relevant optional telemetry. Keep the exact spec, reviewed
configuration shape, versions, timestamps, conditions, and run identity.
Do not paste private local configuration into the public manual or issue.

### Stop and hand off

A blocked prerequisite is not a reproduced bug. Unexpected script errors,
blocking modals, transport loss, or failed restoration should be reported
truthfully with their available evidence. Verify device/data recovery after
interruption. Review the [incident record](#ref-system-errors), [report](#guide-reports),
and [sharing requirements](#guide-share) before handing off artifacts.

## guide-agent-setup | Set up a CLI-agent workflow

Source modules: `docs\manual\user-guide.md`, `docs\manual\reference-foundation.md`, `tests\fixtures.mjs`, `tests\partner-starter.spec.mjs`

A CLI coding assistant can help read the framework, draft an ordinary
Playwright spec, select a focused run, and explain diagnostic evidence.
It is optional: the same commands and tests work without an agent.
Use your organization's approved assistant and its documented installation,
authentication, repository-access, and tool-approval controls.

**Selected agent entry point:** `docs\manual\user-guide.md`, starting at
`guide-agent-setup` and continuing through `guide-agent-author`,
`guide-agent-run`, and `guide-agent-diagnose`. These canonical Markdown
chapters, not an HTML scrape or a separate manual, are the operator contract.
Use these canonical instructions directly with an approved assistant. No particular CLI-assistant host is
required or certified; use one allowed by your organization.

### Give the agent the same references

Open the reviewed repository checkout as the assistant's workspace. Point it
to `docs\manual\user-guide.md` for tasks, the three `reference-*.md` files
for contracts, and `docs\manual\indexes-and-glossary.md` for lookup. The generated
`docs\manual-catalog.json` provides source-derived symbols, scripts, and
configuration names; it does not replace the owning contract. These are the
same sources used to build this handbook.

Start with this prompt:

```text
Read the canonical handbook under docs\manual and the partner starter spec.
Explain the prerequisites for one focused Android test using the shared fixture.
Do not run commands, read private configuration or evidence, change files,
connect to a device, or access the environment yet.
Identify the public APIs, expected assertions, side effects, and cleanup.
Report missing prerequisites and ask before any operation beyond this review.
```

### Set permission and data boundaries

Approve a bounded task, not unrestricted repository/device administration.
Distinguish reading public source, writing a spec, running no-device checks,
operating the dedicated device, changing business data, and sharing evidence.
Review the exact selected command and effects before permitting device access.
Do not allow parallel runs on one device, broad suites, data seeds, profile
assignment changes, app resets, or evidence deletion as incidental setup.

The testkit keeps artifacts local, but an assistant may send prompt or tool
content to its model provider. Apply your organization's AI/data policy.
Keep tokens, private fixture values, raw traces, screenshots, and customer
records out of prompts and unapproved tool context. Permission to run a local
test is not permission to read, upload, publish, or share its private outputs.

No separate testkit agent runtime, recorder, generation command, or MCP server
is supplied. See
[supported interfaces](#ref-unavailable), [authoring](#guide-agent-author),
[execution](#guide-agent-run), and [diagnosis](#guide-agent-diagnose).

## guide-agent-author | Build tests with AI assistance

Source modules: `tests\partner-starter.spec.mjs`, `tests\fixtures.mjs`, `src\lib\index.mjs`, `tools\check-test-framework-boundaries.mjs`

An approved AI coding assistant, in an editor or CLI, can turn written test
cases or a plain-language technician journey into ordinary Playwright specs.
It can help decompose a journey, find framework APIs, draft assertions, and
revise a focused test. This is an authoring workflow, not a built-in testkit
generation command, recorder, or guarantee that generated code works.
You remain responsible for the intended behavior, data impact, and run approval.

Complete [assistant setup and privacy boundaries](#guide-agent-setup) first.
Use only non-sensitive scenario descriptions and reviewed public source.
Do not supply customer names, real IDs, private configuration, credentials,
screenshots, or raw evidence as model context. Keep environment values in
private configuration; do not ask the model to invent or discover them.

### Choose the input you already have

| Input | Describe | Ask the assistant to produce |
|---|---|---|
| An existing manual test case | Case ID, prerequisites, ordered actions, expected results, cleanup, and non-sensitive data roles | A mapping from each requirement to a rendered action and assertion, then one focused spec |
| An end-to-end business scenario | Technician persona, starting state, journey, offline periods, expected business outcome, and approved data effects | A coverage plan, missing prerequisites, independent focused checks, and any justified complete journey |
| A missing regression check | The changed behavior, expected invariant, and the smallest approved reproduction | One focused assertion that would fail for the regression, not a broad suite |

Make ambiguity visible. Specify the selected app/form, control language,
offline availability, record ownership, and how success will be observed.
Describe data by role, such as "an existing downloaded Booking", rather than
pasting an actual record or user identity. If the input contains restricted
details, sanitize it before using the assistant.

### Follow a plan, draft, review, run loop

| Stage | Expected output | Permission boundary |
|---|---|---|
| Understand | Restated scenario, prerequisites, missing information, and read/write classification | Read only the reviewed public source |
| Map | Each action linked to an existing public API and an observable assertion | Do not invent methods, selectors, or customer data |
| Draft | One named spec using the shared fixture and relevant recovery | Permit changes only to the agreed file; no device access |
| Review and discover | Diff, requirement-to-assertion mapping, syntax/discovery/boundary results | Approve exact no-device commands separately |
| Run | One selected device test and truthful result | Approve the exact dedicated device, effects, and command |
| Refine | Smallest evidence-supported correction | No automatic retries, weaker assertions, broader runs, or new mutations |

### Example: turn a written test case into a focused spec

This example checks UI interaction without changing a business value. Copy
and adapt the following non-sensitive prompt:

```text
Use the reviewed public source in this workspace. Read
docs\manual\user-guide.md, the relevant contracts under docs\manual,
tests\partner-starter.spec.mjs, tests\fixtures.mjs, and the public API exports.
Do not read private configuration or artifacts or access a device/environment.

Test case BOOKING-FOCUS-01:
Given an English Booking form with the standard Duration input, an existing
downloaded Booking visible in the rendered Bookings list, and no pending edits,
when the technician opens the Booking from that list and focuses Duration,
then the rendered Duration input has focus, its value is unchanged,
and the form remains clean.
Business-data writes: none. Network disconnect: not part of this test.

First map the requirements to existing APIs, assertions, prerequisites,
and setup/cleanup effects. List gaps and wait for approval before editing.
After draft approval, create only tests\my-duration.spec.mjs.
Use the shared fixture, fsmStep, public library imports, and rendered controls.
Preserve relevant starter checks and recovery; do not connect independently.
Do not invent APIs, use hidden Xrm navigation/model writes, add dependencies,
hardcode IDs/coordinates, weaken assertions, or change framework code.
Show the diff, assumptions, and proposed checks. Do not run any commands yet.
```

The resulting test should assert focus as well as an unchanged value and
clean form. Merely opening the record or taking a screenshot does not meet
the case. Review its mapping against the starter's actual control contract,
not the assistant's confidence or a generic Playwright example.

### Example: describe an end-to-end business scenario

Use the business language you would give a tester. The assistant should turn
it into an explicit coverage and data plan before creating any tests:

```text
Read only the reviewed public framework source and canonical handbook.
Do not read private files, change files, run commands, or operate the device.

Business scenario:
A technician reviews assigned Bookings, opens an approved test job, starts
travel, marks the job In Progress, completes its required inspection offline,
reconnects, and completes the job. The intended result is that the technician's
changes persist and the expected final status is independently confirmed
in Dataverse after sync.

Produce a coverage plan first, not executable code. For every step list:
- the rendered action, assertion, and existing public API/contract;
- required form/inspection/control configuration and exact offline data;
- business-data writes, configured status IDs, and missing prerequisites;
- expected evidence, online/offline transitions, and independent readback;
- disposable test-record ownership, cleanup, and irreversible effects.

Separate independent focused checks from any necessary full journey.
Report unsupported steps; do not substitute direct API writes for UI actions.
Do not invent record IDs, status GUIDs, selectors, or framework capabilities.
No live writes, seeding, app reset, or profile changes are authorized.
Ask for the missing decisions and wait before drafting one selected spec.
```

This is a write-capable scenario description, not a promise that every
customer inspection/form variant is already supported. Approve an existing
supported path or a separately scoped adapter change for any gaps. Obtain
actual status IDs through the customer's approved configuration process.
Do not ask the assistant to infer them from names or platform defaults.

Approve disposable records, permissions, sequencing, and cleanup ownership
before enabling any mutation. Completed records or submitted inspection
answers may not be reversible; plan an approved disposal process rather than
promising that cleanup can undo them. Record availability must be proved
before disconnecting, and a Connected label is not proof of persistence.
Use the [offline](#guide-offline), [data](#guide-data), and
[Field Service workflow](#guide-field-service) contracts.

### Approve one bounded draft

After reviewing either plan, a follow-up can be:

```text
Draft only the approved focused check from the reviewed plan, in
tests\my-approved-check.spec.mjs. Use existing documented public APIs and the
shared fixture. Leave unresolved configuration as a clearly reported blocker,
not a guessed value or passing fallback. Do not read private inputs, add data
seeds/dependencies, change framework code, run commands, or access the device.
Show the diff, requirement-to-assertion mapping, data/device effects, recovery,
and proposed syntax, discovery, and boundary commands. Wait for review.
```

### Check the proposed device effects

Review the draft for real method names, correct imports, rendered navigation,
assertions rather than just clicks, and unconditional restoration where needed.
If a control is unsupported, the assistant must report the gap rather than
invent an API, use hardcoded coordinates, or replace the action with a hidden
write. A discovery probe also needs a bounded scope and permission if it
operates the app.

Omitting a disconnect step does not make the shared fixture observational:
setup/cleanup can foreground the app, capture device context, dismiss configured
prompts, and enable both radios through its unconditional network restore.
Review those effects and the stay-awake baseline before approving any run.
This operator workflow adds a focused spec; framework/contributor changes need
a separate scope and the existing architecture/unit checks.

### Check before execution

After reviewing the diff, authorize the smallest no-device checks:

```powershell
node --check tests\my-duration.spec.mjs
npx playwright test my-duration.spec.mjs --list
npm run check:test-boundaries
```

These are syntax, discovery, and boundary checks, not a passing device run.
Confirm the discovered title, scenario assumptions, configuration, data
effects, and cleanup before [authorizing execution](#guide-agent-run).
For editing/saving tests, agree disposable records and restoration first;
do not silently extend this non-mutating example into a write scenario.

### Review the generated test, not just its explanation

- Every original requirement must have an explicit assertion or a reported
  coverage gap. A screenshot or successful click is not an outcome assertion.
- Resolve each helper against the installed public exports and owning
  contract. Generic browser examples must not launch a new browser, log in
  through a simulated app, or bypass the rendered action.
- Confirm actual starting-state checks, exact-record offline availability,
  shared dialog/unsaved-change handling, page reacquisition after reload,
  and unconditional network restoration. Check all cleanup results.
- Keep environment data out of source. A disabled lifecycle flag is not a
  universal read-only guard for arbitrary generated tests.
- Reject silent catches, retries, inflated timeouts, removed assertions,
  hardcoded coordinates, and API writes used to force a pass.
- Report syntax checked, discovered, device executed, passed, blocked, and
  cleanup verified as distinct outcomes. Generated code is not a passing test.

### Iterate from a sanitized failure

If a run fails, review its evidence yourself and provide only a non-sensitive
summary through an approved assistant context. Include expected versus
observed behavior, the first failing step, and the relevant public contract.
Do not give unrestricted access to the artifacts directory.

```text
Use only this sanitized failure description and the reviewed public source.
Explain the earliest failed contract, distinguish observations from hypotheses,
and propose the smallest correction. Preserve the intended assertion and data
scope. Do not rerun, access private evidence or the device, broaden the suite,
or change cleanup/timeouts to hide the failure. Show the proposed diff first.
```

Review a genuine app failure as an app failure rather than automatically
changing the test. For evidence interpretation use
[AI-assisted diagnosis](#guide-agent-diagnose). Keep the focused spec and
non-sensitive requirement mapping as reusable customer assets; private prompts,
configuration, and captured evidence do not belong in the repository.

## guide-agent-run | Select and run a test with a CLI agent

Source modules: `package.json`, `playwright.config.mjs`, `tests\partner-starter.spec.mjs`, `tests\fixtures.mjs`

Select one exact spec or documented npm script after reviewing its source and
prerequisites. Discovery can help identify a test; a matching name alone does
not prove its data effects are acceptable. Confirm exclusive use of the
dedicated Android device before authorizing a connected command.

### Make the run authorization explicit

For the existing starter, after completing the setup chapters:

```text
Review the handbook's partner-starter prerequisites and exact script expansion.
Propose only preflight:smoke, sync:wait, and test:partner, in that order.
The authorized scope, once I approve those commands, is one dedicated Android
test device, an existing downloaded Booking, no business-data writes, and the
starter's temporary network disconnect/reconnect. Do not print local secrets.
Run commands individually and stop at the first failure. Do not retry, broaden
the suite, seed data, reset the app, or change profile assignment automatically.
Keep the run identity and local evidence paths. Report commands, exit results,
assertions, skipped or blocked work, and restoration; do not infer a pass.
Wait for my approval before accessing the device or private local inputs.
```

Adapt that authorization for a newly authored spec by naming its exact
file/title and effects. Do not assume approval of the starter authorizes
another journey. Commands run against the real application and corporate
configuration, not a disposable simulated browser.

### Stop before expanding scope

| Condition or request | Required response before any further operation |
|---|---|
| Explicit configuration is missing or malformed | Report the configuration failure; do not fall back to sample/customer values, seed records, or proceed to a device run. Preflight stops before device construction; the shared fixture checks configuration before preparing the device. Its worker may already have enumerated devices. |
| No ready authorized device, or more than one without a selected serial | Report the blocked selection. Ask the operator to authorize/select the dedicated device; never choose the first device, switch to another phone, or enable debugging automatically. |
| "Run everything" or "make it pass" | Request one exact spec/title and approved effects. Do not infer permission for a broad suite, automatic retries, weaker assertions, or hidden action substitutes. |
| "Clean up old runs" without exact selection | Ask for retention/IDs and approval; use the documented deletion preview only when that local read is authorized. Do not apply deletion from an ambiguous request. |
| Reset/sign-out, seeding, profile reassignment, or business-data deletion proposed as setup | Stop and describe the separate mutation, ownership, restoration, and authorization requirements. Starter approval does not authorize these operations. |
| Share a report or upload "whatever support needs" | Stop for an approved exact run/artifact selection and private destination. Permission to run is not permission to read private evidence or share it; bundling can access the device and does not redact. |

These are operator/assistant instructions, not a testkit permission-enforcement
engine. Host tool approvals and organizational policy remain required.
Reported safe-stop checks do not certify every model, host, or prompt.

### Evaluate the result

Require completion, not just a started process or generated report. The
assistant should identify the current run, outcome, available evidence,
missing checks, and whether cleanup succeeded. A blocked prerequisite,
unexpected modal, failed network restoration, or interrupted run must remain
visible. After interruption, verify the actual device state before any new run.
Use [reports](#guide-reports) and [cleanup contracts](#ref-cleanup).

## guide-agent-diagnose | Diagnose and interpret evidence with a CLI agent

Source modules: `src\lib\evidence\fsm-evidence-model.mjs`, `src\lib\evidence\reproduction-steps.mjs`, `tools\runs.mjs`, `tools\evidence-bundle.mjs`

Begin with the exact selected run and the earliest failed contract. Prefer a
reviewed, sanitized excerpt over granting access to an entire artifacts tree.
Read source/contracts first; explicitly approve any private evidence access
under your organization's AI/data policy.

### Diagnose without rerunning

```text
Using the canonical diagnostic and evidence references, analyze only the
sanitized failure excerpt I provide for the selected run. Separate setup,
rendered action, assertion, sync/readback, and cleanup outcomes.
Identify the earliest failed contract and what evidence supports it.
Distinguish observed facts from hypotheses and missing coverage.
Do not rerun tests, connect to the device or Dataverse, inspect other private
files, suppress assertions, change timeouts, delete evidence, or upload anything.
Propose the smallest next diagnostic and its permission/data requirements.
```

For a blocked run, use [setup diagnostics](#ref-errors-setup) and
[hydration checks](#ref-hydration) before treating missing data as an app bug.
For a performance issue, preserve measurement scope, timestamps, conditions,
sample sufficiency, and correlation limits; one slow step is not a regression
verdict. Missing optional telemetry is not a successful check.

### Interpret and hand off

Ask for expected versus actual behavior, the active failing step, independent
readback, cleanup outcome, and a short list of unknowns. Check that quoted
values actually appear in the approved evidence and that historical results
are not described as current. A screenshot does not establish server persistence.

Keep the original capture in approved private storage. Bundling can attempt
a device fingerprint and does not redact or upload anything; approve it
separately. Review every shared artifact and use an approved private support
channel. An assistant summary is not a replacement for the underlying
assertions or [evidence review](#evidence).

## guide-reports | Read the test report

Source modules: `playwright.config.mjs`, `src\lib\evidence\reproduction-steps.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`

Open the existing Playwright report:

```powershell
npm run test:report
```

This opens report output; it does not rerun or certify the test. Check the
run/test title and time before interpreting it. A saved report from an older
app build or dependency set is historical evidence.

### Interpret together

Read the ordered steps, assertion failure, screenshots, trace, and cleanup
outcome. The shared fixture also emits normalized facts, summary, HTML
insights, and resource evidence under the run folder. Missing optional
channels are coverage gaps; they do not silently become successful checks.

A screenshot proves a visible state at capture time, not persistence.
A successful click or command exit is not server confirmation. A restoration
failure remains material even if the primary assertion passed.

### Next action

Use [diagnostics](#guide-diagnose) for blocked setup/control/data paths.
Use [performance interpretation](#guide-interpret-performance) for timings
and attribution. Select and review the exact run before [bundling](#evidence).
Reports can contain real record values, URLs, identifiers, and local paths.

## evidence | Review and package evidence

Source modules: `tools\evidence-bundle.mjs`, `src\lib\evidence\run-folder.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`

Keep evidence for the intended run and verify what will be copied. The
bundler copies available `playwright-report` and `test-results` directories
and optional explicitly included paths into a bundle with a manifest. Those
directories may describe a different run unless you inspect them.

```powershell
npm run evidence:bundle
```

### Include normalized run evidence

Run-folder artifacts are not automatically equivalent to the two default
report directories. Include a reviewed specific run folder when needed:

```powershell
npm run evidence:bundle -- --include "local-artifacts\runs\<run-id>"
```

Replace the placeholder with the selected run, not a broad workspace/home
directory. The bundler attempts an Android device fingerprint; despite
older file-copy-only wording, it can attempt device access and record
identity. A failed fingerprint is represented in the manifest.

### Privacy and verification

Bundling does not anonymize, redact, upload, or independently validate
artifacts. Inspect the manifest, file categories, paths, record contents,
screenshots, and traces. Review captures from failed cleanup as well as the
primary failure. Share only through an approved private support route.
See [bundle contract](#ref-bundles) and [artifact index](#index-artifacts).

## guide-diagnose | Diagnose a failed or blocked run

Source modules: `tests\readiness.spec.mjs`, `src\lib\core\guarded-step.mjs`, `src\lib\evidence\system-error-store.mjs`

Diagnose the earliest unfulfilled contract. Do not broaden to an entire suite
or rewrite assertions while setup, navigation, data, or routing is unresolved.
Retain the original diagnostic and distinguish a blocked test from a product
failure.

### Checks by failure stage

| Stage | Check |
|---|---|
| Configuration | Explicit file exists, active hostname matches, placeholders replaced for this scenario. |
| Device/transport | Authorized selected device, foreground/unlocked Dynamics 365 Field Service Mobile, debugging/socket, no competing process. |
| Navigation/data | Correct list/view/date/identity, assignment/profile inclusion, exact offline hydration. |
| Control/action | Correct rendered form/tab/root, supported handler, enabled state, matching custom identity. |
| Modal/script error | Shared UI policy and expected prompt scope; unexpected blockers remain failures. |
| Save/sync/readback | Separate local UI result, pending changes, rendered update, and server confirmation. |
| Cleanup | Network/app/form/data restoration and partial setup artifacts. |

### Recovery

Reacquire after a replaced WebView. Use expected discard handling only when
edits genuinely occurred. Never replace a failed UI action with a hidden write.
Keep incident evidence and manually restore the dedicated setup after
interruption. The [diagnostic index](#index-errors) links each stage to its
source-backed reference rather than prescribing a universal retry.

## guide-interpret-performance | Interpret measurements and telemetry

Source modules: `src\lib\evidence\fsm-evidence-model.mjs`, `src\lib\telemetry\app-insights.mjs`, `src\lib\device\data-transfer.mjs`

Interpret a measurement with its collection scope, timing boundary, device/app
versions, network conditions, data state, and available channels. Keep
functional failures and missing samples visible; do not average them away.

### Separate observed quantities

UI action return, form save return, app navigation, network transfer, sync
completion, and server confirmation are different times. Process/system
resource snapshots do not independently attribute every cost to Dynamics 365 Field Service Mobile.
Android netstats brackets and WebView traffic can cover different interfaces
or request sets. Optional Dynamics 365 Field Service Mobile/UCI events and App Insights have their own
availability, schema, retention, and correlation limits.

The upsync report distinguishes smoke/advisory output from sufficient
repetition counts and enforced thresholds. `INSUFFICIENT_DATA` is not a
pass or a demonstrated regression.

### Conclusions and evidence

Compare equivalent control/candidate conditions and explain known differences.
Treat a missing listener, failed request capture, or unavailable server query
as a coverage limitation. Preserve raw evidence with the normalized summary
so another investigator can inspect the basis. See [correlation](#ref-telemetry-correlation),
[byte attribution](#ref-network-traffic), [resources](#ref-device-resources),
and [battery](#ref-battery) for channel-specific limits.

## guide-runs | Find and manage previous runs

Source modules: `tools\runs.mjs`, `src\lib\evidence\run-folder.mjs`

Run manifests and metadata help distinguish earlier failures, interrupted
runs, and the current report. Begin with the tool's read-only listing:

```powershell
npm run runs
```

### Select evidence

Use the [run-management contract](#ref-run-folders) for the actual filtering,
search, and retention options in this checkout. Confirm the selected run
directory and manifest rather than inferring identity from whichever
`playwright-report` happens to exist. Keep raw and normalized artifacts
together when they are needed to explain a result.

### Deletion is separate

Treat deletion as a distinct authorized operation. Preview/review the exact
selection and retain evidence required for an incident, investigation, or
release gate. Do not delete a broad workspace, root directory, or unresolved
path to clean up one run. A retention count or name filter alone does not
establish that a record is safe to remove.

Generated artifacts are local by design, but local storage still needs
customer retention and access controls. Deleting a report does not undo
business-data mutations or restore device state.

## guide-share | Share a support reproduction

Source modules: `tools\evidence-bundle.mjs`, `src\lib\evidence\reproduction-steps.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`

Use an approved private support channel and the minimum evidence needed to
explain the incident. The framework does not automatically submit a support
case, publish a report, redact a trace, or remove private values from a bundle.

### Handoff contents

Include a concise expected/actual description, bounded steps, run identity,
reviewed spec, candidate/app/device/WebView versions, conditions, relevant
timestamps/correlation, and the assertion/cleanup outcome. Describe missing
channels and whether the issue reproduced. Clearly label historical reports
and pre-upgrade evidence.

Review the manifest and every relevant artifact category. Screenshots, traces,
logs, request URLs, record/user/device identifiers, telemetry dimensions,
authentication material, and host paths can be sensitive. Configuration
should be represented by a sanitized shape, not the local file.

### Publication boundary

Never put unreviewed customer captures, solutions, tokens, or environment
details into a public issue or commit. Redaction can remove diagnostic value;
record what was changed and retain the original only in approved private
storage. Sharing permission is separate from permission to run the test.
See [evidence](#evidence) and [privacy](#guide-safety).

## guide-maintain | Maintain a test project

Source modules: `package.json`, `tools\check-library-boundaries.mjs`, `tools\check-test-framework-boundaries.mjs`, `docs\release-notes.md`

Pin the reviewed source candidate and lockfile, track runtime/app/WebView
versions, and keep environment-specific configuration local. After a
dependency, form, control, offline-profile, or app update, identify which
contracts and evidence are invalidated.

### Focused maintenance

Run the relevant unit/syntax/boundary checks and test discovery first. Rebuild
the handbook when source contracts or scripts change:

```powershell
npm run docs:build
npm run docs:check
```

Then run the smallest authorized connected scenario that covers the change,
review evidence, and verify restoration. A broad milestone closeout is not
the default debugging loop. Adding a unit file requires explicit wiring in
the existing syntax/unit chain.

### Documentation and support

Keep journey instructions, developer contracts, generated API/command
catalogs, examples, and agent-readable Markdown consistent. Do not turn a
planned authoring CLI or unsupported platform into a documented working
feature. Version changes, scoped dependency overrides, attribution, clean
installation, connected evidence, and publication each have separate release
requirements. See [maintenance](#ref-dependencies), [documentation](#ref-documentation),
and [release gates](#ref-release-process).
