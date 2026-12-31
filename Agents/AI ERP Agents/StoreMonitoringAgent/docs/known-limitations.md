# Known Limitations

## Network & Connectivity

- **Event delivery is deferred, not lost** — Windows Event Logs are written locally and AMA caches data on disk, so events are forwarded once connectivity is restored. However, extended outages may exceed AMA's local cache capacity, causing older buffered data to be dropped.
- **Offline detection lag** — heartbeats are sent every 60 seconds, but the offline alert rule evaluates on a 5-minute window, so up to ~5 minutes may pass before a disconnected device is flagged.

## Platform Support

- **Windows-only**
- **Browser-based Store Commerce for web is not supported** — only the installed Windows application (Store Commerce app) is monitored.
- **SQL Server-only** for database metrics

## Data Collection & Latency

- **Log Analytics ingestion delay** — query results reflect data that is typically a few minutes behind real-time.
- **Performance counters sampled once per day** by default (86,400 s) — provides a snapshot, not continuous profiling.
- **Database metrics collected every 6 hours** by default — transient issues between cycles are missed.
- **XPath event filters may miss new error types** — only explicitly configured Event IDs and providers are captured.

## Copilot Studio Agent

- **30-day device validation window** — A real device with no Heartbeat, Event, or Perf records in the last 30 days cannot pass device validation.
- **Checkout counts are not sales totals** — Successful checkout API records do not establish unique completed sales, revenue, or complete offline transaction coverage.
- **Missing data is inconclusive** — No matching records does not prove that a device is healthy or that an activity never occurred.
- **Memory is not available in every conversation context** — The agent uses per-user Memory to remember the selected POS device and monitoring time range across conversations. Memory is unavailable in Microsoft Teams channels and group chats. When Memory is unavailable, the agent uses active-conversation context only; users may need to supply the device and time range again in a new conversation. Monitoring queries remain available, but device selection and time range cannot be assumed to persist. Memory never supplies monitoring results or proves current device health.
- **Non-deterministic response generation** — the AI may produce inaccurate summaries or miss relevant details for complex or ambiguous questions.
- **Large telemetry result sets may produce a no-information response** — when the selected time range returns a large volume of telemetry data, the agent may return "No information was found that could help answer this." Restrict the time range and run the query again to reduce the number of returned records.
- **Predefined topics only** — queries outside predefined topics require custom topic authoring.
- **Single Log Analytics workspace** — cross-workspace queries are not supported.

## DatabaseMetricsService

- **Windows Integrated Authentication only** — SQL auth or Azure AD auth requires manual configuration.
- **Manual SQL permissions required** — after MSI installation, run `Grant-SqlPermissions.ps1` to create the SQL login for the Virtual Service Account (`NT SERVICE\DatabaseMetricsService`) and grant `VIEW SERVER STATE` / `VIEW DATABASE STATE`. Before uninstalling, run `Revoke-SqlPermissions.ps1` to clean up.
- **Top-10 tables and indexes only** — databases with more objects have incomplete visibility.
- **Single database per service instance** — multi-database devices need separate instances.

## Scalability & Operations

- **Azure Policy remediation takes 10–15 minutes** — newly onboarded devices are unmonitored during this window.
- **Service principal secrets expire** (default 24 months) — onboarding fails silently if not rotated.
- **No automated deployment for Copilot Studio** — the agent solution must be manually imported and configured.

## Security

- **All-or-nothing query access** — any user with agent access can query all device data; no row-level or device-level filtering is available.
