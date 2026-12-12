# User handbook and developer reference: topic index

**Version:** `0.1.0-beta.1`. Canonical Markdown and generated [HTML handbook](user-manual.html).
**Format:** one offline-searchable HTML handbook, with agent-readable content
from the same canonical sources.

The handbook has three parts:

1. **User guide:** task-oriented journeys, starting with the first test and
   continuing through authoring, reproduction, and interpreting results.
2. **Developer reference:** comprehensive standalone technical pages, organized
   by subsystem. Readers can look up a contract without following a journey.
3. **Shared indexes and glossary:** direct lookup by API, command, configuration,
   control, artifact, example, or term.

Journey pages link to reference contracts rather than maintaining duplicate
definitions. Reference pages link back to relevant journeys and examples.
Both use the same search, glossary, safety conventions, and version information.
Use descriptive headings and factual instructions; no slogans or motivational
copy.

## Reading the index

Each row identifies a page, or a separately addressable reference topic within a
page. Topic IDs are stable navigation/search identifiers, not new framework
APIs. Retain the stable `overview`, `first-test`, `evidence`, and
`glossary` routes. Technical reference topics are not additional steps in the
first-run previous/next sequence.

Content completion and runtime support are separate. A topic being listed
does not mean its chapter is complete or that every underlying operation is
supported for the first run or device-validated.

The finished pages must distinguish the supported first-run path, implemented advanced,
experimental, legacy, and unavailable/planned surfaces. Record device/build
validation evidence separately. M9 offline-profile optimization remains
experimental and outside the supported first-run path.

## Part I: user guide

### Start here

| Topic ID | Page | Scope |
|---|---|---|
| `overview` | Handbook overview | What the framework does, reading paths, and where to find reference material. |
| `guide-support` | Supported scope and prerequisites | Windows host, dedicated Android device, real Dynamics 365 Field Service Mobile environment, supported versions, and first-run versus advanced scenarios. |
| `guide-safety` | Safety, permissions, and privacy | Device/network changes, business-data mutations, debugging exposure, MDM, private configuration, and evidence handling. |
| `guide-install` | Install the testkit | Reviewed source checkout, Node/Python/ADB requirements, dependency installation, and no-device checks. |
| `guide-device` | Prepare the Android test device | Official installation, recommended hardware, sign-in, debugging, authorization, foreground/unlock state, optional device selection, and competing sessions. |
| `guide-configure` | Configure the environment | Local fixture configuration, placeholders, registration files, optional settings, and precedence. |
| `guide-readiness` | Check device and sync readiness | Preflight, sync status, hydration, interpreting a blocked check, and when to stop. |
| `first-test` | Run the partner starter test | Offline-mode application, assigned offline profile, downloaded Booking, rendered Duration control, offline/reconnect, expected results, and restoration. |

### Build and run tests

| Topic ID | Page | Scope |
|---|---|---|
| `guide-run-tests` | Run and select existing tests | Focused specs, title filters, test discovery, timeouts, reports, and avoiding unintended broad runs. |
| `guide-author-test` | Write a focused test | Shared fixture, public APIs, rendered actions, assertions, steps, and minimal test structure. |
| `guide-data` | Prepare and clean up test data | Existing records versus arranged data, mutation gates, scoped seeds, ownership, and teardown. |
| `guide-field-service` | Test Field Service workflows | Booking lifecycle, work-order execution, service tasks, products/services, inspections, and links to focused recipes. |
| `guide-custom-controls` | Test a custom PCF control | Select an in-app control, create/register an adapter, implement its actions, and run focused acceptance. |
| `guide-offline` | Test offline and reconnect behavior | Hydration, sync types, loss of connectivity, page reacquisition, readback, and restoration. |
| `guide-performance` | Run a performance investigation | Choose measurements, mark actions, compare results, interpret thresholds, and retain diagnostic evidence. |
| `guide-reproduce` | Reproduce a reported incident | Define a bounded scenario, reproduce field conditions, capture ordered steps, and stop safely on unexpected behavior. |

### Work with a CLI agent

| Topic ID | Page | Scope |
|---|---|---|
| `guide-agent-setup` | Set up a CLI-agent workflow | Optional approved assistant, canonical sources, privacy, permissions, and distinction from planned authoring runtimes. |
| `guide-agent-author` | Build tests with AI assistance | Written test cases, business-scenario coverage plans, reusable prompts, bounded drafting, review, validation, and failure-driven refinement. |
| `guide-agent-run` | Select and run a test with a CLI agent | Exact selection, prerequisites, explicit device/network/data authorization, bounded execution, truthful outcomes, and restoration. |
| `guide-agent-diagnose` | Diagnose and interpret evidence with a CLI agent | Sanitized evidence, facts versus hypotheses, blocked runs, measurement limits, private handoff, and no automatic reruns. |

### Understand the results

| Topic ID | Page | Scope |
|---|---|---|
| `guide-reports` | Read the test report | Steps, screenshots, traces, assertions, cleanup failures, and current versus historical results. |
| `evidence` | Review and package evidence | Run artifacts, manifests, normalized facts/summary/insights, bundling, and selection of the intended run. |
| `guide-diagnose` | Diagnose a failed or blocked run | Configuration/device/transport failures, missing data or controls, dialogs, script errors, and recovery. |
| `guide-interpret-performance` | Interpret measurements and telemetry | Timing, resource snapshots, transferred bytes, correlation, missing channels, and limits of conclusions. |
| `guide-runs` | Find and manage previous runs | Run discovery, searching, retention, selecting artifacts, and explicit deletion safeguards. |
| `guide-share` | Share a support reproduction | Review/redaction, approved private channels, customer evidence restrictions, and useful handoff contents. |
| `guide-maintain` | Maintain a test project | Dependency and app updates, selector/control changes, rerunning affected checks, and supported boundaries. |

## Part II: developer reference

### R01. Architecture and public entry points

| Topic ID | Page | Scope |
|---|---|---|
| `ref-architecture` | Framework architecture | Engine/transport distinction, layers, routers, handlers, adapters, and dependencies. |
| `ref-exports` | Package exports and import boundaries | Public library entry point, adapter SDK, source-checkout imports, aliases, and internal versus public modules. |
| `ref-execution-model` | Execution and concurrency model | Single-device sequencing, fixture scopes, Playwright runner configuration, timeouts, retries, and teardown. |
| `ref-result-contracts` | Results, errors, and utility contracts | Action/router results, failure propagation, assertions, error classes, formatting, and shared utilities. |
| `ref-architecture-decisions` | Architecture decisions and constraints | Eval-channel seam and authorized dedicated-device requirements. |

### R02. Configuration

| Topic ID | Page | Scope |
|---|---|---|
| `ref-fixture-config` | Local fixture configuration | Resolution, precedence, placeholder rejection, required values by scenario, and errors. |
| `ref-config-sections` | Fixture configuration sections | Organization/app, resource/user, statuses, target record, journey mutation options, and specialist-control prerequisites. |
| `ref-environment` | Environment variables | Complete source-derived variable catalog, consumers, accepted values, defaults, precedence, sensitivity, and scenario applicability. |
| `ref-runner-config` | Playwright configuration | Spec discovery, workers, timeouts, reporters, outputs, and deliberate differences from browser-launched projects. |
| `ref-local-files` | Local files and secrets | Ignored configuration, customer adapter registration, authentication state, artifacts, and distribution exclusions. |

### R03. Test fixtures, assertions, and execution policy

| Topic ID | Page | Scope |
|---|---|---|
| `ref-test-fixtures` | Shared Playwright fixtures | `device`, `fsm`, `fsmCleanup`, fixture scopes, setup/teardown ordering, and metadata attachment. |
| `ref-fixture-options` | Fixture options | Metadata, tracing/snapshots, console capture, telemetry capture, and UI policy options. |
| `ref-steps` | Guarded steps and expected modals | `fsmStep`, `fsmModal`, step evidence, expected-dialog scopes, and transport/modal failure handling. |
| `ref-assertions` | Assertions and read-only oracles | UI assertions, result assertions, independent readback, waits/polling, and prohibited action substitutes. |
| `ref-ui-policy` | UI policy and lifecycle prompts | Notification modes/types, script-error behavior, expected errors, startup/refresh prompts, and monitor lifecycle. |
| `ref-cleanup` | Cleanup and state restoration | Cleanup registration, timeouts/errors, dirty forms, device/network restoration, and interrupted-run obligations. |

### R04. Runtime and dynamic app model

| Topic ID | Page | Scope |
|---|---|---|
| `ref-runtime` | `FsmTestkit` runtime | Runtime bindings, capabilities, router registration/lookup, metadata loading, and page replacement. |
| `ref-dynamic-model` | Tables and records | `DynamicAppModel`, `DynamicTable`, `DynamicRecord`, logical-name proxies, and metadata dependencies. |
| `ref-form-api` | Form facade | `FsmForm`, form context, state, and handler delegation. |
| `ref-field-api` | Field and control facades | `FsmField`, `FsmControls`, field lookup/access, and delegation to routed handlers. |
| `ref-booking-page` | Booking page facade | `FsmBookingPage`, eval-channel dependency, supported operations, and lower-level versus preferred test authoring. |
| `ref-human-interaction` | Human-interaction helpers | Rendered interaction primitives, scoping, touch/click behavior, and test-boundary rules. |

### R05. Record and related navigation

| Topic ID | Page | Scope |
|---|---|---|
| `ref-record-navigation` | Record navigation | Navigator construction/registration, targets, results, rendered list/lookup routes, and context waits. |
| `ref-navigation-discovery` | Navigation discovery and readback | Candidate selection, lookup identities, openable/offline records, and unsupported-route diagnostics. |
| `ref-related` | Related records and menus | Related router/surfaces, menu choices, selection, and navigation outcomes. |

### R06. Form fields and control routing

| Topic ID | Page | Scope |
|---|---|---|
| `ref-control-routing` | Field routing and handler registry | Attribute/control/DOM identity, matching precedence, built-in registration, capabilities, and missing-handler results. |
| `ref-field-base` | Field handler base contract | Root scoping, standard read/set/clear behavior, readback, enabled/disabled states, waits, and return values. |
| `ref-field-text` | Text controls | Text handler methods, input/blur behavior, validation, and assertions. |
| `ref-field-memo` | Memo controls | Multiline input behavior and differences from text controls. |
| `ref-field-number` | Number controls | Numeric values, formatting, validation, and readback. |
| `ref-field-money` | Money controls | Currency input, display/value distinctions, and validation. |
| `ref-field-boolean` | Boolean controls | State reading, toggling/setting, and assertions. |
| `ref-field-datetime` | Date and time controls | Date/time surfaces, values, localization, and picker behavior. |
| `ref-field-duration` | Duration controls | Minutes/display formatting, focus/edit behavior, and readback. |
| `ref-field-choice` | Choice controls | Option discovery, selection, values/labels, and assertions. |
| `ref-field-multiselect` | Multi-select controls | Selection sets, options, clearing, and readback. |
| `ref-field-lookup-standard` | Standard lookups | Rendered search/selection, clearing, identity, and navigation limitations. |
| `ref-field-lookup-custom` | LookupControl | Routed lookup-specific behavior and diagnostics. |
| `ref-field-lookup-drawer` | Drawer lookups | Drawer search/selection, overlays, cleanup, and localization limitations. |
| `ref-control-coverage` | Built-in control coverage | Control/field coverage catalogs, capability probes, safe fixture selection, and unimplemented-control boundaries. |

### R07. Lists, grids, calendars, and datasets

| Topic ID | Page | Scope |
|---|---|---|
| `ref-list-routing` | List routing and renderer selection | Surface discovery, list registry, renderer selection/switching, and route results. |
| `ref-list-agenda` | Agenda control | Row discovery/selection, dates/views, navigation, and assertions. |
| `ref-list-calendar` | Booking calendar control | Calendar surface, visible bookings, supported interactions, and limits. |
| `ref-list-powerapps-grid` | Power Apps grid | Rows, selection, quick find, sorting, menus, creation, and rendered create-form handling. |
| `ref-list-readonly-grid` | Read-only grid | Supported read/navigation operations and unsupported mutations. |
| `ref-datasets` | Dataset routing and access | Dataset registry/router, lookup by control ID, lazy access, root scoping, and handler results. |

### R08. Rendered application commands

| Topic ID | Page | Scope |
|---|---|---|
| `ref-command-routing` | Command routing and discovery | Command surfaces, registry, matching, target inventories, availability, and failures. |
| `ref-command-form` | Form command bar | Complete implemented form-command contract, command prerequisites, effects, and confirmation/recovery. |
| `ref-command-list` | List command bar | Complete implemented list-command contract, target view, availability, and effects. |
| `ref-command-selected` | Selected-row command bar | Selection-dependent commands, supported targets, data impact, and cleanup. |

### R09. Application chrome

| Topic ID | Page | Scope |
|---|---|---|
| `ref-chrome-routing` | App chrome routing | Surface discovery, capabilities, registry, and visible-action helpers. |
| `ref-chrome-header` | App header | Header actions and context. |
| `ref-chrome-navigation` | Navigation drawer | Drawer handling, destinations, and context recovery. |
| `ref-chrome-sitemap` | Sitemap and dispatch | Sitemap handlers, destination selection, dispatch, and context recovery. |
| `ref-chrome-search` | Global search | Search surface, queries, results, and navigation. |
| `ref-chrome-quick-create` | Quick create | Supported creation surfaces, required data, cancellation, and mutation safeguards. |

### R10. Form components

| Topic ID | Page | Scope |
|---|---|---|
| `ref-form-components` | Form-component routing | Component discovery, surface types, registry, routing, and root scoping. |
| `ref-form-component-child` | Child form component | Child handler contract and supported field/form operations. |
| `ref-form-component-list` | List form component | List handler contract, row selection, and nested navigation. |

### R11. Dialogs, notifications, and native surfaces

| Topic ID | Page | Scope |
|---|---|---|
| `ref-dialogs` | Dialog routing and facades | WebView/native routes, `FsmDialog`, available actions, classifications, and bounded evidence. |
| `ref-dialog-native` | Android dialogs and native controls | Android adapter, native action contracts, UI hierarchy parsing, and permission/modal boundaries. |
| `ref-dialog-progress` | Progress and script-error dialogs | Progress handling, script-error capture, failure behavior, and persistent incident records. |
| `ref-dialog-dirty-form` | Unsaved changes and leave-page prompts | Expect/discard helpers, multi-stage prompts, navigation/reload handling, and unexpected-dialog failures. |
| `ref-notifications` | Notification controller | Matching, waiting, preserving/dismissing, fixture UI-policy interaction, and evidence. |
| `ref-notifications-push` | Push notifications | Android push adapter, payload/record parsing, identity matching, and action isolation. |
| `ref-document-picker` | Android document picker | File selection, visible native interaction, returned state, and cleanup. |

### R12. Field Service capabilities

| Topic ID | Page | Scope |
|---|---|---|
| `ref-booking-lifecycle` | Booking statuses and lifecycle | Status resolution, transitions, prerequisites, mutation gates, and server confirmation. |
| `ref-booking-journey` | Booking journey handler | Supported workflow actions, offline behavior, dependencies, and restoration. |
| `ref-work-order` | Work-order execution | Supported execution actions, related data, notes/files, and business-data effects. |
| `ref-service-tasks` | Service task controls | State/readback and visible completion actions. |
| `ref-services` | Service controls | Usage and expanded-details duration actions, results, and persistence. |
| `ref-products` | Product controls | Usage, quantity controls, results, and persistence. |
| `ref-address` | Address input control | Probes, readback, rendered input, suggestions, pencil dialog, and limits. |
| `ref-map` | Map control | Implemented probes/readback, required coordinate fixtures, and unsupported interaction boundaries. |
| `ref-not-to-exceed` | Not-to-exceed control | Implemented probes/readback, required limits/fixtures, and unsupported interaction boundaries. |
| `ref-inspection-survey` | Inspection survey controls | Questions/types, pages, state, validation, visibility/logic, layout, and localization. |
| `ref-inspection-workflow` | Inspection workflow and readback | Open/answer operations, response parsing/comparison, waits, and server-side confirmation. |
| `ref-specialist-controls` | Specialist rows and forms | Service-tab discovery, row/new/open actions, create/save helpers, scoped fixtures, and refresh. |
| `ref-time-entry` | Time entry scenarios | Existing scenario surfaces, prerequisites, mutations, and distinction from reusable framework handlers. |
| `ref-time-off` | Time-off request scenarios | Existing scenario surfaces, prerequisites, mutations, and distinction from reusable framework handlers. |

### R13. Offline data and synchronization

| Topic ID | Page | Scope |
|---|---|---|
| `ref-sync-routing` | Sync routing and handlers | Registered handlers, surfaces, route results, and contract. |
| `ref-connectivity-status` | Connectivity and client modes | Status classification, connected/error/refreshing states, client online mode, and meaning of each signal. |
| `ref-hydration` | Offline record availability | Hydration/read-only oracles, openable records, and why network/sync labels are insufficient. |
| `ref-sync-actions` | Sync triggers and readiness | Initial/grid/background/upsync distinctions, supported triggers, notifications/overlays, idle/readiness waits, and limits. |
| `ref-offline-transitions` | Disconnect, reconnect, and page replacement | Transition sequence, SPA reload, reacquisition, pending edits, and restoration obligations. |
| `ref-offline-relaunch` | Offline relaunch and persistence | Supported lifecycle scenarios, local data confirmation, and recovery constraints. |

### R14. Network conditions and transfer measurement

| Topic ID | Page | Scope |
|---|---|---|
| `ref-network-controller` | Network controller | Conditions, normalization, apply/restore contracts, and adapter selection. |
| `ref-network-android` | Android connectivity adapter | Radio/network controls, OS permissions, effects on the device, and restoration. |
| `ref-network-webview` | WebView/CDP network adapter | Emulation contract, scope, limitations, and differences from real radio disconnection. |
| `ref-network-profiles` | Network profiles and drop patterns | Latency/bandwidth profiles, micro-drops, optional external shaping, and applicability. |
| `ref-network-traffic` | Network traffic and byte attribution | Measurement brackets, netstats parsing/diffs, sync attribution, and measurement limits. |

### R15. Devices, transports, and application lifecycle

| Topic ID | Page | Scope |
|---|---|---|
| `ref-device-adapters` | Device adapter contracts | Base capabilities/status, factory, platform selection, Android implementation, and unsupported platforms. |
| `ref-device-android` | Android preparation and operations | Serial/ADB/package/activity selection, foregrounding, stay-awake, screenshots, and cleanup effects. |
| `ref-connect` | Dynamics 365 Field Service Mobile WebView attachment | Socket discovery, forwarding, connectability probes, Playwright attachment, and failure diagnostics. |
| `ref-cdp` | Raw CDP client | Attachment, evaluation, profiles, connection lifecycle, and advanced/fallback boundaries. |
| `ref-eval-channels` | Eval-channel implementations | Shared contract, Playwright and raw-CDP implementations, parity, and supported uses. |
| `ref-presentation` | Presentation context | Device/client form factors, normalization, runtime detection, and layout assertions. |
| `ref-app-lifecycle` | App lifecycle controller | Launch/restart/reload, deep links, foreground assertions, prompt handling, and runtime rebinding. |
| `ref-legacy-webview` | Optional legacy WebView/Appium path | Dependencies, retained APIs, applicability, and separation from the supported Playwright/CDP first run. |

### R16. Custom PCF adapters and extension SDK

| Topic ID | Page | Scope |
|---|---|---|
| `ref-pcf-overview` | Custom PCF test support | Deployed in-app controls, adapter versus PCF implementation, supported extension surface, and ownership. |
| `ref-pcf-field-sdk` | Field adapter SDK | Adapter definition, field root/context, base handlers, standard/custom methods, results, and assertions. |
| `ref-pcf-dataset-sdk` | Dataset adapter SDK | Dataset definition/root/context, base handler, row/selection/filter/sort/page/open contracts, and custom methods. |
| `ref-pcf-registration` | Adapter matching and registration | Namespace/constructor identity, optional constraints, loading/normalization, precedence, and reacquisition. |
| `ref-pcf-scaffold` | Adapter scaffolding and catalog discovery | Identity/catalog input, templates, generated files, registration updates, conflicts, and unsupported control shapes. |
| `ref-pcf-acceptance` | Custom-control acceptance | Focused capabilities, enabled/disabled/validation states, offline/save/readback, layout coverage, and cleanup. |
| `ref-extension-diagnostics` | Missing and incompatible handlers | Diagnostic contracts, no silent generic fallback, ambiguous metadata, selector scope, and unsupported methods. |

### R17. Dataverse, test data, and environment changes

| Topic ID | Page | Scope |
|---|---|---|
| `ref-dataverse-auth` | Dataverse authentication and requests | Supported token providers/request helpers, permissions, errors, environment scoping, and secret handling. |
| `ref-dataverse-oracles` | Dataverse readback | Booking/status/mileage/product/related-record queries and waits, identity/URL normalization, and OData escaping. |
| `ref-data-arrangement` | Booking and inspection arrangement | Created records, assignment dependencies, fixture selection, ownership, retries, and deletion/cleanup. |
| `ref-inspection-templates` | Inspection template fixtures | Definitions, encoding/decoding, versions/states, template variants, and creation/publishing effects. |
| `ref-data-seeds` | Seed and preparation tools | Upsync seed, inspection tools, required configuration, idempotency/cleanup evidence, and data-mutation warnings. |
| `ref-user-language` | User-language changes | Language context, changes, localization scenarios, privileges, and restoration. |

### R18. Evidence, artifacts, and reporting

| Topic ID | Page | Scope |
|---|---|---|
| `ref-run-folders` | Run folders and manifests | Naming/layout, paths, lifecycle/finalization, run discovery, search, retention, and deletion selection. |
| `ref-capture` | Capture sessions and reporting helpers | Screenshots, recordings/logs where available, snapshots, JSON attachments, and capture lifecycle. |
| `ref-reproduction-steps` | Reproduction-step model | Ordered steps, active/failing action, source locations, expected modal scope, and completion state. |
| `ref-system-errors` | Persistent incident evidence | Script/modal/transport incident records, screenshots/window state/logcat, attachment failures, and privacy. |
| `ref-evidence-model` | Normalized evidence model | Facts, summary, insights, schema/version contracts, findings, and missing optional coverage. |
| `ref-console-capture` | WebView console capture | Opt-in behavior, bounds/sanitization, errors, page reacquisition, and output format. |
| `ref-bundles` | Evidence bundles | Selection/copy rules, manifests, included/excluded artifacts, errors, and anonymization limitations. |
| `ref-storyboards` | Storyboard reports and demos | Rendering, inputs/outputs, retained standalone workflows, and separation from normalized test insights. |

### R19. Performance, resources, and telemetry

| Topic ID | Page | Scope |
|---|---|---|
| `ref-device-resources` | Device-resource snapshots | CPU, memory, processes/system context, parsers/diffs, summaries, and attribution limits. |
| `ref-battery` | Battery measurements | Sampling, batterystats/current, attribution, reset/unplug/restore effects, and measurement/validation caveats. |
| `ref-action-timing` | Action timing and markers | Step timings, load/save/navigation measurements, marker extraction, and comparison limits. |
| `ref-fsm-telemetry` | Optional customer telemetry | Listener availability, offline capture, recorder lifecycle/markers, unsupported internal API, and non-fatal missing coverage. |
| `ref-app-insights` | Application Insights integration | Query/table support, permissions, headers/envelopes, KQL generation, results, and customer-owned data. |
| `ref-telemetry-correlation` | Telemetry correlation | Request/upsync/marker correlation, dimensions, summaries, missing links, and confidence. |
| `ref-upsync-experiment` | Upsync impact experiment | Runner/presets, modes/conditions/repetitions, output schema, thresholds, enforced failures, and insufficient-data outcomes. |

### R20. Metadata and capability discovery

| Topic ID | Page | Scope |
|---|---|---|
| `ref-metadata` | App metadata catalog | Load/cache/binding, normalized manifest/logical names, tables/forms/fields, and runtime discovery. |
| `ref-mobile-catalog` | Mobile control catalog | Configured/deployed identities, catalog enrichment, coverage/gap reports, and adapter discovery inputs. |
| `ref-capability-discovery` | Control and command discovery | Capability probes, command inventories, representative controls, overlay cleanup, and safe discovery boundaries. |
| `ref-app-inventory` | Model-driven app inventory | App resolution, components, forms/views, inventory summaries, and selected-app scoping. |
| `ref-dependency-graph` | App dependency graphs | Construction, summaries, usage signals, limitations, and relationship to experimental profile analysis. |

### R21. Experimental offline-profile tooling

All topics in this group must visibly state **experimental; outside the supported
first-run path**. These are references to existing source, not a commitment to
complete M9 or perform live profile experiments for this release.

| Topic ID | Page | Scope |
|---|---|---|
| `ref-profile-inventory` | Offline-profile inventory and assignment | Profile/user discovery, permissions, current assignment, mutation-capable helpers, and dedicated-identity safeguards. |
| `ref-profile-analysis` | Profile analysis and recommendations | Inventory, usage signals, FetchXML analysis, volume measurements, confidence, and non-definitive recommendations. |
| `ref-profile-candidates` | Solution copies and candidate preparation | Clone/control/candidate boundaries, mutations, verification, cleanup, and publishing/import limitations. |
| `ref-profile-modes` | Execution modes and workflow plans | Analyze/report, focused benchmark, full validation, required inputs, and authorization boundaries. |
| `ref-profile-benchmarks` | Profile benchmark drivers | Normalized controls, one-change candidates, sync types, repetitions, device hooks, and measurement comparability. |
| `ref-profile-decisions` | Benchmark decisions and reports | Thresholds, evidence sufficiency, decisions, dry-run fixtures versus real evidence, and report outputs. |
| `ref-profile-commands` | Experimental profile commands | Advisor/candidate/workflow and report-generation tools, options, effects, outputs, and known limitations. |

### R22. CLI and tool reference

Each npm script and tool gets its own lookup entry under the appropriate page,
with exact syntax/options, prerequisites, outputs, exit behavior, side effects,
and support status. A command-family page is not permission to omit individual
entries. Rendered application commands are covered separately in R08.

| Topic ID | Page | Scope |
|---|---|---|
| `ref-cli-readiness` | Readiness and sync commands | `preflight:*`, `sync:*`, prerequisites, effects, and blocked/failure outcomes. |
| `ref-cli-tests` | Test execution and discovery | `test`, `test:*`, focused milestone/control scripts, Playwright arguments, and mutation-capable versus first-run scenarios. |
| `ref-cli-checks` | Checks and release gates | `check:*`, `release:*`, no-device versus connected execution, command chains, and evidence requirements. |
| `ref-cli-pcf` | PCF adapter command | `pcf:adapter:create`, arguments, templates, file creation/registration, and overwrite/ambiguity handling. |
| `ref-cli-evidence` | Evidence and run-management commands | `evidence:bundle`, `runs`, selection/filtering/deletion, outputs, and privacy. |
| `ref-cli-upsync` | Upsync runner command | Presets/options, Playwright passthrough, environment mapping, thresholds, and output selection. |
| `ref-cli-data` | Seed and arrangement commands | `seed:*`, preparation tools, required environment/configuration, mutation ownership, and teardown. |
| `ref-cli-discovery` | Metadata and debugging tools | `test:metadata`, metadata-sync capture, `debug:*`, inputs/outputs, app effects, and diagnostic limitations. |
| `ref-cli-demos` | Primitive and storyboard demos | Every `demo:*` entry, prerequisites/effects, advanced/legacy/experimental classification, and outputs. |
| `ref-cli-profiles` | Experimental profile and report tools | `profile:*`, profile document generation, parameters, and cross-links to R21. |

### R23. Framework development and maintenance

| Topic ID | Page | Scope |
|---|---|---|
| `ref-repository` | Repository layout | Library, tests/fixtures, demos, seed helpers, tools, configuration, docs, and generated/private directories. |
| `ref-add-handler` | Add or change a handler/router | Base contracts, registries, matching, public exports, evidence, and focused regression tests. |
| `ref-test-boundaries` | Architecture and test-boundary rules | Allowed imports/actions, UI versus oracle distinctions, helper placement, and enforced checks. |
| `ref-unit-tests` | Unit and syntax checks | Node/Python test conventions, explicit package-script wiring, architecture checks, and isolated compatibility tests. |
| `ref-device-acceptance` | Connected acceptance tests | Dedicated-device setup, fixture requirements, focused selection, specialist closeout, evidence, and restoration. |
| `ref-dependencies` | Dependency and compatibility maintenance | Supported engines, lockfile, audit/attribution, scoped overrides, optional legacy dependencies, and upgrade checks. |
| `ref-release-process` | CI and release validation | Clean checkout, no-device/connected gates, docs/example coverage, support routes, publication approval, and immutable versions. |
| `ref-documentation` | Handbook and agent-reference maintenance | Canonical sources, stable topic IDs, coverage reconciliation, examples, UX checks, and host/skill packaging decisions. |

### R24. Diagnostics, compatibility, and unavailable capabilities

| Topic ID | Page | Scope |
|---|---|---|
| `ref-errors-setup` | Setup and transport diagnostics | Missing/unauthorized/ambiguous device, app/debugging/socket/attach failures, and configuration errors. |
| `ref-errors-runtime` | Runtime and routing diagnostics | Missing/ambiguous controls, unsupported handlers/methods, changed WebViews, blocking dialogs, and script errors. |
| `ref-errors-data-sync` | Data and sync diagnostics | Missing offline records, assignment/profile constraints, timeouts, server-readback failures, and incomplete restoration. |
| `ref-compatibility` | Compatibility and known limitations | Platform/app/WebView versions, localization/layout, corporate policies, optional tools, and validation evidence. |
| `ref-unavailable` | Planned and unsupported surfaces | Unavailable commands, unsupported platforms/control actions, and working command/API boundaries. |

## Part III: shared indexes and glossary

| Topic ID | Index | Contents |
|---|---|---|
| `index-capabilities` | Capability and support matrix | Every inventoried capability, status, prerequisites, reference, examples, and separate validation evidence. |
| `index-api` | API and symbol index | Every public export/alias from the library and adapter SDK, with methods/options under its owning reference contract. |
| `index-commands` | Command index | Every npm script, CLI tool and option, plus a separate rendered-app-command catalog. |
| `index-config` | Configuration and environment index | Fixture keys, fixture options, environment variables, precedence/defaults, consumers, and sensitivity. |
| `index-controls` | Control and handler index | Built-in/custom field, list, dataset, command, chrome, dialog, component, and sync handler coverage. |
| `index-artifacts` | Evidence and schema index | Artifact filenames, schemas/versions, producers, interpretation, optional coverage, and privacy. |
| `index-recipes` | Samples and recipes | Minimal examples and focused journeys by task, with prerequisites, effects, cleanup, and validation status. |
| `index-errors` | Diagnostic index | Recognizable errors/symptoms, source/contract, likely checks, safe stop/recovery, and related journeys. |
| `glossary` | Glossary | Acronyms and domain/framework terms, contextual definitions, and links to technical contracts. |

## Source coverage and ownership

The generated [source-ownership matrix](user-manual.html#catalog-source-coverage)
and `manual-catalog.json` enforce developer-reference ownership for every
library implementation file and public export. Canonical Markdown under
`docs\manual` is shared by the HTML handbook and optional coding assistants.
Static source ownership does not establish device compatibility.
