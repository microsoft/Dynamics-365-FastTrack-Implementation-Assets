# Customer configuration

Keep all environment-specific values in `config\fixture.local.json` or an
explicitly selected private file. The framework never needs customer values
edited into library code. Local configuration is gitignored; do not commit it.

## Create and select a configuration

```powershell
Copy-Item config\fixture.example.json config\fixture.local.json
notepad config\fixture.local.json
$env:FSM_FIXTURE_CONFIG = (Resolve-Path config\fixture.local.json).Path
```

If the file exists, edit it instead of copying over it. Explicit API paths take
precedence over `FSM_FIXTURE_CONFIG`, then `config\fixture.local.json` is used.
Missing configuration fails; bundled examples are never an automatic fallback.
The selected file is parsed before device preparation. `org.url` must be a real
hostname without a scheme, path, port or placeholder. The parser does not replace
scenario-specific validation or verify authorization.

## Field groups

| Setting | Enter | Needed for |
|---|---|---|
| `org.url` | Hostname of the environment currently signed into the app | Readiness and partner starter |
| `org.appId`, `org.appUniqueName` | The selected model-driven app GUID and unique name | Metadata/discovery and app-specific scenarios |
| `org.tenantId`, `org.cacheName` | Your tenant GUID and a private authentication-cache label | Optional host-side Dataverse helpers |
| `resource.id`, `resource.name`, `resource.userName` | Dedicated technician/resource and test user | Dispatch/seed/write-capable scenarios |
| `statuses.*` | Actual Booking Status record GUIDs from your environment | Lifecycle/status mutations; zero GUIDs are not defaults |
| `journey.allowLifecycleMutation` | Keep `false`; explicitly enable only after reviewing a write scenario and cleanup | Lifecycle writes |
| `target.*` | Approved test Booking ID/labels/times and rendered row text | Target-specific demos and investigations, not the basic starter |
| `controls.nte.workOrderId`, `controls.map.workOrderId` | Prepared test Work Order IDs with the relevant control data | Specialist control tests |
| `applicationInsights.resourceGroup`, `applicationInsights.app` | Your own Azure resource group and Application Insights resource | Explicit optional telemetry query CLIs |
| `report.organizationLabel` | Your approved display label for a generated report | Optional profile-analysis DOCX helper |

`<UPPERCASE_VALUES>` and all-zero GUIDs are placeholders. Replace only fields
required by the scenario you intend to run. No IDs are discovered by guessing,
no records are seeded automatically, and configuration alone grants no permission.
Obtain IDs from your environment's maker/admin tools and verify record type,
user access, offline availability, and cleanup ownership before write tests.
The existing Booking selected through rendered UI needs no configured target ID.

The shared lifecycle handler and dispatch scenarios use the configured status
IDs. Low-level APIs retain standard platform constants for callers without an
override; these are not discovered customer records. Explicit zero/placeholder
status overrides are rejected rather than used as write targets.
The experimental `demo:bench-profile-compare` also accepts `--config`;
provide explicit `--profile "LABEL:Exact profile name"` arguments. It has no
preselected lab profiles, app ID, or tenant ID.

## Optional customer-owned Application Insights

Leave both Application Insights fields empty unless using the query helpers.
These helpers read classic Application Insights tables through the host's Azure
CLI session, requiring authorization to your own resource.
They do not provision resources, turn on instrumentation, or send testkit data
to a telemetry endpoint.

For example, after configuring the resource, generate KQL without querying:

```powershell
npm run demo:appinsights-telemetry -- --config config\fixture.local.json --start "<START_UTC>" --end "<END_UTC>" --external-correlation-id "<CORRELATION_ID>" --skip-query
```

Replace time/correlation placeholders. Remove `--skip-query` only when explicitly
authorized to query. CLI `--resource-group` / `--app` override environment
variables `APPINSIGHTS_RESOURCE_GROUP` / `APPINSIGHTS_APP`, which override file
values. Both telemetry query CLIs accept `--config`; the correlation helper also
requires `--artifact` and join keys. Never put tokens in these JSON fields.
Query exports can contain identities, URLs and business values and remain private.

The optional `tools\generate-offline-profile-analysis-docx.cjs` helper needs the
separately installed `docx` package. Its arguments are input report JSON, output
DOCX, and optionally the local fixture path; otherwise it uses
`FSM_FIXTURE_CONFIG` or `config\fixture.local.json`. It reads
`report.organizationLabel` rather than embedding an author or lab name.

## Devices, adapters and sensitive output

`DEVICE_SERIAL` selects the dedicated device; `ADB` selects the adb executable.
`APP_PKG` is an optional application-package override. Keep these process-local.
Customer PCF registrations go in gitignored `config\control-adapters.local.mjs`;
use [the adapter guide](custom-pcf-handler-sdk.md), not changes to built-in drivers.

Authentication caches, solution exports, generated reports and capture folders
must remain private. Avoid credentials in configuration; use the documented
interactive/approved authentication for optional helpers. Review evidence before
sharing through a private channel. See [security reporting](../SECURITY.md).
