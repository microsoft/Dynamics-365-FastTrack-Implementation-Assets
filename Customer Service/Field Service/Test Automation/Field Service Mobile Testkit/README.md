# Field Service Mobile Automated Testkit - Beta

> **FastTrack source import:** This project is located at
> `Customer Service/Field Service/Test Automation/Field Service Mobile Testkit`.
> Run all testkit commands from this project folder, not the enclosing
> repository root. See [migration and provenance](MIGRATION.md) for checkout
> instructions and the distinction between local checks and device acceptance.

**Version: `0.1.0-beta.1`**

A customer-self-hosted toolkit for testing the real Dynamics 365 Field Service
Mobile Android app. Partners can evaluate it against their own configurations,
validate technician scenarios, and provide feedback.

Playwright connects to the installed app's Android WebView over ADB/CDP.
The normal test path does not require Appium or a Playwright browser download.
Tests, reports, and captured evidence run on your own host.

## Get started

1. Follow the [quickstart](docs/quickstart.md).
2. Copy `config\fixture.example.json` to `config\fixture.local.json`.
3. Use the [customer configuration guide](docs/customer-configuration.md) to
   replace the placeholders relevant to your scenario.
4. Run readiness and the partner starter on an approved dedicated Android
   test device signed into your non-production environment.

```powershell
npm ci
npm run preflight:smoke
npm run sync:wait
npm run test:partner
npm run test:report
```

Run each command separately and stop at the first failure. The starter opens an
existing downloaded Booking, focuses Duration without changing it, temporarily
disconnects/reconnects the device network, and returns to the list.
It does not create, edit, save, or delete business records.

## Requirements

- Windows host, PowerShell, Git, and Android platform tools (`adb`).
- Node.js `>=22.23.4 <23 || >=24.22.1 <25 || >=26.12.1`.
- A dedicated, unlocked Android test device authorized for debugging.
- Field Service Mobile signed in, WebView remote debugging enabled, offline
  profile assigned and downloaded, and a visible Booking with a standard
  English Duration input for the starter.
- Python 3.10+ for the full no-device checks and optional Dataverse helpers,
  not for the partner starter itself.

Android is the supported app target. Windows describes the host, not a Windows
app target. App configuration and individual controls can vary by customer.

## Documentation and authoring

- [Searchable handbook and API reference](docs/user-manual.html)
- [Canonical guide for humans and coding assistants](docs/manual/user-guide.md)
- [Configuration, optional telemetry, and placeholders](docs/customer-configuration.md)
- [Test authoring and scenario selection](tests/README.md)
- [Library and advanced demos](src/README.md)
- [Custom control adapter SDK](docs/custom-pcf-handler-sdk.md)
- [Beta release notes](docs/release-notes.md)

Use the shared `tests\fixtures.mjs` fixture and public `src\lib\index.mjs` API.
Drive rendered controls; read-only Dataverse observations do not replace the UI
action under test. Select focused tests, not bare `npm test`: advanced scenarios
can create or change real records.

## Safety and evidence

Readiness can foreground the app, request stay-awake, and stop Chrome.
Record original device settings before running and restore them afterward.
Network restoration enables Wi-Fi/mobile data; it does not reconstruct every
previous radio preference. Follow your organization's debugging policy.
See [dedicated-device guidance](docs/test-device-debugging-exception.md).

Screenshots, traces, URLs, record values, and identifiers can be sensitive.
Evidence stays local unless you share it. Bundling is not anonymization.
Optional customer Application Insights queries require explicit configuration,
authorization, and invocation; they are not automatic telemetry collection.
Never expose ADB/CDP publicly or commit local configuration/token caches.

## Feedback, dependencies, and license

Use the repository's Issues tab for reproducible bugs and feature feedback.
Do not post customer records, configuration, tokens, traces, or unreviewed
screenshots publicly. For sensitive issues use the private reporting route in
[SECURITY.md](SECURITY.md).

Install the exact lockfile with `npm ci`. Its package download URLs currently
use a Microsoft-hosted npm feed; environments without access need a suitably
provisioned package cache or a separately reviewed dependency-source update.
Do not disable TLS checks or bypass organizational network restrictions.

Distributed as source under [MIT](LICENSE), with required
[third-party notices](THIRD_PARTY_NOTICES.txt). This is a community project,
not a Microsoft product support commitment. APIs may evolve during Beta.
