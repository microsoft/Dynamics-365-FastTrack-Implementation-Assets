# Runtime reference

This reference covers offline/sync, network, devices and transports, deployed-control test adapters, Dataverse fixtures, evidence, and measurements. The first-run path uses a dedicated Android device, a Windows host, and Playwright/CDP. An exported helper is not a claim that every device, workload, or advanced scenario has been validated. M9 offline-profile analysis and benchmarking remain experimental and outside that first-run path.

Examples assume the shared `tests\fixtures.mjs` fixture and public `src\lib\index.mjs` API unless stated otherwise. They are documentation, not authorization to change an environment or operate a device. Use rendered UI for actions under test, read-only client/server oracles for verification, and explicit opt-in for data mutation. Always restore changed state, including on assertion failure. Diagnostic output, reports, screenshots, and bundles are not anonymized.

<a id="ref-sync-routing"></a>
## ref-sync-routing | Sync routing and handlers

Source modules: `src\lib\routers\sync-router.mjs`, `src\lib\handlers\sync\registry.mjs`, `src\lib\handlers\sync\sync-status-handler.mjs`, `src\lib\handlers\sync\offline-status-handler.mjs`, `tests\sync-router.unit.mjs`

### Contract

The fixture exposes `fsm.sync`, a `SyncRouter`. `route()` defaults to `{ surface: 'status', source: 'runtime' }`. Accepted surfaces are `status`, `offline`, and `offline-status`; the latter two resolve to `offline-status-drawer`. A successful route includes `ok`, `route`, `family`, `source`, `surface`, registration evidence, and a handler. Unsupported input returns `unsupported-sync-surface`, including the supported names. Handler-resolution failures are returned rather than silently selecting a different surface.

The router reads a fresh status before resolving a handler. A failed status read is retained as error evidence; a successful route alone does not assert sync readiness. `read()` delegates to the status handler and returns the status snapshot, not the route envelope. `waitForConnectivity(expected)` compares the normalized classification, polling every 500 ms for up to 120 seconds by default; timeout returns `connectivity-wait-timeout`.

### Example

```js
const routed = await fsm.sync.route({ surface: 'offline-status' });
expect(routed.ok).toBe(true);
const inventory = await routed.handler.inventory();
```

### Effects and recovery

Routing and status reads are observational. Opening the drawer, checking for updates, and closing it are separate handler actions. Page replacement requires fixture reacquisition so the router and its handlers use the current runtime.

Related: [Connectivity and client modes](#ref-connectivity-status), [Sync triggers and readiness](#ref-sync-actions), [Disconnect, reconnect, and page replacement](#ref-offline-transitions).

<a id="ref-connectivity-status"></a>
## ref-connectivity-status | Connectivity and client modes

Source modules: `src\lib\handlers\sync\connectivity-status.mjs`, `src\lib\handlers\sync\client-online-mode.mjs`, `src\lib\handlers\sync\sync-status.mjs`, `tests\connectivity-status.unit.mjs`

### Contract

`classifyConnectivityStatus(label)` recognizes English phrases in priority order: `error`, `not-connected`, `pending-changes`, `refreshing`, `connected`, otherwise `unknown`. Its convenience predicates classify the label rather than using a substring such as `Connected`, which would incorrectly match `Not connected`. These are observed UI-label contracts, not a localization-independent platform protocol.

`readSyncStatus({ device, page })` combines the offline-button ARIA label, native sync notification, and WebView overlay. `connected` includes `pending-changes`, but `ready` does not: pending changes, refreshing, a native notification, or a busy overlay make `busy` true. Errors prevent readiness. Missing/failed UI reads can yield unknown state; native notification-read failure is treated as absence, not positive proof of idleness.

`readClientOnlineMode(page)` separately inspects a visible rendered switch. For a `Work offline` switch, checked means online mode is false; for an online-mode switch, checked means true. It returns context, semantics, checked state, online mode, and a live rectangle, or `online-mode-toggle-unavailable`.

### Effects and recovery

`setClientOnlineMode(fsm, desired)` taps the rendered switch only when necessary and waits up to 60 seconds. It may reacquire a closed page; failure returns `online-mode-toggle-timeout`. Save and restore the original mode. This switch is not Android radio state, server reachability, record hydration, or the offline-first client's `isOffline()` storage mode.

Related: [Offline record availability](#ref-hydration), [Android connectivity adapter](#ref-network-android).

<a id="ref-hydration"></a>
## ref-hydration | Offline record availability

Source modules: `src\lib\handlers\form\oob-field-coverage.mjs`, `src\lib\core\record-navigation.mjs`, `tests\oob-field-coverage.unit.mjs`, `tests\record-navigation.unit.mjs`

### Contract

Server creation, an online radio, a `Connected` label, and sync readiness are separate from availability in the device's offline database. Before disconnecting, confirm the exact record through the read-only offline API. `confirmOfflineBooking(page, bookingId)` strips braces, lowercases the ID, and retrieves booking identity, name, and start time through `Xrm.WebApi.offline.retrieveRecord`. Success requires the returned normalized identity to match. Failures distinguish unavailable offline API, record unavailability, identity mismatch, and evaluation failure.

`findOpenableBookingIds(page)` queries up to ten offline bookings ordered by descending start time. It returns `ids`, `records`, and source information; an empty result has `ok: false`. Its name identifies candidates, not a guarantee that every candidate has a rendered row, the required related records, or permission to complete the scenario.

### Example

In a spec directly under `tests`, with a known Booking ID:

```js
import { confirmOfflineBooking } from '../src/lib/index.mjs';

const hydration = await confirmOfflineBooking(fsm.page, bookingId);
expect(hydration.ok, JSON.stringify(hydration)).toBe(true);
```

### Effects and recovery

This is a read-only oracle, not a navigation mechanism. Open the confirmed booking through the framework's rendered Booking-list row. Confirm related work-order, inspection, or product data separately when required. On failure, stay online, investigate offline-profile inclusion and assignment, run the rendered update action, and repeat the identity-specific read. Do not mask missing hydration with direct form navigation or client-side record creation.

Related: [Sync triggers and readiness](#ref-sync-actions), [Dataverse readback](#ref-dataverse-oracles).

<a id="ref-sync-actions"></a>
## ref-sync-actions | Sync triggers and readiness

Source modules: `src\lib\handlers\sync\sync-trigger.mjs`, `src\lib\handlers\sync\sync-status.mjs`, `src\lib\handlers\sync\offline-status-handler.mjs`, `tests\sync-router.unit.mjs`

### Contract

Use the routed offline-status handler's `checkForUpdates()` for the rendered Dynamics 365 Field Service Mobile action. It opens Device Status directly or through overflow, taps the visible command, and by default waits for readiness for up to ten minutes. `{ waitForReady: false }` reports triggering without asserting completion. Missing commands, unopened drawers, and readiness timeout are explicit unsuccessful results. `close()` defaults to five seconds and can return already-closed success.

`waitForSyncReady` defaults to ten minutes, two-second polling, and two consecutive ready probes. It returns samples, final status, and elapsed time; timeout is an `ok: false` result. `waitForSyncIdle(device, opts)` instead watches native notification absence and optionally raw-CDP overlay absence/non-busy text. It uses the same default duration/poll/stability values but throws on timeout. Idle is weaker than ready, and neither proves hydration.

The current raw-CDP `readSyncOverlay` implementation imports a nonexistent neighboring `cdp.mjs`; a direct call can fail. The idle wait catches overlay failures and can consequently succeed using only the native signal. Prefer the Playwright `readWebSyncOverlay`/readiness path; do not claim independent overlay confirmation from that raw helper.

Initial sync populates a cleared client; grid refresh is a rendered list action; background sync is app-scheduled; upsync uploads local changes. Do not label every network bracket as one of these without evidence. There is no implemented generic `triggerSyncViaGridRefresh` export.

### Effects and recovery

Advanced `triggerSyncViaDeepLink` requests offline-data sync through a URL flag and immediately returns URL/start output, without a completion wait or proof that the current app build honored the flag. The upsync runner explicitly notes builds where a deep link did not start sync. `relaunchViaDeepLink` force-stops first. `triggerInitialSync` clears all app data, authentication, and offline cache before launching; it is destructive and not a first-run default. Prefer the rendered update action for reconnect tests and close its drawer afterward.

Related: [Offline record availability](#ref-hydration), [Dynamics 365 Field Service Mobile WebView attachment](#ref-connect).

<a id="ref-offline-transitions"></a>
## ref-offline-transitions | Disconnect, reconnect, and page replacement

Source modules: `tests\fixtures.mjs`, `src\lib\adapters\network\android-network-adapter.mjs`, `src\lib\core\fsm-testkit.mjs`, `tests\network-controller.unit.mjs`

### Contract

An offline scenario needs three independent checks: the intended Android network state, the client's observed UI state, and the required offline records. Arrange and hydrate while connected, open records through rendered list rows, and decide explicitly whether edits must be saved or discarded before transition. Disconnect with `fsm.network.goOffline()` and inspect its `ok` result rather than assuming a shell command changed connectivity.

Reconnection can reload Dynamics 365 Field Service Mobile's SPA and close the previous Playwright target. The shared fixture supplies `fsm.reacquire({ timeoutMs, pollMs, delayBeforeMs, forceReconnect })`; defaults are 60 seconds, 500 ms, no delay, and no forced reconnect. It rebinds the page-dependent framework runtime and recorders. Do not retain old `Page`, locator, field-handler, or drawer-handler instances across this boundary.

### Effects and recovery

Restore connectivity unconditionally in `finally`, even after a failed offline assertion. Then reacquire, reroute the offline-status surface, click rendered `Check for updates`, close the drawer, and verify any expected server value through a read-only oracle. A generic network restore does not itself wait for successful upload. Use the shared dirty-form/prompt handlers; after edits call `fsm.expectAndDiscardUnsavedChanges()` when discard is the intended closeout. Do not add independent per-test dialog handlers to conceal failures.

Restoration returns to the adapters' online/unshaped baseline, not a captured arbitrary prior radio configuration. Report incomplete restoration as a failure requiring operator recovery.

Related: [Network controller](#ref-network-controller), [App lifecycle controller](#ref-app-lifecycle).

<a id="ref-offline-relaunch"></a>
## ref-offline-relaunch | Offline relaunch and persistence

Source modules: `src\lib\app\app-lifecycle-controller.mjs`, `src\lib\device\android-device-adapter.mjs`, `src\lib\handlers\sync\sync-trigger.mjs`, `src\lib\handlers\form\oob-field-coverage.mjs`, `tests\app-lifecycle-controller.unit.mjs`

### Contract

Offline relaunch tests preservation of an existing local installation, not provisioning a new offline client. Establish hydration, record identity, current values, and saved/dirty state before closing the process. `fsm.app.terminate()` delegates to device termination; Android retries force-stop and checks that the process is no longer running. `fsm.app.launch()` launches normally and, when its reacquire callback is bound, waits for a live page whose title can be read.

Launch defaults to a 60-second timeout and 500 ms polling, with optional `delayBeforeMs`. Without a callback it reports `reacquired: false`, not a usable test page guarantee. Timeout returns `app-webview-reacquire-timeout`. `background()` sends Home, waits briefly, and checks that Dynamics 365 Field Service Mobile did not remain focused; backgrounding is not termination.

### Effects and recovery

Never use app-data clearing to test persistence. An ordinary terminate/launch retains local storage, but the test must still verify offline identity/value after reattachment and reopen via a rendered Booking-list row. Do not assert that unsaved in-memory edits survive process termination unless that is the explicit observed contract being tested.

Always restore radios, reacquire, resolve lifecycle prompts with shared handlers, and synchronize expected saved changes before checking server readback. Deep-link relaunch forces sync and is a different experiment from a normal offline launch. Settings/reconfiguration helpers may change remote-debugging state and require separate authorization and validation.

Related: [Offline record availability](#ref-hydration), [App lifecycle controller](#ref-app-lifecycle).

<a id="ref-network-controller"></a>
## ref-network-controller | Network controller

Source modules: `src\lib\telemetry\network-controller.mjs`, `src\lib\adapters\network\android-network-adapter.mjs`, `src\lib\adapters\network\webview-network-adapter.mjs`, `tests\network-controller.unit.mjs`

### Contract

`NetworkController({ android, webview })` requires both adapters. The fixture exposes it as `fsm.network`. Android owns actual disconnect/reconnect; WebView owns CDP shaping and request observation. `applyProfile(nameOrObject)` accepts a catalog name or a named profile object and delegates shaping to WebView. `bindPage` is for an inactive measurement; `rebindPage` supports a page replacement during capture.

`start({ label: 'network-measurement' })`, `mark(label, details)`, and `stop()` define one active bracket. Starting twice, marking/stopping without an active measurement, or an empty marker label throws. Stop returns Android/WebView adapter results, markers, request phases, and summary bytes/counts. `measure(label, action)` brackets a function, attaches network evidence to an action error, and preserves both failures if action and capture fail.

The separate lower-level condition helpers use `good`, `slow`, `very-slow`, and `offline`, with respectively 0, 500, 3000, and 0 ms lag; offline disables radios. Object normalization supplies name/label, finite-number fallbacks, and optional throughput, connection type, and blocked URLs. These condition names are not the profile catalog names.

### Effects and recovery

Use `restore()` in `finally`. The controller attempts both restorations even if one rejects, throws an aggregate error for rejected restoration, and returns combined adapter success otherwise. The lower-level `restore(target, device)` has a distinct fallback result that can say `ok: true` yet `restored: false` when CDP is unavailable; inspect that detail.

Related: [WebView/CDP network adapter](#ref-network-webview), [Network traffic and byte attribution](#ref-network-traffic).

<a id="ref-network-android"></a>
## ref-network-android | Android connectivity adapter

Source modules: `src\lib\adapters\network\android-network-adapter.mjs`, `src\lib\telemetry\network-controller.mjs`, `tests\network-controller.unit.mjs`

### Contract

`AndroidNetworkAdapter({ device })` requires an Android-style device boundary. `goOffline()` and `goOnline()` call `setOnline(online)`, issuing `svc wifi` and `svc data` disable/enable commands. Default convergence timeout is 30 seconds with 500 ms polling. Offline requires Wi-Fi reported disabled and no active default network. Online requires Wi-Fi enabled and an active default network; this is intentionally stricter than merely enabling mobile data.

Results include `adapter: 'android'`, requested state, observed connectivity, elapsed time, and radio settings; convergence failure returns `radio-state-timeout`. Shell/permission errors can throw. The testkit does not bypass corporate device policy or obtain elevated privileges. A VPN, work profile, OEM restrictions, or alternate active network can prevent the requested postcondition.

`startMeasurement()` opens a per-UID byte bracket and captures Wi-Fi-link metadata. `stopMeasurement()` returns duration, byte deltas, UID, start/end timestamps, and link snapshots. Duplicate start or inactive stop throws.

### Effects and recovery

Radio controls affect the whole dedicated device, including competing apps, not only Dynamics 365 Field Service Mobile. `restore()` means `goOnline()`: it enables both radios and does not restore an arbitrary pre-test Wi-Fi/data preference. Always restore and inspect success in `finally`. Then reacquire Dynamics 365 Field Service Mobile and use rendered sync/readback; Android connectivity does not establish app readiness, authentication, Internet reachability, or offline hydration.

Related: [Disconnect, reconnect, and page replacement](#ref-offline-transitions), [Network traffic and byte attribution](#ref-network-traffic).

<a id="ref-network-webview"></a>
## ref-network-webview | WebView/CDP network adapter

Source modules: `src\lib\adapters\network\webview-network-adapter.mjs`, `src\lib\telemetry\network-controller.mjs`, `tests\network-controller.unit.mjs`

### Contract

`WebViewNetworkAdapter({ page, maxEntries: 500 })` operates on a live Playwright page supporting CDP sessions. `applyProfile(profile)` enables Network, sets blocked URL patterns, and applies latency/throughput. Defaults are 0 ms latency, unlimited download/upload (`-1` bytes/second), and no blocked URLs. This adapter explicitly sends `offline: false`; use Android radios for a real disconnect.

Measurement listens to request, response, finish, and failure events. It reports counts, encoded response bytes, UTF-8 request post-body length, durations, host/category/resource/status aggregates, and bounded completed request entries. Aggregate counts can exceed retained detail; `truncatedEntryCount` makes that visible. Request bodies are counted, not retained as bodies. Only selected correlation headers are copied; URLs receive limited query-value/GUID sanitization.

### Effects and recovery

CDP shaping covers the attached WebView target, not all native sync/service traffic. Classification of an unfamiliar host as external is a diagnostic heuristic, not a security verdict. `restore()` clears blocking and returns to a baseline profile. Always call it even after failure.

`bindPage()` throws during measurement. `rebindPage()` instead marks outstanding entries as failed with `page-rebound`, detaches the old session, and enables observation on the new page. This preserves observation continuity, not an assurance that previous target shaping persists after reload; explicitly re-establish required conditions. Stop detaches listeners/session but does not restore shaping.

Related: [Network profiles and drop patterns](#ref-network-profiles), [Dynamics 365 Field Service Mobile WebView attachment](#ref-connect).

<a id="ref-network-profiles"></a>
## ref-network-profiles | Network profiles and drop patterns

Source modules: `src\lib\device\profiles.mjs`, `src\lib\device\network.mjs`, `src\lib\device\cdp.mjs`, `src\lib\telemetry\network-controller.mjs`

### Contract

`getProfile(name)` searches the exact catalog names and throws for an unknown name. Latency profiles are `baseline`, `lag-100`, `lag-500`, `lag-1000`, `lag-3000`, and `lag-5000`; their suffixes are milliseconds. Profile delays are test inputs, not guaranteed application thresholds.

Bandwidth profiles `3g`, `2g`, and `bad-wifi` combine latency with byte/second limits and connection-type hints. They are explicitly marked `cdpUntested`. The catalog does not implement packet-loss percentages. A connection-type hint is not a physical radio selection.

The retained `runMicroDropPattern(webView, { offMs, onMs, cycles, onIteration })` uses the legacy Appium connectivity extension, not `fsm.network`. It alternates both radios and calls an optional callback after each reconnect. The final normal iteration leaves radios on; an exception can interrupt the sequence.

### Effects and recovery

Use a dedicated device and restore in the caller's `finally`; a successful loop ending online is not exception-safe restoration. `applyClumsyProfile()` always throws because host shaping is not implemented. External shapers require independent setup, verification, and cleanup, and are not a first-run requirement.

Do not pass upsync condition names such as `slow` to `getProfile`: those are a separate normalization surface. Prefer the controller over raw CDP commands in tests.

Related: [Network controller](#ref-network-controller), [Optional legacy WebView/Appium path](#ref-legacy-webview).

<a id="ref-network-traffic"></a>
## ref-network-traffic | Network traffic and byte attribution

Source modules: `src\lib\device\data-transfer.mjs`, `src\lib\telemetry\network-controller.mjs`, `src\lib\adapters\network\android-network-adapter.mjs`, `tests\network-controller.unit.mjs`

### Contract

`snapshotNetstats(device, uid)` defaults to `device.getAppUid()`, forces Android counter polling, and requires the `Forced poll` acknowledgement before reading detailed counters. Denied/unsupported polling throws instead of returning stale-looking zero measurements. The result retains timestamp, UID, raw dump, and parsed counters.

`parseNetstats` sums exact UID matches into Wi-Fi, mobile, and other RX/TX buckets, including multiple foreground/default sections. Numeric transport type 1 is Wi-Fi, 0 is mobile; other types use `other`. Work-profile UIDs are not interchangeable with the primary UID. `diffNetstats(pre, post)` requires equal UIDs and clamps negative deltas to zero; reset counters can therefore undercount rather than indicate negative traffic.

`startBracket(device, uid)` immediately snapshots. Its one-use `close()` returns `pre`, `post`, `diff`, UID, and duration. `split()` closes and opens a subsequent bracket; inspect each segment's timestamps because sampling itself takes time.

### Effects and recovery

UID deltas cover all app traffic during the bracket, including native services; they do not prove which sync type caused bytes. Label/bracket the rendered action and correlate sync signals. WebView encoded response bytes are a different scope and must not be added as independent bytes to UID totals. Markers segment retained WebView requests by request start time, not per-phase native bytes.

Raw dumps/link context can contain device/network identifiers. Close measurements even when an action fails; measurement cleanup and network restoration are separate obligations.

Related: [Network controller](#ref-network-controller), [Telemetry correlation](#ref-telemetry-correlation).

<a id="ref-device-adapters"></a>
## ref-device-adapters | Device adapter contracts

Source modules: `src\lib\device\device-adapter.mjs`, `src\lib\device\device-adapter-factory.mjs`, `src\lib\device\android-device-adapter.mjs`, `tests\device-adapter.unit.mjs`

### Contract

`DeviceAdapter` defines a platform/version boundary and asynchronous capability, preparation, lifecycle, notification, context, and cleanup hooks. Base capabilities are empty; most base operations throw an error carrying `code: 'DEVICE_CAPABILITY_UNSUPPORTED'`, capability, and platform. Capability statuses are `supported`, `unsupported`, `requires-setup`, `requires-manual-step`, and `unknown`. They are descriptive signals, not permission grants or proof a particular corporate configuration supports an operation.

`createDeviceAdapter(options)` uses explicit `platform`, then `FSM_DEVICE_PLATFORM`, then `android`, trimming and lowercasing it. Only Android has a built-in factory. Unknown platforms throw with available names; there is no automatic iOS fallback. A supplied factory map is an extension seam, not supported-device certification.

The Android adapter advertises WebView automation, lifecycle, screenshots/recording, notifications, network, device context, logs, and camera; work-profile shell access remains unknown. Some of these are advanced exposed capabilities, outside the focused first-run checks.

### Effects and recovery

Constructing Android resolves ADB and device selection, which can fail before preparation. The shared fixture owns worker device creation and per-test cleanup; avoid creating additional independent adapters/sessions inside ordinary specs. Adapter cleanup is not a transaction rollback for Dataverse mutations, radio shaping, battery simulation, or app settings. Register each changed subsystem's cleanup explicitly.

Related: [Android preparation and operations](#ref-device-android), [Presentation context](#ref-presentation).

<a id="ref-device-android"></a>
## ref-device-android | Android preparation and operations

Source modules: `src\lib\device\android-device-adapter.mjs`, `tests\device-adapter.unit.mjs`, `tests\fixture-cleanup.unit.mjs`

### Contract

ADB resolution uses explicit `adb`, `ADB`, PATH, then common Windows locations. Serial uses explicit `serial`, `DEVICE_SERIAL`, or the sole authorized connected device; multiple devices fail rather than choosing arbitrarily. Package uses `pkg`, `APP_PKG`, or the standard Dynamics 365 Field Service Mobile package. Per-command timeout defaults to 30 seconds through `adbCommandTimeoutMs`/`FSM_ADB_COMMAND_TIMEOUT_MS`; values must be finite and at least 1000 ms.

`shell()` and `adbCmd()` return text and throw on command failure. Limited transient offline/not-found/closed errors receive retries. `prepare()` checks responsiveness, saves stay-awake configuration, keeps power on, wakes the device, stops Chrome, collapses the status bar, and may foreground Dynamics 365 Field Service Mobile. It requires unlocked/awake Dynamics 365 Field Service Mobile focus. It does not sign in or bypass device management.

`deviceContext()` returns hardware/app/version/screen/memory/storage context; this includes serial and is not anonymous. Screenshot helpers capture the full display. Deep-link launch is package-scoped and asserts Dynamics 365 Field Service Mobile foreground. The exported `DEFAULT_FSM_ACTIVITY` is an activity constant, not a generic constructor activity override.

### Effects and recovery

Cleanup restores the captured stay-awake value and best-effort removes ADB forwards. Both attachment and cleanup can remove all forwards for that device, so use a dedicated device. Cleanup does not restart Chrome or restore every prior foreground app. `clearAppData()`, reconfigure, and sign-out are destructive/advanced operations and must never be casual recovery defaults.

Related: [Dynamics 365 Field Service Mobile WebView attachment](#ref-connect), [Capture sessions and reporting helpers](#ref-capture).

<a id="ref-connect"></a>
## ref-connect | Dynamics 365 Field Service Mobile WebView attachment

Source modules: `src\lib\core\fsm-connect.mjs`, `src\lib\device\cdp.mjs`, `tests\cdp.unit.mjs`, `tests\fixtures.mjs`

### Contract

`findFsmWebViewSocketSuffix(device)` inspects exposed WebView debugging sockets, prefers a suffix matching the Dynamics 365 Field Service Mobile package PID, accepts a sole socket as fallback, and otherwise throws diagnostic ambiguity/missing-socket errors. Dynamics 365 Field Service Mobile must already be open, signed in, unlocked, and expose remote debugging.

`forwardFsmWebView(device, port = 9222, { preserveExisting: false })` creates the ADB forward. `connectFsm(device, opts)` then calls Playwright `chromium.connectOverCDP`, picks the `nga/main.htm` page or first available page, and returns `{ browser, context, page, port }`. Port defaults to `FSM_CDP_PORT` or 9222; host uses `FSM_CDP_HOST` or loopback. `preserveAdbForwards`/`FSM_PRESERVE_ADB_FORWARDS=1` avoids the normal remove-all-forward step.

`probeConnectable()` attempts attachment with an eight-second race, closes its browser connection on success, and returns a boolean. It is not purely observational: forwarding is changed. Historical older WebView `/json/version` behavior motivates the raw-WebSocket fallback, not an automatic fallback guarantee in every caller.

### Effects and recovery

Specs should consume the shared fixture instead of attaching themselves. Attachment does not launch a separate browser or emulate Dynamics 365 Field Service Mobile. Errors wrap prerequisite guidance; inspect device/debugging/app state before retrying. Network/lifecycle transitions may replace the page, requiring `fsm.reacquire()` and rerouting. Coordinate forward cleanup with the fixture; forwarding helpers are not safe to run against unrelated simultaneous sessions.

Related: [Raw CDP client](#ref-cdp), [Disconnect, reconnect, and page replacement](#ref-offline-transitions).

<a id="ref-cdp"></a>
## ref-cdp | Raw CDP client

Source modules: `src\lib\device\cdp.mjs`, `tests\cdp.unit.mjs`

### Contract

`attachFsmCdp(device, opts)` forwards port 9222 by default, discovers the SPA through `/json` rather than `/json/version`, opens its WebSocket, enables Runtime, and enables Network unless `enableNetwork: false`. It returns `{ cdp, page: { id, url, title }, port }`. Its target selection requires a page whose URL includes the CRM host pattern and `nga/main.htm`; this is narrower than the Playwright connector's fallback selection.

`CdpClient.send(method, params = {}, timeoutMs = 20000)` matches replies by command ID, rejects protocol errors/timeouts, and stores unsolicited events in `events`. Socket closure rejects pending commands. `evalInFsm` evaluates an async expression by value, waits for promises, and throws on evaluation exception details; default page timeout is 15 seconds with command overhead. Returned values are whatever the page serializes, not statically typed records.

### Effects and recovery

`close()` closes the socket, not the ADB forward. Event storage is not a bounded recorder; long captures need explicit lifecycle discipline. `applyCdpProfile` is an advanced transport helper, not a reason to issue raw shaping commands from acceptance specs. CDP offline hints do not reliably reproduce Android radio loss.

This retained/fallback path supports eval-channel consumers and the specialized upsync experiment. It does not give raw-CDP callers all Playwright locator, tracing, prompt-policy, or fixture-rebinding behavior automatically. Close in `finally` and restore affected network/device state independently.

Related: [Eval-channel implementations](#ref-eval-channels), [Upsync impact experiment](#ref-upsync-experiment).

<a id="ref-eval-channels"></a>
## ref-eval-channels | Eval-channel implementations

Source modules: `src\lib\core\playwright-eval-channel.mjs`, `src\lib\core\cdp-eval-channel.mjs`, `src\lib\core\fsm-booking-page.mjs`, `tests\fsm-booking-page.unit.mjs`

### Contract

`PlaywrightEvalChannel(page)` and `CdpEvalChannel(cdp)` implement the shared evaluation seam used by `FsmBookingPage`: `eval`, `click`, `findByAria`, `aria`, and `waitFor`. `eval(expression, timeoutMs = 15000)` takes a JavaScript expression string and returns its evaluated value. Playwright races evaluation against a host timeout; timing out does not cancel already-running page JavaScript. Raw CDP delegates to `evalInFsm`.

`aria(selector)` returns label text or null. `click(selector)` and `findByAria(substr)` find the first matching element, scroll it, and execute DOM `click`; missing elements return `{ ok: false, reason: 'not-found' }`. Despite its name, `findByAria` also clicks. `waitFor(expr, { predicate, timeoutMs: 30000, intervalMs: 500 })` requires the caller's predicate and returns `ok`, last value, attempts, and elapsed time; evaluation errors become null probe values.

### Effects and recovery

This is a transport compatibility seam, not the preferred general UI-driver API. DOM-click helpers do not establish human touch fidelity. Acceptance tests should use the public rendered-control/navigation handlers and shared fixture, keeping Xrm evaluation read-only for verification rather than simulating the action being tested. Arbitrary eval can mutate state, so treat expressions as code, not safe selectors.

Reacquire through the fixture after page replacement; a channel bound to a dead target cannot repair the full runtime itself.

Related: [Dynamics 365 Field Service Mobile WebView attachment](#ref-connect), [Raw CDP client](#ref-cdp).

<a id="ref-presentation"></a>
## ref-presentation | Presentation context

Source modules: `src\lib\core\presentation-context.mjs`, `src\lib\device\android-device-adapter.mjs`, `tests\device-adapter.unit.mjs`, `tests\fixtures.mjs`

### Contract

`normalizeClientFormFactor(value)` maps numeric client codes 0/1/2/3 to `unknown`/`desktop`/`tablet`/`phone`; other values become unknown. `readClientPresentation(page)` reads the client form factor, viewport dimensions, and coarse-pointer media query. It reports portrait when height is at least width, landscape otherwise, and null orientation for missing dimensions. Input mode is `touch`, `pointer`, or `unknown`.

`readPresentationContext({ page, device })` reads client and hardware context concurrently. Client form factor wins when known; hardware supplies fallback form factor and orientation. The result includes platform, viewport, input mode, client/hardware form-factor evidence, and full hardware device context. It does not resize, rotate, or emulate a device.

### Effects and recovery

Presentation descriptors participate in handler registration, allowing a deployed control to choose a phone/tablet or orientation-specific implementation. Assert the observed layout before relying on its selector contract; do not infer a tablet layout solely from a marketing device name or assume every coarse pointer is a phone.

The shared fixture recalculates presentation during runtime rebinding where possible. After rotation, app restart, or SPA replacement, obtain fresh presentation rather than retaining stale coordinates or handler roots. Hardware context includes identifying information and belongs under the same evidence-sharing controls as screenshots. A reported layout is evidence of detection, not coverage of all responsive layouts.

Related: [Adapter matching and registration](#ref-pcf-registration), [Android preparation and operations](#ref-device-android).

<a id="ref-app-lifecycle"></a>
## ref-app-lifecycle | App lifecycle controller

Source modules: `src\lib\app\app-lifecycle-controller.mjs`, `src\lib\core\fsm-lifecycle-prompts.mjs`, `src\lib\core\playwright-mobile-overlays.mjs`, `src\lib\device\android-device-adapter.mjs`, `tests\app-lifecycle-controller.unit.mjs`, `tests\lifecycle-prompts.unit.mjs`

### Contract

`AppLifecycleController({ device, reacquire })` exposes terminate, background, launch, reconfigure, and settings operations; it is not a generic browser navigation controller. `bindReacquire()` accepts a function or null. Launch defaults to a 60-second timeout/500 ms poll, validates the acquired page with `title()`, and can attempt remote-debugging recovery after ten seconds when no socket is exposed. Device errors may throw; unavailable settings/reconfigure capabilities return unsuccessful action results.

`configureSettings({ remoteDebugging, optimizeImages, showNonProduction })` changes supplied settings only. `reconfigure()` delegates to the device and may restore remote debugging afterward. These alter application configuration and are advanced, opt-in operations.

Deep links belong to the Android adapter: `buildDeepLink` takes a scheme-less org host, app/tenant values, optional record targeting, and sync/restart booleans. Actual launch requires the `ms-apps-fs://` scheme, scopes the intent to Dynamics 365 Field Service Mobile, and asserts foreground. Do not use record deep links instead of rendered Booking-list navigation in acceptance scenarios.

### Effects and recovery

The controller itself is not a complete dirty-form/prompt policy. Use the fixture's lifecycle and shared unsaved-change handlers for navigation/reload/restart/closeout, then reacquire/rebind. There is no promised `restart()` or `reload()` controller method merely because those scenarios exist elsewhere. Save or intentionally discard edits before termination, restore changed settings, and verify foreground plus record context after launch.

Related: [Offline relaunch and persistence](#ref-offline-relaunch), [Disconnect, reconnect, and page replacement](#ref-offline-transitions).

<a id="ref-legacy-webview"></a>
## ref-legacy-webview | Optional legacy WebView/Appium path

Source modules: `src\lib\device\web-view.mjs`, `src\lib\device\network.mjs`, `src\lib\device\profiles.mjs`

### Contract

`WebView(device, options)` is a retained WebdriverIO/Appium wrapper, distinct from a Playwright `Page`. It defaults to `APPIUM_URL` or local port 4723, warning-level logging, UiAutomator2, no reset, and version-matched Chromedriver setup. `buildCaps(device, extraCaps)` builds capabilities; an existing `CHROMEDRIVER` path supplies the executable, otherwise Appium handles selection/download. Appium server/driver prerequisites are separate from the supported Playwright/CDP first run.

`connect()` creates a session and attaches an Dynamics 365 Field Service Mobile-prefixed WebView context, retrying context discovery for 30 seconds. `disconnect()` best-effort deletes the session and clears its driver reference. `probeState()` reads navigator/client/offline-button information. `measureRtt()` performs an actual online read, so it is not a purely local timer. RTT/state-sampling helpers and Appium micro-drop controls should be treated as retained advanced workflows.

### Effects and recovery

Appium radio helpers call `driver.execute('mobile: setConnectivity', ...)`; they cannot receive a Playwright page interchangeably. Do not mix competing Appium and CDP ownership on the dedicated device without an explicit specialized workflow.

Always delete the session and restore radios in `finally`. A WebView context surviving one background/foreground observation is not a universal reattachment guarantee. Legacy client `isOffline()` can remain true for offline-first storage while the device is connected; prefer separate connectivity and hydration signals. Historical validation comments are not evidence of fresh connected runs after dependency upgrades.

Related: [Dynamics 365 Field Service Mobile WebView attachment](#ref-connect), [Network profiles and drop patterns](#ref-network-profiles).

<a id="ref-pcf-overview"></a>
## ref-pcf-overview | Custom PCF test support

Source modules: `src\lib\adapters\adapter-sdk.mjs`, `src\lib\adapters\field-control-sdk.mjs`, `src\lib\adapters\dataset-control-sdk.mjs`, `src\lib\routers\form-control-router.mjs`, `src\lib\routers\dataset-control-router.mjs`, `tests\adapter-sdk.unit.mjs`

### Contract

The adapter SDK tests controls already deployed in the selected Dynamics 365 Field Service Mobile app. It does not build, package, deploy, host, or validate the implementation lifecycle of a PCF component. A customer adapter maps the deployed namespace/constructor identity and optional presentation constraints to a handler operating on the real rendered control. Ownership of selectors, control-specific operations, and assertions remains with that adapter's author.

Field adapters integrate with field routing; dataset adapters integrate with named dataset routing. Import the public library or its `adapter-sdk` export as appropriate, not internal transport modules from specs. An adapter registration does not make every method universally available: the handler must implement each operation that the scenario calls.

### Effects and recovery

Use app metadata and observed DOM to identify the deployed control, not a guessed friendly label or a similar sample PCF. Scope searches/interactions to the field/dataset root. A generic textbox, slider, or table selector is appropriate only when the deployed UI actually implements that contract.

Acceptance should exercise UI input, focus/blur, validation, disabled state, persistence, offline behavior, and relevant layouts as separate focused evidence. Do not call PCF internals, `notifyOutputChanged`, or form setters to simulate the action under test. Restore original values and unsaved state, even on failure. Adapter scaffolds are starting test code, not proof of compatibility.

Related: [Field adapter SDK](#ref-pcf-field-sdk), [Dataset adapter SDK](#ref-pcf-dataset-sdk), [Custom-control acceptance](#ref-pcf-acceptance).

<a id="ref-pcf-field-sdk"></a>
## ref-pcf-field-sdk | Field adapter SDK

Source modules: `src\lib\adapters\field-control-sdk.mjs`, `src\lib\handlers\form\field-control-handler.mjs`, `src\lib\handlers\form\text-control.mjs`, `src\lib\routers\form-control-router.mjs`, `tests\adapter-sdk.unit.mjs`

### Contract

`defineFieldControlAdapter(definition)` requires a nonempty ID, a match object, and `createHandler`. Matching must include `implementation` or both `namespace` and `constructor`. It returns a frozen definition/match with default priority 100, source `customer`, and fixed surface `field`; it does not deeply freeze handler state.

`createFieldControlRoot(page, field)` returns the first matching field-section/data-id locator with attribute escaping; it requires `page.locator`. The router supplies context including page, root, form, controls, native interface, field, attribute type, route, and control metadata. `FieldControlHandler.read()` reads the form attribute; `focus()` delegates to controls. `setValue()` delegates to a subclass `set()` or throws. `setModelForPrecondition()` exists for arrangement, not UI acceptance.

### Example

In an adapter under `tests\adapters`, for a deployed control already verified
to render the supported textbox contract:

```js
import {
  defineFieldControlAdapter,
  TextFieldHandler,
} from '../../src/lib/index.mjs';

export default defineFieldControlAdapter({
  id: 'example.deployed-text',
  match: { namespace: 'Example.Controls', constructor: 'TextInput' },
  createHandler: (context) => new TextFieldHandler(context),
});
```

### Effects and recovery

Replace the example identity with the exact deployed identity. Inheriting `TextFieldHandler` does not prove a composite/custom editor behaves like a textbox. Implement specialized methods where needed and document their actual results. Keep model readback separate from rendered-value assertions; restore edited values and use shared dirty-form cleanup.

Related: [Adapter matching and registration](#ref-pcf-registration), [Missing and incompatible handlers](#ref-extension-diagnostics).

<a id="ref-pcf-dataset-sdk"></a>
## ref-pcf-dataset-sdk | Dataset adapter SDK

Source modules: `src\lib\adapters\dataset-control-sdk.mjs`, `src\lib\routers\dataset-control-router.mjs`, `src\lib\core\fsm-testkit.mjs`, `src\lib\adapters\scaffold.mjs`, `tests\dataset-control-router.unit.mjs`

### Contract

`defineDatasetControlAdapter` validates ID, match object, identity, and handler factory just like the field definition, but fixes surface to `dataset`. `DatasetControlHandler` stores page, root, control/controlName, route, device, and presentation. It does not implement universal row, filter, selection, sort, paging, or open methods.

`createDatasetControlRoot` searches dataset root, OneGrid container, control-name LP identity, and data-id selectors, returning the first locator. `DatasetControlRouter.forControl(controlName, options)` needs a valid form context and loaded metadata. It prefers the current form's dataset, then searches matching nested controls; multiple nested matches return `dataset-control-ambiguous`, absence returns `dataset-control-unavailable`. Successful routes carry the control summary, presentation, registration, and handler.

The fixture's lazy `fsm.datasets` facade routes on method access and rejects unsupported methods. A scaffolded dataset adapter offers illustrative `readRows`, `selectRow`, `clearSelection`, `filter`, `sort`, `nextPage`, and `openRow` methods. Those are template-specific DOM contracts, not guarantees on the base class or every deployed dataset.

### Effects and recovery

Define row identity from actual rendered data, and verify selection/filter/sort/page outcomes rather than merely counting a click as success. Virtualized rows and paging can hide records. Opening rows changes context; reacquire/reroute after navigation. Restore search, filters, sorting, selection, and any created/edited records in `finally`. Avoid global table selectors that accidentally operate on a neighboring grid.

Related: [Adapter scaffolding and catalog discovery](#ref-pcf-scaffold), [Missing and incompatible handlers](#ref-extension-diagnostics).

<a id="ref-pcf-registration"></a>
## ref-pcf-registration | Adapter matching and registration

Source modules: `src\lib\adapters\registry.mjs`, `src\lib\handlers\handler-registry.mjs`, `src\lib\handlers\form\registry.mjs`, `src\lib\handlers\dataset\registry.mjs`, `tests\adapter-sdk.unit.mjs`, `tests\dataset-control-router.unit.mjs`

### Contract

`loadCustomerControlAdapters({ adapterPath })` uses the explicit path, `FSM_CONTROL_ADAPTERS`, or `config\control-adapters.local.mjs`. It accepts a `controlAdapters` or default export. Missing files produce successful empty adapters; import/normalization failure returns `ok: false`, empty adapters, and error text. Loading executes trusted local JavaScript, so review adapters as code. Normalization supplies missing IDs and `supportStatus`, not compatibility validation.

The runtime `HandlerRegistry` validates registrations, rejects duplicate IDs, matches descriptor constraints, and chooses the unique highest priority. No matches return `handler-not-registered`; a highest-priority tie returns `ambiguous-handler-registration`. String equality is case-insensitive; regular expressions and arrays are supported by registry matching. Constraints can narrow route, implementation, field/control, platform, form factor, orientation, or input mode where the router supplies those descriptors.

The older `findControlAdapter` utility is first-match discovery matching, not the runtime's priority arbitration. Do not infer precedence from array order when using the handler registry.

### Effects and recovery

Namespace and constructor must match the deployed identity, including its namespace segments, not the adapter's class name. Broad patterns risk matching unintended controls. Change priority deliberately rather than hiding ambiguity.

After SPA replacement, use fixture reacquisition and reroute to construct handlers with the new page/root. Editing a registration file does not guarantee module-cache hot reload in a running Node process; restart the test process for changed adapter code.

Related: [Presentation context](#ref-presentation), [Missing and incompatible handlers](#ref-extension-diagnostics).

<a id="ref-pcf-scaffold"></a>
## ref-pcf-scaffold | Adapter scaffolding and catalog discovery

Source modules: `tools\create-pcf-adapter.mjs`, `src\lib\adapters\scaffold.mjs`, `tests\pcf-adapter-scaffold.unit.mjs`

### Contract

The CLI accepts positional identity or `--implementation`, plus `--catalog`, `--table`, `--field`, `--control`, `--template`, `--slug`, and `--force`. It has no `--help` parser branch. Identity is `Namespace.Constructor`; `parsePcfIdentity` strips a custom-control/subgrid prefix and splits at the final dot. Catalog input can contain direct, source, manifest, or per-table controls.

Discovery requires custom namespace/constructor metadata and exactly one match. With an explicit implementation, matching is by that implementation; repeated placements can still be ambiguous. Without it, table/field/control filters narrow selection. Default template is dataset for dataset controls, text for absent/string/memo type, or rating for integer rating-named controls. Unsupported shapes/types fail instead of guessing.

### Example

This host-only command writes test scaffolds; it does not deploy a PCF:

```powershell
npm run pcf:adapter:create -- Example.Controls.TextInput --table example_table --field example_text --template text
```

### Effects and recovery

Generated files are `tests\adapters\<slug>.adapter.mjs`, `tests\custom-controls\<slug>.spec.mjs`, and local registration updates. Existing adapter/spec files fail unless `--force`; do not use force without reviewing what will be replaced. Recognizable exported registration arrays are updated; unfamiliar registration structure returns manual-registration-required instructions. Writes attempt rollback on write failure.

Review every generated selector and method against the deployed UI before execution. Dataset/rating templates demonstrate specific observed contracts, not a universal adapter. Generated acceptance tests can save data; creation of files is not authorization to run those mutations.

Related: [Custom PCF test support](#ref-pcf-overview), [Custom-control acceptance](#ref-pcf-acceptance).

<a id="ref-pcf-acceptance"></a>
## ref-pcf-acceptance | Custom-control acceptance

Source modules: `src\lib\adapters\scaffold.mjs`, `src\lib\handlers\form\field-control-handler.mjs`, `src\lib\routers\dataset-control-router.mjs`, `tests\pcf-adapter-scaffold.unit.mjs`, `tests\fixtures.mjs`

### Contract

A useful custom-control test begins with a deployed identity, confirmed table/form placement, a disposable or explicitly owned record, and a focused capability. Route and inspect registration before editing. Distinguish the displayed value, form attribute readback, locally saved value, and server-confirmed value; they can disagree during validation or offline operation.

For fields, cover the actual UI input contract, enabled/disabled behavior, validation and clearing only where supported, save/reopen, and a meaningful layout. For datasets, focus on a concrete row/selection/filter/sort/page/open capability rather than a monolithic journey exercising every possible control. Treat read-only and disabled controls as intentional states, not obstacles to bypass with model setters.

### Effects and recovery

Use shared `fsmStep`/expected-modal handling and public APIs. Record original values and layout before changes. Restore values via rendered UI, save restoration when the scenario persisted data, and call `fsm.expectAndDiscardUnsavedChanges()` for residual dirty state. Restore dataset filters/selections and return navigation context even after a failed assertion.

Offline acceptance additionally requires pre-disconnect hydration, real Android connectivity control, reconnect/page reacquisition, rendered `Check for updates`, and read-only server verification. Do not infer offline support from a successful online textbox interaction. Cover alternate layouts explicitly; adapter descriptor support is not execution evidence. Generated scaffolds and source-only unit checks do not certify customer PCF compatibility.

Related: [Field adapter SDK](#ref-pcf-field-sdk), [Offline record availability](#ref-hydration), [Dataverse readback](#ref-dataverse-oracles).

<a id="ref-extension-diagnostics"></a>
## ref-extension-diagnostics | Missing and incompatible handlers

Source modules: `src\lib\handlers\handler-registry.mjs`, `src\lib\routers\form-control-router.mjs`, `src\lib\routers\dataset-control-router.mjs`, `src\lib\core\fsm-testkit.mjs`, `tests\control-routing.unit.mjs`, `tests\dataset-control-router.unit.mjs`

### Contract

Missing support should remain explicit. Runtime resolution can report `handler-not-registered` or `ambiguous-handler-registration`, including the descriptor or competing registrations. Dataset lookup separately distinguishes invalid form context, unavailable control metadata, and ambiguous nested matches. These failures mean different things: adding a selector cannot fix ambiguous metadata, and widening a namespace match can make handler ambiguity worse.

Successful routing proves identity/registration resolution, not that every method exists or the current DOM supports it. The lazy dataset facade throws when a method is absent. `FieldControlHandler.setValue` throws when no appropriate setter implementation exists. JavaScript adapter definitions are runtime objects; there is no invented static return-type or capability guarantee.

### Effects and recovery

Inspect route evidence, selected form/control name, configured implementation, namespace/constructor, presentation, and registration priority. Recheck that the deployed version matches the adapter and that the root locator identifies only its intended surface. Do not silently fall back to a generic textbox/grid or call Xrm setters after UI failure; that changes what is being tested.

After navigation/SPA replacement, discard stale handlers and route again. Preserve failure evidence and let shared policy handle unexpected blocking dialogs. If the deployed UI lacks a tested method, document unsupported behavior or implement a specific adapter operation with real UI assertions before enabling the scenario.

Related: [Adapter matching and registration](#ref-pcf-registration), [Persistent incident evidence](#ref-system-errors).

<a id="ref-dataverse-auth"></a>
## ref-dataverse-auth | Dataverse authentication and requests

Source modules: `src\lib\discovery\offline-profile.mjs`, `src\tools\dataverse-token.py`, `src\lib\dataverse\oracle.mjs`, `src\lib\dataverse\print-token.py`, `tests\offline-profile.unit.mjs`, `tests\dataverse-oracle.unit.mjs`

### Contract

The general `getDataverseAccessToken(opts)` uses explicit token, `DATAVERSE_TOKEN`, then `auth`/`DATAVERSE_AUTH` (`auto` by default). Accepted providers are `auto`, `msal`, `az`, and `none`. Auto tries the Python MSAL helper when tenant context exists, then Azure CLI; `msal` prevents CLI fallback and `none` requires a supplied token. Org URL normalization removes trailing slashes and adds HTTPS when absent. Provider options include tenant/client/cache/Python selection.

`dataverseRequest(opts, path, request)` appends a leading-slash API path to `/api/data/v9.2`, defaults to GET, adds bearer/OData/JSON headers, serializes an optional body, and accepts an abort signal. It returns parsed JSON, or null for 204/empty response. Non-success HTTP responses throw with method/path/body detail. A 401 with `opts.token` and no environment token can trigger one provider refresh and update `opts.token`.

The older oracle `getToken(prefer = 'msal')` invokes its separate Python helper and validates the last output line. Do not assume both token surfaces have identical configuration.

### Effects and recovery

Host-side tokens are independent of device sign-in. Use the same intended environment and authorized identity, minimum required privileges, and protected local caches/configuration. Never print tokens or commit local settings. Request errors can expose customer data. Read helpers are not approval for PATCH/POST/DELETE; mutations need explicit opt-in, owned targets, and cleanup evidence.

Related: [Dataverse readback](#ref-dataverse-oracles), [Seed and preparation tools](#ref-data-seeds).

<a id="ref-dataverse-oracles"></a>
## ref-dataverse-oracles | Dataverse readback

Source modules: `src\lib\dataverse\oracle.mjs`, `src\lib\journeys\inspection-workflow.mjs`, `tests\dataverse-oracle.unit.mjs`, `tests\inspection-workflow.unit.mjs`

### Contract

Oracle functions take host org/token/record inputs and read server state, independent of device radios. Record normalization strips braces and lowercases; it is not universal GUID validation. `escapeOData` doubles apostrophes; query builders also encode appropriate filter text. Do not concatenate unescaped customer labels into filters.

`readBooking` returns `{ modifiedOn, miles }`. `readBookingStatus` returns normalized status ID, optional formatted label, and timing fields. Labels may be null because an annotation is not guaranteed. `readWorkOrderProduct` returns identity, related work-order/product IDs, quantity, and state. Booking-note queries return up to ten newest matching annotations with text/file metadata.

`waitForBookingStatus` defaults to five minutes/two-second polling and returns last state/error on timeout. `waitForMiles` measures from caller-supplied `t0`, defaults to three minutes/two-second polling, and compares numeric value equality; transient reads are retried. `waitForRelatedRecords` defaults to three minutes and verifies the existence of requested product/text/file evidence, not arbitrary business correctness. Inspection workflow helpers separately read and compare inspection responses.

### Effects and recovery

Use these as verification after real rendered UI actions, not to simulate those actions. Host server visibility does not prove offline hydration or local save completion. Avoid waiting on an unchanged baseline value when proving upsync; use a controlled distinguishable value and restore it afterward. The same module exports deletion, but deletion is a mutation, not a readback oracle or first-run default.

Related: [Offline record availability](#ref-hydration), [Upsync impact experiment](#ref-upsync-experiment).

<a id="ref-data-arrangement"></a>
## ref-data-arrangement | Booking and inspection arrangement

Source modules: `src\lib\journeys\booking-dispatch-arrangement.mjs`, `src\lib\journeys\inspection-dispatch-arrangement.mjs`, `src\lib\discovery\offline-profile.mjs`, `tests\booking-dispatch-arrangement.unit.mjs`, `tests\fixture-cleanup.unit.mjs`

### Contract

`arrangeBookingDispatch` requires org URL and a valid resource ID; it accepts token/auth, status, start, duration, name prefix, and injectable request implementation. Defaults schedule about two minutes ahead for 30 minutes. It selects an active work order with incomplete non-inspection tasks, creates missing tasks when necessary, chooses an active non-inventory product, and creates a booking assigned to the resource. The built-in status default is a fixed fixture assumption: supply a verified environment status rather than assuming portability.

The result includes booking, reused work order/service tasks, and product context. Missing foundation records, invalid IDs/start time, failed requests, or absent create identity throw. This is not a transaction spanning every earlier write.

`arrangeInspectionDispatch` defaults to about five minutes ahead for 45 minutes. It ensures a template/version, ensures or updates an inspection-enabled task type, arranges the booking, and creates a linked inspection service task. Template kinds are basic, structured, behavior, and localized; unrecognized kinds follow the basic branch.

### Effects and recovery

These are opt-in server mutations, not first-run discovery. They can reuse customer work orders and modify shared preparation records. `deleteArrangedBooking` deletes the exact booking only; `deleteArrangedInspectionDispatch` deletes the specified inspection service task then booking. Neither promises to remove shared templates/task types or supplemental tasks created by booking preparation.

Track all returned and partially created IDs, distinguish ownership from reuse, and keep cleanup outcomes. The retrying exact-record deletion helper handles selected transient errors, but arrangement cleanup does not automatically acquire that behavior everywhere.

Related: [Inspection template fixtures](#ref-inspection-templates), [Offline record availability](#ref-hydration).

<a id="ref-inspection-templates"></a>
## ref-inspection-templates | Inspection template fixtures

Source modules: `src\lib\journeys\inspection-template-fixture.mjs`, `tests\inspection-template-fixture.unit.mjs`

### Contract

Definition builders produce deterministic basic, structured, behavior, and localized inspection definitions. Basic supports a small mobile survey; structured expands field shapes; behavior includes page/logic-oriented fixtures; localized supplies localized text. These are fixture definitions for tests, not a claim that every question/control shape is supported by every mobile version.

`encodeInspectionDefinition` JSON-serializes, URI-encodes, then base64-encodes UTF-8 text. Decode reverses those steps and parses JSON. It is not plain base64 JSON or gzip. Invalid input can throw during decoding/parsing.

`ensureInspectionTemplate` requires org, name, and nonempty pages. It finds same-name templates ordered newest first, creates a draft if absent, updates publication/definition/description when needed, reads back, and checks publication plus title/question count. It then ensures a published version `1.0`, including expected default/processed state. Results include `created`, `updated`, template identity/state/version/question metadata, and version result.

### Effects and recovery

"Ensure" is a write-capable upsert, not read-only discovery. Same-name records can be updated; duplicate-name selection is not a uniqueness guarantee. The validation checks named round-trip conditions, not every semantic aspect of a survey. Use dedicated fixture names and explicit mutation approval.

Templates and definitions can remain after a dispatch is removed because they are shared preparation assets. Plan ownership, retention, and any manual cleanup before creating/publishing. Publishing server-side does not immediately hydrate the device: sync and confirm inspection/task availability before offline UI testing.

Related: [Booking and inspection arrangement](#ref-data-arrangement), [Seed and preparation tools](#ref-data-seeds).

<a id="ref-data-seeds"></a>
## ref-data-seeds | Seed and preparation tools

Source modules: `src\fixtures\seed-upsync-bookings.py`, `tools\ensure-inspection-template.mjs`, `tools\arrange-m4-inspection.mjs`, `src\lib\core\fixture-config.mjs`, `src\lib\journeys\inspection-dispatch-arrangement.mjs`

### Contract

Preparation is optional and mutating. The Python upsync seed parser supports
`--count` (default 4), `--date` (host-local day), `--fixture`, `--resource-id`,
and `--hero-booking-id`. It caps count at its six-slot pool. Fixture selection
uses an explicit argument, environment path, or `config\fixture.local.json`;
there is no bundled-sample fallback. Resource, target Booking and
`statuses.Scheduled` must be actual nonzero GUIDs before authentication.

The seed reads foundation relationships from the selected hero booking/work order, creates named work orders and bookings, and skips existing name matches on rerun. This is query-then-create behavior, not a concurrency-safe alternate-key upsert or reconciliation of existing incorrect records. It uses the testkit Python token helper rather than changing a global PAC profile.

`tools\ensure-inspection-template.mjs` and `tools\arrange-m4-inspection.mjs` read shared fixture configuration and have no custom `parseArgs` flag interface. The first requires org URL/tenant; the second also requires resource ID. They print JSON results containing environment/record details.

### Effects and recovery

There is no general dry-run, `--cleanup`, or automatic rollback contract on these tools. Seeded work orders/bookings, templates/versions, task types, and service tasks can persist. Review configured targets, permissions, intended dates, and ownership before opting in; retain returned IDs and arrange precise cleanup. Server preparation never replaces real UI actions or proves local hydration.

Related: [Dataverse authentication and requests](#ref-dataverse-auth), [Upsync impact experiment](#ref-upsync-experiment).

<a id="ref-user-language"></a>
## ref-user-language | User-language changes

Source modules: `src\lib\discovery\user-language.mjs`, `src\lib\journeys\inspection-template-fixture.mjs`, `src\lib\handlers\sync\client-online-mode.mjs`

### Contract

`readDataverseLanguageContext` uses WhoAmI, available languages, and the caller's user settings. It returns `userId`, provisioned language IDs, UI language, locale, and raw selected settings including time/date context. Org URL is required; normal request/auth failures propagate.

`setDataverseUserLanguage` requires an integer `languageId`, defaults `localeId` to that value, reads current context, validates provisioning, PATCHes user settings, and verifies via a fresh context read. A missing target defaults to the authenticated user. Although `userId` is accepted, the verification read still uses WhoAmI; changing another user's settings can therefore fail verification against the caller's unchanged settings. Use a dedicated authenticated test identity rather than relying on cross-user mutation behavior.

### Effects and recovery

Language/locale changes are persistent server mutations requiring appropriate privileges. Capture both original IDs before changing either and restore them unconditionally, even if localized UI lookup fails. Reload/relaunch through shared lifecycle handling and reacquire as needed before asserting rendered localized labels; a successful server PATCH is not proof every client string has refreshed.

The English connectivity classifier and selected English/French drawer patterns are observed automation contracts, not universal localization support. Localized inspection text is also distinct from application UI language. Avoid tests that assume every available language has the same label selectors, date layout, or decimal conventions.

Related: [Inspection template fixtures](#ref-inspection-templates), [Connectivity and client modes](#ref-connectivity-status).

<a id="ref-run-folders"></a>
## ref-run-folders | Run folders and manifests

Source modules: `src\lib\evidence\run-folder.mjs`, `tools\runs.mjs`, `tests\run-folder.unit.mjs`, `tests\fixtures.mjs`

### Contract

Per-test persistent evidence lives under `FSM_RUNS_DIR` or `local-artifacts\runs`, independently of Playwright's replaceable `test-results`. `resolveRunDir(testInfo)` creates a timestamp/title-slug folder, adds a numeric suffix on collision, caches it for that testInfo object, and writes schema-version-1 `run-manifest.json` with running state. Without testInfo it returns an unscoped path rather than a fully initialized per-test manifest.

`runPath` joins artifact segments. `finalizeRunManifest` adds completion/status/duration and incident summaries; the fixture registers finalization in cleanup. A terminated host process may leave a running/incomplete manifest, which should not be mistaken for a passed run.

`listRuns` sorts newest first and tolerates missing/bad manifests with fallback metadata. `searchRuns(term)` searches serialized ID/test/status/incident summaries, not every artifact's full text. Deletion selection supports exact IDs, older-than days, and failed-only filters; combined filters intersect, and no selector chooses nothing.

The host CLI in `tools\runs.mjs` supports `list`, `search <term>`, and `delete` with optional IDs, `--older-than <days>`, `--failed-only`, and `--yes`. Deletion is a preview without `--yes`. Its lightweight parser is not comprehensive validation of unknown flags or numeric input; prefer reviewed explicit selectors rather than relying on parser rejection for safety.

### Example

In an ESM script at the repository root:

```js
import { listRuns, searchRuns } from './src/lib/index.mjs';

const runs = listRuns();
const incidents = searchRuns('sync');
```

### Effects and recovery

`deleteRuns(selected)` is preview-only by default; `{ apply: true }` recursively removes selected directories and is irreversible. Retain needed incident evidence before deletion. Do not pass unreviewed external directory objects as deletion targets. These folders are local retention units, not an upload/anonymization service.

Related: [Persistent incident evidence](#ref-system-errors), [Evidence bundles](#ref-bundles).

<a id="ref-capture"></a>
## ref-capture | Capture sessions and reporting helpers

Source modules: `src\lib\evidence\capture.mjs`, `src\lib\evidence\reporting.mjs`, `tests\fixtures.mjs`, `tests\device-context-summary.unit.mjs`

### Contract

`CaptureSession({ outDir, label })` creates its output directory and tracks timestamped, indexed events. Legacy `screenshot(webView, options)` needs a connected Appium driver. `screenshotViaAdb(device, options)` captures/pulls a full-device PNG and removes its remote file after a successful pull. Returned paths follow the supplied output directory; do not assume they are always absolute despite older comments.

`startScreenRecord` defaults to a 180-second segment and 4 Mbps. Its handle's `stop()` signals device screenrecord, waits/pulls the MP4, cleans the remote file, and records the event. Longer captures require explicit segments. `mark` adds annotation-only events; `writeManifest` writes the session's event manifest. This is separate from the fixture's run manifest.

For Playwright reporting, `shot(device, testInfo, name)` returns PNG bytes and optionally attaches them. `attachJson` serializes an attachment when supported. `monitor` captures resource context and attaches/returns its compact summary; it does not start continuous monitoring or screen recording.

### Effects and recovery

Screenshots/recordings show the entire device, possibly including notifications or other apps. Screenrecord stopping uses a device-wide signal, so run only on a dedicated device without another recorder. Always stop owned recordings and write the manifest in cleanup; failed pulls may leave remote artifacts requiring review. CaptureSession does not promise automatic logcat collection; incident persistence provides its own bounded logcat/window captures. Capturing evidence never authorizes or replaces the UI action under test.

Related: [Storyboard reports and demos](#ref-storyboards), [Persistent incident evidence](#ref-system-errors).

<a id="ref-reproduction-steps"></a>
## ref-reproduction-steps | Reproduction-step model

Source modules: `src\lib\evidence\reproduction-steps.mjs`, `src\lib\core\guarded-step.mjs`, `tests\reproduction-steps.unit.mjs`, `tests\guarded-step.unit.mjs`, `tests\fixtures.mjs`

### Contract

`readPlaywrightReproduction(testInfo, { maxSteps: 100, now })` extracts ordered user `test.step` entries from Playwright's internal step tree. It preserves nesting depth, title, source file/line/column, start/end/duration, bounded error message/stack, and status `running`, `completed`, or `failed`. The active step is the last failed/running entry. Missing or unavailable internal structures yield limited evidence rather than a synthesized action history.

The schema-version-1 result includes captured time, test title/path/project/retry/status, active step, steps, and truncation. It intentionally excludes routine Playwright API calls unless represented within user steps. `_steps` is a runner-internal dependency; source locations or end times can be absent, especially during failure.

### Effects and recovery

Use shared `fsmStep` to pair semantic action titles with guarded dialog/transport checks. Use the fixture's expected-modal scope for a modal that the scenario intentionally causes; that scope does not globally authorize unexpected dialogs. The reproduction reader itself does not click, retry, save, dismiss, or repair anything.

The fixture attaches `reproduction-steps.json` and feeds it into incident and normalized evidence. Make titles factual and avoid embedding sensitive record content. A completed step records its wrapper completion, not proof of every unstated business outcome; write explicit UI and read-only oracle assertions. Preserve active/failing state when capturing incidents before recovery changes the screen.

Related: [Persistent incident evidence](#ref-system-errors), [Action timing and markers](#ref-action-timing).

<a id="ref-system-errors"></a>
## ref-system-errors | Persistent incident evidence

Source modules: `src\lib\evidence\system-error-store.mjs`, `src\lib\core\guarded-step.mjs`, `src\lib\handlers\dialogs\mobile-script-error.mjs`, `tests\system-error-store.unit.mjs`, `tests\fixtures.mjs`

### Contract

`persistSystemError` accepts step/category/error/evidence/reproduction plus optional page/device/testInfo/root/time. It creates a unique persistent incident directory, defaulting to the current run's `incidents`, and writes schema-version-3 `record.json`. Results include the record, output directory, and record path.

Best-effort captures include full-device and WebView screenshots, Android window state, the last 2500 logcat lines, page/form context, error-detail text, and visible progress indicators. Capture failures are retained in `captureErrors` so one missing screenshot does not erase the incident. Writing the incident directory/JSON can still fail; callers must preserve that failure rather than assume persistence.

A session ID is extracted from matching error/evidence/page text when present; absence is normal. Guarded steps, UI policy, and fixture failure closeout use this evidence path for script errors, unexpected dialogs, transport issues, and general test failures. Exact category depends on the caller.

### Effects and recovery

Incident capture is observational except for temporary screenshot files, which the store attempts to delete in `finally`. It does not clear logcat or repair the application. Collect before dismissing an unexpected blocking modal where possible, then let shared handlers/policy control recovery.

Records can expose URLs, record IDs, user-visible data, source paths, session IDs, app/window names, and logs from outside Dynamics 365 Field Service Mobile. They are persistent across Playwright output cleanup and are not anonymized. Review the whole incident directory, not just JSON, before sharing.

Related: [Run folders and manifests](#ref-run-folders), [Evidence bundles](#ref-bundles).

<a id="ref-evidence-model"></a>
## ref-evidence-model | Normalized evidence model

Source modules: `src\lib\evidence\fsm-evidence-model.mjs`, `tests\fsm-evidence-model.unit.mjs`, `tests\fixtures.mjs`

### Contract

`buildFsmEvidenceModel(input, { now })` combines reproduction, lifecycle, UI policy, dirty-form cleanup, console, optional UCI telemetry, network brackets, device resources/presentation, incident records, and selected server/oracle attachment metadata. It produces schema-version-1 facts and summary with generated time and source-coverage indicators.

Facts retain source references and normalized action/save/script/sync/request/error/resource/server/reliability kinds. They are ordered by available timestamps and resequenced. Missing timestamps and optional channels limit ordering/correlation precision. A server-confirmation attachment is represented by its metadata; its mere name does not prove the attached content confirmed the expected value.

The summary contains counts, performance/client-telemetry/device-health summaries, findings, and coverage. Findings can flag errors, failed requests, contention, or missing optional telemetry/network evidence. Outcome is derived from these findings, not a replacement for Playwright's test verdict or every downstream business assertion.

### Effects and recovery

`writeFsmEvidenceArtifacts({ model, factsPath, summaryPath, htmlPath })` writes facts JSON, summary JSON, and rendered insights HTML at supplied paths, returning those paths. The fixture uses `fsm-test-facts.json`, `fsm-test-summary.json`, and `fsm-test-insights.html` from the same model. Keep raw artifacts alongside generated reports.

Missing UCI or other optional coverage is not automatically a test failure. A pass/no-warning report means no concern was established in captured evidence, not that uncaptured systems were healthy. Model construction/rendering does not upload, query external telemetry, or anonymize customer data.

Related: [Optional customer telemetry](#ref-fsm-telemetry), [Evidence bundles](#ref-bundles).

<a id="ref-console-capture"></a>
## ref-console-capture | WebView console capture

Source modules: `src\lib\evidence\webview-console-capture.mjs`, `tests\webview-console-capture.unit.mjs`, `tests\fixtures.mjs`

### Contract

Enable the fixture option with `test.use({ fsmConsoleCapture: true })`; default is false. `createWebViewConsoleRecorder` defaults to 5000 entries and 4000 characters per text field. `attachPage(page)` passively listens to console, pageerror, and dialog events once per page; it returns false for unsupported/already-attached pages. It never accepts or dismisses dialogs.

Console entries include level, text, asynchronously serialized arguments, source location, timestamp, and page URL. Page errors retain name/message/stack; dialogs retain type/message. `flush()` waits for pending argument collection; `snapshot()` returns schema version, time, entries/count, and dropped count. `writeJsonl(file)` writes a metadata record followed by one JSON record per entry.

### Example

In a spec directly under `tests`:

```js
import { test } from './fixtures.mjs';

test.use({ fsmConsoleCapture: true });
```

### Effects and recovery

The fixture attaches to reacquired pages and persists `webview-console.jsonl`. Standalone callers must attach each replacement page themselves. The recorder has no public stop/detach operation; its lifecycle is tied to owned pages/test teardown.

Sanitization limits nesting/items and redacts common bearer/token/cookie/password patterns, but is not anonymization. Business text, arbitrary IDs, URLs, and unrecognized secrets may remain. Entry limits intentionally drop subsequent evidence; inspect `droppedEntries` before claiming complete console coverage. Passive capture neither authorizes additional listeners that override shared UI policy nor converts console errors into repaired application state.

Related: [Normalized evidence model](#ref-evidence-model), [Persistent incident evidence](#ref-system-errors).

<a id="ref-bundles"></a>
## ref-bundles | Evidence bundles

Source modules: `tools\evidence-bundle.mjs`, `src\lib\device\android-device-adapter.mjs`

### Contract

The bundler parser accepts `--out-dir`, repeatable `--include`, and `--help`/`-h`; unknown arguments throw. Default output is a timestamped `evidence-bundles` subfolder. It copies existing `playwright-report`, `test-results`, and explicitly included paths under their basenames. Missing paths are skipped. It does not automatically select a particular latest per-test persistent run.

Schema-version-2 `manifest.json` records source/output paths, counts/bytes, a device fingerprint result, and recognized artifact categories. Categorization inventories selected filenames; uncategorized files can still be copied. Persistent `local-artifacts\runs` must be included explicitly when needed. Basename collisions and reuse of an existing destination can mix/overwrite content; choose a fresh destination and distinct source basenames.

### Example

After selecting and reviewing an existing local run:

```powershell
npm run evidence:bundle -- --out-dir evidence-bundles\review-copy --include local-artifacts\runs\selected-run
```

### Effects and recovery

Despite the file-copy-only module comment, implementation attempts `new AndroidDeviceAdapter()` and `fingerprint()` for manifest context. That is device enumeration/read access; failure is recorded non-fatally. Do not describe this command as guaranteed device-free. Copy/filesystem errors otherwise propagate, potentially leaving a partial destination.

The tool does not upload or zip, apply allowlist anonymization, or exclude sensitive content inside explicitly included directories. Never include token caches/private config indiscriminately. Review copied files, traces, screenshots, logs, absolute paths, and fingerprint before manually sharing.

Related: [Run folders and manifests](#ref-run-folders), [Persistent incident evidence](#ref-system-errors).

<a id="ref-storyboards"></a>
## ref-storyboards | Storyboard reports and demos

Source modules: `src\lib\evidence\storyboard-html.mjs`, `src\demos\render-storyboard.mjs`, `src\demos\storyboard-skeleton.mjs`, `src\demos\storyboard-fsm-day.mjs`, `src\lib\evidence\capture.mjs`, `src\lib\index.mjs`

### Contract

The retained `renderStoryboardHtml(runDir)` implementation reads a CaptureSession-style `manifest.json`, selects events whose kind is exactly `screenshot`, and writes `index.html` in that run directory. Screenshot images remain relative file references; the HTML is not a single-file embedded-image bundle. Scenes use capture timing, notes, tap counts, and optional ARIA/client/data-id metadata. A colocated normalized summary can add findings.

ADB screenshot events are named `screenshot-adb` and are not automatically included by this renderer's current event filter. Keep that distinction when choosing a capture backend. The normalized fixture insights report instead consumes the normalized evidence model and is the ordinary test-report surface.

### Effects and recovery

The standalone renderer script intends to accept one positional run path/name, or choose the lexically latest directory under `storyboard-output`; missing directories/manifests and malformed JSON fail. However, it currently imports `renderStoryboardHtml` from the public barrel, which does not export that function. Treat the standalone command as a retained integration limitation, not a working first-run recommendation.

The demos are legacy standalone workflows with their own runtime/capture/data assumptions, not replacements for shared-fixture acceptance specs. Rendering an existing manifest is local file work; running a demo can operate the device and mutate data. Review/authorize those effects separately. Copy images and raw manifests with any shared report, and review for sensitive data.

Related: [Capture sessions and reporting helpers](#ref-capture), [Normalized evidence model](#ref-evidence-model).

<a id="ref-device-resources"></a>
## ref-device-resources | Device-resource snapshots

Source modules: `src\lib\device\device-context.mjs`, `src\lib\evidence\reporting.mjs`, `tests\device-context-summary.unit.mjs`, `tests\fixtures.mjs`

### Contract

`snapshotDeviceContext(device, { topN: 8 })` reads Android process PID/RSS/cumulative CPU time and `/proc/meminfo`. It returns timestamp, parsed processes, memory, and top CPU/RSS lists. Top CPU in a single snapshot is cumulative lifetime CPU, not instantaneous utilization. CPU-time parsing supports colon-separated durations; missing memory fields become zero, so inspect device/parser applicability.

`diffDeviceContext(before, after, options)` matches PID plus command and estimates core utilization from CPU-second delta divided by elapsed time. Defaults flag a non-app process at 0.8 core, swap free below 5%, memory available below 10%, and new-process RSS at least 51200 KB. `appPkg` excludes matching app processes from neighbor pinning. Results include window, memory deltas/percentages, CPU rows, flags, and explanatory notes.

### Effects and recovery

The module labels its parser/threshold implementation experimental/pre-spike; unit coverage of summaries does not constitute end-to-end attribution validation. Process exits, PID reuse, startup timing, missing rows, and coarse CPU counters limit inference. RSS is not app PSS, a heap profile, or leak proof; process CPU totals do not alone establish causality for a slow UI.

`monitor` returns a compact one-shot summary, not a continuous CPU profiler. Collect before/after around comparable workload windows and retain raw context where appropriate. These reads do not terminate competing apps or "fix" contention. Process names and hardware context can identify customer software and require review before sharing.

Related: [Action timing and markers](#ref-action-timing), [Normalized evidence model](#ref-evidence-model).

<a id="ref-battery"></a>
## ref-battery | Battery measurements

Source modules: `src\lib\device\battery.mjs`

### Contract

Battery helpers remain experimental/optional, not a first-run gate. `readBattery` returns timestamp, percent, millivolts, temperature Celsius, numeric Android status, and charger indication. `readCurrentNow` reads signed microamps where permitted and returns null if unavailable. `summariseSeries` ignores nonfinite values and summarizes absolute current magnitude in milliamps; it is not per-app energy or an integrated battery-life estimate.

`startBatterySampler(device, intervalMs = 1000)` returns a live samples array and async `stop()`; sample errors become entries. `assertMeasurable` defaults to 30-98% charge, at most 35 C, and no charger, throwing with battery detail when the gate fails. Relaxing these checks may make data collectable, not scientifically meaningful.

`dumpBatterystatsForApp` collects model-based summary/checkin output. `extractAppMah` can return null/zero attribution and assumes the primary-user UID label shape; work-profile attribution needs separate validation. Short runs often fall below model resolution.

### Effects and recovery

USB charging distorts discharge measurements. `softUnplug` changes Android's reported charger state, not the physical energy flow; it does not make a charging cable a calibrated power measurement. Its simulated state is sticky, so `restoreBattery()` is mandatory in `finally`. `resetBatterystats()` clears historical battery accounting and cannot restore that history; never make it a routine smoke default.

A genuinely discharging, controlled device and repeated workload/baseline windows are needed for interpretation. Wireless ADB, when separately authorized/configured, is an advanced option, not part of this reference's first-run procedure. Do not extrapolate relative/modelled mAh into promised field battery life.

Related: [Device-resource snapshots](#ref-device-resources), [Action timing and markers](#ref-action-timing).

<a id="ref-action-timing"></a>
## ref-action-timing | Action timing and markers

Source modules: `src\lib\evidence\reproduction-steps.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`, `src\lib\telemetry\app-insights.mjs`, `src\lib\telemetry\network-controller.mjs`, `tests\reproduction-steps.unit.mjs`, `tests\upsync-experiment.mjs`

### Contract

Step durations measure wrapper start-to-end wall time, including assertions/waits inside that step. They are not interchangeable with render completion, server request duration, local save-return time, or upsync confirmation. Choose an explicit boundary and readiness assertion for each action. Normalized evidence can aggregate these durations and optional client performance events without turning them into a single universal load metric.

`extractPerformanceMarkers(artifact)` accepts `artifact.result.log` or `artifact.markers`. Entries need `at`; it treats that as end time and uses `ms`/`durationMs` to derive a start when positive. It returns markers and overall start/end from the artifact or marker endpoints. Invalid dates can throw; there is no general timestamp repair/type-validation guarantee.

Network controller markers instead carry `label`, `at`, and `details`, segmenting observed requests between boundaries. They do not automatically become the same shape as end-time duration markers.

### Effects and recovery

Use a consistent clock/time zone and record page reload/time-origin changes. Host wall time, page performance clocks, and telemetry ingestion timestamps have different meanings. Compare repeated equivalent runs on similar devices/builds/network/data, retaining failed/missing samples and contention. A timestamp-proximity join is investigative evidence, not exclusive causal attribution.

Markers are local observations and do not automatically inject matching IDs into server telemetry. Collecting additional measurements can itself add overhead.

Related: [Telemetry correlation](#ref-telemetry-correlation), [Upsync impact experiment](#ref-upsync-experiment).

<a id="ref-fsm-telemetry"></a>
## ref-fsm-telemetry | Optional customer telemetry
Source modules: `src\lib\telemetry\app-insights.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`, `src\demos\appinsights-telemetry-slice.mjs`, `src\demos\correlate-performance-markers.mjs`

### Contract

Optional customer-owned Application Insights data is queried explicitly using
authorized host Azure CLI credentials. Ordinary fixture runs do not register a
private application telemetry listener or send toolkit evidence to a service.
Normal steps, screenshots, traces, console capture and network measurements
remain independent evidence channels.

Both telemetry query CLIs accept `--config config\fixture.local.json`
for `applicationInsights.resourceGroup` and `applicationInsights.app`.
Explicit resource flags override environment variables, which override the
selected JSON values. Missing/placeholder resources fail before output/querying.
Use `--skip-query` to generate local KQL only; configuration alone does
not invoke Azure. Time/correlation or artifact/join-key inputs remain required.

### Effects and recovery

Use only a customer resource you are authorized to read. Query text, session
correlation and results can identify users and records; keep them private.
Absent telemetry is a coverage gap, not proof no action occurred. Functional
assertions must operate on rendered UI independently of telemetry availability.

Related: [Application Insights](#ref-app-insights),
[normalized evidence](#ref-evidence-model), and [configuration](#guide-configure).

## ref-app-insights | Application Insights integration

Source modules: `src\lib\telemetry\app-insights.mjs`

### Contract

Query builders target classic Application Insights table names: `pageViews`, `requests`, `dependencies`, `exceptions`, `traces`, and `customEvents`. They do not automatically translate workspace `App*` table schemas. `buildCorrelationKql` requires start/end and external correlation ID, accepts an optional user ID, and supports `summary` (default) or `detail`. `buildMarkerTelemetryTableKql` requires an allowed table, time window, and at least one session/external-correlation/user filter.

`runAppInsightsQuery({ app, resourceGroup, query, azPath })` invokes the signed-in host Azure CLI, returns parsed result JSON, and throws for missing inputs, process failure, or invalid JSON. It writes query text to a temporary file and removes it in `finally`. This is an explicit customer-owned cloud query requiring appropriate access; ordinary local tests do not automatically query/upload telemetry. `firstTableRows` converts only the first returned table to row objects, returning an empty array when absent.

### Effects and recovery

`captureFsmTelemetryEnvelope` reads page/app/client/user/session context, including Application Insights cookie-derived identifiers. Network-header extraction retains correlation/session/request headers while excluding common auth/cookie/secret keys, but neither result is anonymous. Query text and results can contain customer identities, record IDs, URLs, and messages.

Use narrow authorized time/identity filters and review exports before sharing. Missing tables, permissions, ingestion, sampling, or absent customer instrumentation can yield incomplete results; no rows is not proof that no activity occurred. Pure KQL construction/rendering does not execute a query; the query runner does.

Related: [Telemetry correlation](#ref-telemetry-correlation), [Optional customer telemetry](#ref-fsm-telemetry).

<a id="ref-telemetry-correlation"></a>
## ref-telemetry-correlation | Telemetry correlation

Source modules: `src\lib\telemetry\app-insights.mjs`, `src\lib\telemetry\network-controller.mjs`, `src\lib\evidence\fsm-evidence-model.mjs`

### Contract

Correlation combines independent evidence: local action windows, WebView request IDs/headers, customer Application Insights session/operation/request dimensions. `buildCorrelationKql` follows external-correlation/request relationships and projects client/server/plugin-oriented context where present; it cannot manufacture missing instrumentation.

`extractTelemetryHeadersFromNetworkEvents` groups raw CDP request/response/extra-header events by request ID and retains selected correlation hints. `captureNetworkTelemetryHeaders` observes a bounded capture window over accumulated CDP events. These IDs are investigative links, not bearer credentials, but can still identify sessions.

`correlateMarkersToTelemetry(markers, rows, { padMs: 1000 })` selects rows whose timestamp falls within each padded marker window. It returns marker context, row count/total duration, per-table aggregates, and up to ten longest matching rows. It is a timestamp/proximity association, not a duration-overlap engine or proof that all matched rows belong exclusively to that action.

### Effects and recovery

Account for clock skew, asynchronous/background work, retries, parallel dependencies, ingestion delay, and sampling. Summed request durations can overlap and exceed wall-clock action time; do not subtract them as a simple UI/server decomposition. `summarizeCorrelationRows` expects aggregate fields such as `TotalMs`, while marker rows use detail duration fields; use the corresponding query/result shape.

Report missing links and confidence explicitly. A server-confirmed upsync value is stronger functional evidence than a nearby telemetry event alone. Keep source artifacts and query windows so another engineer can reproduce the association without exposing unnecessary customer data.

Related: [Action timing and markers](#ref-action-timing), [Application Insights integration](#ref-app-insights), [Dataverse readback](#ref-dataverse-oracles).

<a id="ref-upsync-experiment"></a>
## ref-upsync-experiment | Upsync impact experiment

Source modules: `tools\run-upsync-report.mjs`, `tests\upsync-onsave.spec.mjs`, `tests\upsync-experiment.mjs`, `tests\lib\upsync-config.mjs`, `tests\lib\upsync-thresholds.mjs`, `tests\upsync-config.unit.mjs`, `tests\upsync-thresholds.unit.mjs`

### Contract

This retained specialized raw-CDP measurement engine has a Playwright reporting wrapper. It is not a template for bypassing rendered UI/public shared-fixture conventions in new acceptance tests. The launcher explicitly opts in through `FSM_UPSYNC=1`. Its parser accepts `--preset`, `--modes`, `--conditions`, `--reps`, `--out`, `--timeout-min`, and `--enforce-thresholds`; other arguments are passed to Playwright.

`smoke` defaults to plain/good/one repetition/30 minutes. `full` uses plain and inject, all four conditions, three repetitions, and 180 minutes. Conditions are `good`, `slow`, `very-slow`, and `offline`; modes are `plain` and `inject`. Lists are trimmed/deduplicated and invalid values rejected. Repetition/timeout normalization uses positive parsed integers, not a static type guarantee.

Each repetition changes mileage to a distinct value, measures local save return, home return, opening another rendered booking row, and host-side server confirmation. Inject mode adds an asynchronous OnSave delay for comparison. Offline recovery restores Android connectivity and triggers rendered `Check for updates`; ordinary fixture scenarios additionally use fixture page reacquisition after SPA replacement.

### Results and interpretation

Output includes run/environment/matrix context, repetition results, p50/p95 summaries, and partial-completion evidence in `results.json`; the wrapper writes Markdown and attaches both formats. Metrics are `saveReturnMs`, `homeReturnMs`, `bookingBOpenMs`, `upsyncConfirmedMs`, and offline `upsyncAfterReconnectMs`.

Thresholds are advisory unless `FSM_UPSYNC_ENFORCE_THRESHOLDS=1` or the launcher flag is set. At least three successful repetitions are required for threshold-grade evidence, so default smoke is not a performance pass. Failed repetitions, partial completion, and missing matrix rows fail functional completion independently of threshold enforcement. Enforcement also rejects incomplete/failed/insufficient/no-data evidence.

Default warn/fail p95 pairs are 1000/2500 ms for save, 3000/7000 ms for home/next-booking, and network-dependent server confirmation: good 5000/15000, slow 30000/60000, very-slow 90000/180000 ms. Offline save uses 2500/5000; inject save fallback uses 1000/3000. Offline reconnect confirmation uses 30000/90000; offline overall confirmation is not thresholded.

### Effects and recovery

This is an opt-in data/device experiment, not a non-mutating smoke. It reads fixture-selected bookings, may require seeded same-day rows, changes mileage, injects a temporary handler, conditions radios/CDP, and can trigger sync. Recorded baseline mileage is evidence, not automatic restoration of the original server value. Preserve ownership and a restoration plan; inspect partial results after interruption and restore network, injected state, and data independently. It does not measure native network bytes, calibrated battery drain, or every OnSave customization.

Related: [Seed and preparation tools](#ref-data-seeds), [Dataverse readback](#ref-dataverse-oracles), [Network controller](#ref-network-controller), [Action timing and markers](#ref-action-timing).
