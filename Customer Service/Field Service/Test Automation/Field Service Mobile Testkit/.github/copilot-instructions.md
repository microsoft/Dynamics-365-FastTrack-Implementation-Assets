# Copilot instructions

Customer-self-hosted testkit that drives the real Dynamics 365 Field Service Mobile (FSM) Android app against a live D365 environment, for regression runs and forensic field-issue reproduction (evidence bundles for IcM). Node ESM (`.mjs`, Node `>=22.23.4 <23 || >=24.22.1 <25 || >=26.12.1`, matching `package.json`) plus a few Python helpers. See `README.md`, `tests/README.md`, `docs/manual/user-guide.md`, and `docs/customer-configuration.md`.

## Commands

```powershell
npm run release:check:no-device   # full no-device gate: package + syntax/unit + architecture + test-boundary checks + `playwright test --list`
npm run check:syntax              # JS syntax check + ALL *.unit.mjs / *.unit.py files (listed explicitly in package.json)
node tests\<name>.unit.mjs        # run one unit test (plain node scripts, no runner)
npm run check:architecture        # tools\check-library-boundaries.mjs
npm run check:test-boundaries     # tools\check-test-framework-boundaries.mjs
npx playwright test <file>.spec.mjs                    # one device spec
npx playwright test <file>.spec.mjs --grep "<title>"   # one test in a spec
npm run preflight:smoke | test:smoke | evidence:bundle # device smoke path
```

- Device specs need a connected, dedicated Android device with `adb` on PATH (or `$env:ADB`), FSM signed in, and WebView remote debugging enabled. Optional env: `DEVICE_SERIAL`, `APP_PKG`, `FSM_DEVICE_PLATFORM`, `FSM_FIXTURE_CONFIG`, `FSM_SYNC_TIMEOUT_MS`.
- Environment-specific IDs live in gitignored `config\fixture.local.json` (copy the template); never commit them.
- New `*.unit.mjs` / `*.unit.py` files must be added to the `check:syntax` script chain in `package.json`, or they are not run.
- Many `test:m<N>:*` scripts map one script to one spec. Keep new specs wired the same way.

## Architecture

- **Engine/transport**: `@playwright/test` runs specs; transport is `chromium.connectOverCDP` into the real FSM Android System WebView via `adb forward` (not a Playwright-launched browser, not Appium). `playwright.config.mjs`: `workers: 1`, non-parallel (one physical device), 180 s timeout.
- **`src/lib/`** is the public framework (`src/lib/index.mjs`; also `./adapter-sdk` export). Layers: `core` (fsm-testkit, dynamic-app-model, eval channels, ui policy, lifecycle prompts) → `routers` (form/list/command-bar/chrome/sync routing) → `handlers` (per-control drivers registered in registries, split by form/list/commands/chrome/sync), plus `device` (Android adapter, network), `dataverse` (oracle), `evidence`, `telemetry`, `journeys`, `notifications`, `discovery`/`benchmarking` (M9 offline-profile optimization), `adapters` (customer PCF adapter SDK).
- **Eval-channel seam**: page objects like `FsmBookingPage` talk only to an eval-channel contract (`PlaywrightEvalChannel` or raw-ws `CdpEvalChannel`), so they run over either transport.
- **`tests/fixtures.mjs`** provides the shared `fsm` fixture (device connect, trace, screenshots, `fsmStep`, `fsmUiPolicy`, unsaved-changes handling, system-error capture). Specs consume it rather than connecting themselves. It emits `reproduction-steps.json`, `fsm-test-facts.json`, `fsm-test-summary.json`, `fsm-test-insights.html` from one normalized evidence model (`src/lib/evidence/fsm-evidence-model.mjs`).
- `tools/` = CLI entry points (profile advisor/candidate/workflow, evidence bundle, upsync report runner, seeds); `src/demos/` = one-primitive demos; `src/fixtures/` = seed scripts.

## Conventions

- **Enforced by `check:architecture` / `check:test-boundaries`**: tests must import the public `src/lib` API, not legacy helpers; no `Xrm.Navigation.openForm`, `Network.emulateNetworkConditions`, or `Input.dispatchTouchEvent` in tests — use the framework's RecordNavigator, network controller, and human-interaction layers. New framework modules must satisfy the required-path list in `tools\check-library-boundaries.mjs`.
- **Drive the real UI**: acceptance tests operate rendered controls/commands via the Playwright `Page`. `page.evaluate`/Xrm may be read-only oracles (context discovery, offline `Xrm.WebApi.offline.retrieveRecord` to prove hydration) but must not simulate the action under test. Booking navigation always goes through a rendered Booking-list row.
- **Offline/sync**: FSM "Connected" does not mean seeded records are hydrated — gate on `Xrm.WebApi.offline.retrieveRecord`. Upsync tests reconnect via `AndroidNetworkAdapter`, then click FSM's rendered "Check for updates". FSM reloads the SPA on online transition, so re-acquire the WebView page.
- **Dialogs/overlays**: all restart/reload/navigation/closeout paths must resolve unsaved-changes and leave-page prompts through the shared handlers; after edits call `fsm.expectAndDiscardUnsavedChanges()`. Notification dismissal and script-error behaviour are controlled by the `fsmUiPolicy` fixture option, not per-test handlers. Unexpected blocking WebView/Android modals fail tests by default.
- **Custom PCF controls**: add via the adapter SDK (`npm run pcf:adapter:create`; see `docs/custom-pcf-handler-sdk.md`). Scope PCF analysis to controls on forms in the selected FSM app.
- **Android deep links** are scoped to the FSM package and must assert FSM stays foreground.
- **Test scope discipline**: one focused test per control per milestone; at most one milestone close-off run, only when necessary. Don't run a whole milestone while debugging.
- **M9 offline-profile optimization**: experimental; outside the first-run path. Analysis yields confidence-ranked *recommendations*, not definitive removals; table/column usage is one signal among several. Benchmark FetchXML changes against a platform-normalized control clone, then a one-change candidate clone. Modes: analyze/report, focused benchmark, full candidate validation.
- Generated output dirs (`artifacts`, `evidence-bundles`, `local-artifacts`, `playwright-report`, `test-results`) stay local unless the customer attaches them to an IcM.
