# Framework and advanced examples

Start with the [partner quickstart](../docs/quickstart.md).
The [handbook](../docs/user-manual.html) and its
[canonical guide](../docs/manual/user-guide.md) describe API contracts,
scenario prerequisites, side effects and recovery.

`lib` is the reusable framework. Import `lib\index.mjs` from source-checkout
tests, or use the package's public export. Page facades use eval channels;
routers select handlers for rendered surfaces. Android is the built-in device
adapter. `tests\fixtures.mjs` owns ordinary Playwright/CDP lifecycle and evidence.

`demos` contains advanced and legacy examples with varying effects and cleanup
guarantees. Inspect their source and owning handbook topic before invocation.
They are not substitutes for the shared fixture or first-run starter.
`fixtures` contains optional live Dataverse data preparation, not mocked data.

Keep actual organization, app, resource, status and record values in
`config\fixture.local.json`; see [customer configuration](../docs/customer-configuration.md).
The bundled storyboard JSON is a placeholder-only reference, never an implicit
working configuration.

Optional Application Insights helpers query only an explicitly selected
customer-owned resource using authorized host credentials. They support
`--config` for resource values and `--skip-query` for local KQL generation.
Normal tests do not automatically query or upload telemetry.
Correlation envelopes and query results still contain sensitive context.

Offline-profile analysis/benchmarking helpers are experimental. Treat usage
signals as recommendations, not automatic column/table removals. Compare a
platform-normalized control clone with a one-change candidate under equivalent
conditions and validate required scenarios before drawing conclusions.
Profile changes, seeds, app-data resets and lifecycle writes require separate
authorization, scoped data, and a restoration plan.
