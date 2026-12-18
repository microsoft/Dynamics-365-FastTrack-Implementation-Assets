# Field Service Mobile Automated Testkit - v0.1.0-beta.1

Beta for partners to evaluate against their Dynamics 365 Field Service Mobile
configurations, validate scenarios, and provide feedback.

## Included

- Windows-hosted Playwright/CDP automation of the real Android application.
- Shared fixture and public API for rendered lists, forms, commands, sync,
  device connectivity, focused journeys and customer control adapters.
- Partner starter using an existing downloaded Booking.
- Local reports, screenshots, traces, normalized evidence and device measurements.
- Searchable handbook, API reference, configuration template and authoring examples.
- Optional explicit queries against customer-owned Application Insights resources.

## Configure and run

Follow [the quickstart](quickstart.md) and
[customer configuration](customer-configuration.md). Supply your own signed-in
environment hostname and scenario-specific IDs in a private local fixture file.
No lab organization, customer record, or technician is provided as a live default.

Use an approved dedicated Android test device and non-production data.
Readiness and tests can affect device settings/connectivity; advanced scenarios
can write records. Review prerequisites, mutation gates and restoration steps.
The basic starter does not modify business records.

## Compatibility and feedback

Android is the supported app target; Windows is the host. Individual apps,
forms, languages, policies and offline profiles vary. APIs can evolve during
Beta. Profile-optimization helpers are experimental; documentation of an API
does not authorize running it.

The locked dependency download URLs use a Microsoft-hosted npm feed.
Network-restricted environments need suitable package access or a provisioned
cache. No workaround should weaken TLS or organizational controls.

Open reproducible bugs and feature suggestions in the repository's Issues tab.
Do not post customer configuration or diagnostic evidence publicly.
See [SECURITY.md](../SECURITY.md) for sensitive reports.

The Beta no longer includes automatic capture through private application
telemetry APIs. Normal UI evidence, network measurements, console capture and
explicit customer-owned Application Insights integrations remain available.
