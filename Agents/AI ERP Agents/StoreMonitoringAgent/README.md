# Store Monitoring Agent(SMA)

An AI agent for monitoring Windows-based Point-of-Sale (POS) devices, built with Azure Arc, Azure Monitor Agent (AMA), and Microsoft Copilot Studio.

> **V3 Preview:** Store Monitoring Agent V3 is in preview, not generally available. It uses the new Copilot Studio experience with the GitHub Copilot harness. Features, model access, and rendering depend on the target Copilot Studio environment and host.

## Introduction

The **D365 Commerce Store Monitoring Agent** is a Microsoft Copilot Studio agent that provides a natural language interface for monitoring Windows-based Point-of-Sale (POS) devices in Dynamics 365 Commerce retail environments.

The solution connects POS devices to Azure via **Azure Arc** and **Azure Monitor Agent (AMA)**, collecting Windows event logs, performance counters, heartbeat signals, and offline database metrics into **Azure Log Analytics**. The Copilot Studio agent queries this data using **KQL (Kusto Query Language)** through an agent workflow using the configured **Azure Monitor Logs** connection. Grant the account signed in to that connection **Log Analytics Reader** at workspace scope, unless it already has sufficient query access.

### Capabilities

| Category                         | Description                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Device availability**          | List online and offline devices, inspect heartbeat-based network availability, status history and outage summaries, calculate uptime and downtime, and identify flapping devices |
| **Application diagnostics**      | Analyze Store Commerce errors by device or Event ID, parse diagnostic context, view trends, and explain known RetailLogger events   |
| **Cross-device error investigation** | Find an Event ID or error text across devices and identify recurring application-error patterns by Event ID, source, and level, including hourly pattern timelines |
| **Hardware station diagnostics** | Review hardware station errors, counts, details, and trends for individual devices or the full estate                               |
| **Hardware request timing** | Inspect successful and failed request durations and guarded start/completion timing from Events 40448-40450, with separate outcome statistics |
| **Offline CRT timing**      | Inspect successful and failed offline CRT elapsed time (40103-40105), native broker intervals, and guarded bridge/completion-log gaps without attributing them to CPU, SQL, or network |
| **Native CRT diagnostics** | Inspect explicit slow-handler warnings (1017), SQL/stored-procedure execution and connection opening (1804/1809), and enumeration initialization (2811), separate from database size/index health |
| **Extension diagnostics** | Inspect loading categories and warnings, package versions and region exclusions, custom-trigger execution/registration, and uniquely correlated extension runtime requests |
| **Retail Server diagnostics**    | Analyze errors and counts by device or request URL, successful/failed request timing (40102 versus 40101/40163), top slow APIs, individual slow requests, and performance trends; 40163 can be an expected workflow failure |
| **Checkout-service timing** | Inspect successful Carts/Checkout API evidence and request timing; these records are not a complete count of all completed transactions |
| **Logon duration**          | Inspect Event 47167 elapsed milliseconds, success/failure/unknown outcomes, AAD flag, connection status, and error code without conflating logon timing with application startup |
| **Performance and telemetry**    | Review POS device CPU, available memory, performance pressure, telemetry freshness, and Store Commerce event-log sink health        |
| **Offline database health**      | Inspect SQL offline database size, table and index metrics, health details, and trends                                              |
| **Offline switching**       | Detect actual switches and performance-rule decisions; show application connectivity, monitor readiness, and observed mode separately. Heartbeat-based device/network checks are unchanged |
| **Application startup**     | Inspect launch/initialization durations, guarded startup-stage intervals, failures, incomplete stages, and independent timing coverage (51150-51162, 51167-51168) |
| **HTTP retries**            | Inspect actual retries (54023), their recorded elapsed time, status and retries remaining, plus separate stale-upload abort warnings (54022). Diagnostic event 54021 and retry-skipped events 54024/54025 are excluded |
| **Operational diagnostics**      | Review completed POS operations, login failures, and card-payment failures                                                          |
| **Process mining**          | Inspect distinct recorded operations, ordered process paths, and session summaries to understand observed POS workflows             |
| **Offline synchronization failures** | Distinguish offline transaction posting, sync-record retrieval, upload configuration, failed-upload status updates, and post-sync operation failures |
| **Fiscal registration failures** | Inspect initialization, document generation, registration process-line, overall-process, and pending-registration failures with supplied correlation metadata |
| **Device activation diagnosis** | Review activation start/end/status/failure evidence separately from expected-before-sync and continue-activation warnings; do not infer final success from an end event |
| **Receipt delivery failures** | Separate print-dialog, gift/card receipt, email sending, and email/emailed-receipt retrieval failures without assuming a physical printer fault or failed sale |
| **Fleet analysis and reports**   | Rank unhealthy devices, compare devices, detect anomalies and regressions, and generate device/fleet health or POS performance reports |
| **Alerts**                       | Investigate device-offline, database-size, and Retail Server performance alerts and deliver findings for operator review            |
| **Conversation utilities**       | Discover and select devices, configure preset or custom query time ranges, and explain missing or stale data                        |

The former fraud-risk skill has been removed locally. Its complete source, queries and historical prompts are preserved in the [Archived Risky Operations Skill](docs/pos-fraud-risk-indicator-logic.md); it is not an installed capability.

### Key Design Points

- **Conversational + focused**: Strictly scoped to POS/Store Commerce diagnostics — declines off-topic questions
- **KQL-backed**: All queries run against Log Analytics via a `RunLogAnalyticsWQueryV3` workflow. The agent stores fixed fenced KQL blocks directly in each owning skill's instructions, changing only declared validated placeholders.
- **Instruction ownership**: Global instructions define universal query, evidence, no-data/failure, and delivery safeguards. Skills retain capability-specific routing, substitutions, preflight checks, evidence limits, and output contracts rather than repeating the global rules.
- **AI disclosure**: Always ends responses with a summary noting content is AI-generated
- **Alert investigation**: Supports alert-driven diagnostic investigation and notification for operator review
- **No automatic mitigation**: The solution does not automatically run remediation or device-changing actions
- **performance reports**: Include twelve sections covering resources, slow APIs, checkout timing, offline switching, Hardware Station request duration, application launch/initialization, HTTP retries, offline CRT request duration, three separate supporting failure counts, and telemetry coverage. Slow APIs and offline CRT retain top 50 groups by maximum recorded duration across the report scope. Launch/initialization, HTTP retries and offline CRT show duration/percentile summaries only in chat and HTML, without individual events; standalone diagnostics remain detailed. Standalone Retail Server API performance remains available but is not a report section. Timing sections preserve average/P50/P75/P95/maximum and unavailable measurements; chat is the default and HTML is opt-in.
- **device-validation reuse**: Memory retains device selection, not reusable validation proof. Validate each required device once per monitoring request and share the request-local result across report sections. New requests and device changes require fresh validation; fleet reports do not validate the remembered device. Validation establishes recent device existence, not online status or health. Validate actual call counts after Apply; this is an instruction contract, not a runtime cache.
- **health reports**: Single-device reports contain ten sections and fleet reports twelve. Both exclude POS Device Online Status History from chat and HTML, including navigation and placeholders. Current-status snapshots and fleet offline-history/timeline sections remain available.
- **opt-in charts**: Explicit chart/graph requests are supported across diagnostics and reports with suitable returned numeric data, including `create the top 10 as a chart`. Chart selections reuse validated evidence without changing KQL or default complete results. Slow-API charts use maximum recorded ms by default; Retail Server performance retains average elapsed ms. Use native charts or actual self-contained HTML chart artifacts when supported, otherwise an honestly labeled text bar chart. Missing measurements remain unavailable and partial evidence stays qualified; report sections and owner field exclusions remain intact.
- **paired queries**: The agent's query workflow accepts an optional second approved query and runs two independent Azure Monitor actions concurrently. Reports, anomaly detection, error regressions and explicit combined device comparisons use paired calls with separately identified JSON outcomes. Twelve-section fleet health and performance reports use six evidence calls, ten-section device health reports five, and six-section anomaly analysis three, plus required device validation. Preserve all sections and successful siblings after failures. See the [parallel-query validation and rollout guide](docs/store-monitoring-agent-v3-testing.md#parallel-query-workflow-and-agent-rollout).
- **skill-owned result delivery**: One generic HTML-table-to-Markdown formatter prepares display-ready `response`; each query skill's `Result layout` and delivery instructions own its structure, displayed fields, summaries, message presentation and ordering. Shared layouts are fallbacks only; evidence accuracy and truthful outcomes remain mandatory, without JSON parsing or opaque-value decoding. Without a skill-specific instruction, preserve all rows, fields, values and order. Separate `query1Status`/`query2Status` outputs distinguish complete, empty, partial and failed outcomes. Internal `data` retains ordered typed JSON rows for context/coverage validation and explicit reports/artifacts. The default application-error owner keeps its natural message-summary layout without extraction or raw dumps and its 1,000-character preview limit. Query/evidence contracts are unchanged. See the [query-output validation and rollout guide](docs/store-monitoring-agent-v3-testing.md#workflow-rendered-markdown-and-internal-json).
- **advanced diagnostics**: Extension loading, custom triggers, extension runtime requests, native CRT slow handlers, and offline SQL execution are five standalone skills, not additional performance-report sections. Enable the targeted informational event collection described in the setup guides; missing telemetry is not proof of no activity. Local event-schema/contract tests do not replace live KQL and fresh-conversation validation after Apply. Apply uploads each skill bundle as one component; Publish makes the updated version available.
- **logon and failed-request timing**: Logon duration is also standalone. Existing API and Hardware Station report sections include failed-request timing separately from successful measurements; their expansion does not add report sections. New logon and failure-message parsers are catalog-backed and require live source/KQL validation after Apply.
- **operational failure diagnostics**: Offline synchronization failures, fiscal registration failures, device activation, and receipt delivery failures are standalone skills, not new performance-report sections. Their catalog-backed parsers preserve missing/ambiguous evidence and safe metadata without exposing raw transaction, fiscal document, activation error, receipt, or recipient-email bodies. Source event counts are not unique failures, transactions, fiscal registrations, activation attempts, or failed receipts; validate real telemetry and KQL after Apply.

## Solution Components

### 1. Device Onboarding

- **Azure Arc Onboarding**: Connect Windows 10/11 and Server devices using portal-generated scripts.
- **AzCM Agent**: Registers devices as Arc-enabled resources
- **Azure Monitor Agent (AMA)**: Collects configured telemetry from each Arc-enabled POS device

### 2. Governance at Scale

- **Azure Policy**: Automatically deploys AMA to Arc-enabled devices in the policy assignment scope
- **DCR association**: Manually associate each device with its intended DCR in the Azure portal, including newly onboarded devices; the Quick Start's AMA installation policy does not create these associations
- **Compliance**: Ensures new and existing devices stay compliant

### 3. Data Collection

- **Data Collection Rules (DCR)**: Define what data to collect and route to Log Analytics
  - **Windows Event Logs**: Application logs with custom XPath filters for Store Commerce-specific events
  - **Performance Counters**: CPU (`% Processor Time`) and memory (`Available Bytes`) sampled at a configurable interval
  - **Heartbeat**: Azure Monitor Agent (AMA) heartbeat records in Log Analytics used to detect device online/offline status
  - **Custom Event Log entries**: Offline SQL database metrics written to the Windows Event Log by the `DatabaseMetricsService` (Event ID 3000)
  - **EventLog Sink Configuration**: The `EventLogSinkConfigService` monitors the Store Commerce `config.json` to ensure the `WebViewEventLogSink` is configured with `EventLevel` set to Informational, so that Store Commerce diagnostic events are written to the Windows Event Log for AMA collection

### 4. Query & Insights

- **Copilot Studio Agent**: Natural language interface with monitoring, diagnostics, comparison, anomaly detection, triage, and reporting capabilities implemented through skills and workflows in V3's GitHub Copilot harness; older standard-harness packages use topics
- **RunLogAnalyticsWQueryV3 Agent Flow**: Executes KQL against Log Analytics using the configured Azure Monitor Logs connection
- **[KQL Query Library](kql-queries/)**: Reusable queries for device availability, errors, performance, database health, telemetry freshness, trends, and reports, including standalone exports for the expanded startup, CRT, retry, offline, extension, activation, fiscal, receipt, logon, and Hardware Station diagnostics
- **Log Analytics Workspace**: Stores collected events, performance counters, and heartbeat data and provides the KQL query engine

### 5. Optional Alerting

- **Azure Monitor Scheduled Query Alerts**: Evaluate Log Analytics telemetry for conditions such as device availability, database growth, and Retail Server performance
- **Alert Investigation Skills and Workflows**: Gather diagnostic evidence and summarize findings for operator review in V3; older standard-harness packages use alert investigation topics
- **Notifications**: Deliver alert context and investigation findings to configured operational channels
- **Operator-Controlled Response**: Alerts do not initiate automatic mitigation or device-changing actions

### 6. Device-Side Services and Installers

- **DatabaseMetricsService**: Collects Store Commerce offline SQL database metrics and writes Event ID 3000 records for AMA ingestion
- **EventLogSinkConfigService**: Monitors Store Commerce `config.json` and keeps informational event-log telemetry enabled
- **MSI Installer Projects**: WiX-based installers and deployment scripts for both Windows services

### 7. Networking

- **Outbound HTTPS only**: All device-to-Azure traffic uses port 443
- **No inbound ports required**: Secure by design for POS environments

## Quick Start

1. **Prerequisites**
   - Azure subscription
   - Log Analytics workspace
   - Azure Arc-enabled machines
   - Copilot Studio with Agents enabled

2. **Deployment Steps**
   - See [Quick start](docs/quick-start-portal.md)

3. **Import the Agent**
   - Choose the solution package for your Copilot Studio experience from the root of this repository:
     - **V3 Preview - new Copilot Studio experience with the GitHub Copilot harness:** [D365StoreMonitoringAgentV3_1_0_0_10.zip](D365StoreMonitoringAgentV3_1_0_0_10.zip).
     - **Old Copilot Studio experience with the standard harness (not V3):** [StoreMonitoringAgent_1_0_0_32.zip](StoreMonitoringAgent_1_0_0_32.zip) with Teams connections, or [StoreMonitoringAgent_1_0_0_33_wT.zip](StoreMonitoringAgent_1_0_0_33_wT.zip) without Teams connections.
   - See [Step 7 in the Quick Start guide](docs/quick-start-portal.md#step-7-setup-copilot-studio-agent-5-minutes) for detailed import instructions.

## Documentation

| Document                                                                               | Description                                                          |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Quick Start Guide - Azure Portal](docs/quick-start-portal.md)                         | Step-by-step deployment guide using the Azure portal                 |
| [Architecture Documentation](docs/architecture.md)                                     | Solution architecture and component overview                         |
| [Multi-Agent Deployment for Store Segments](docs/multi-sma-store-segmentation.md) | Deploy isolated instances and workspaces for store segments          |
| [Device Onboarding Guide](docs/device-onboarding.md)                                   | Connect POS devices to Azure Arc and configure AMA                   |
| [Capturing Database Metrics to Log Analytics](docs/database-metrics-log-analytics.md)  | Configure offline SQL database metrics collection                    |
| [Store Commerce App Update Procedure](docs/store-commerce-update.md)                   | Procedure for updating Store Commerce on monitored devices           |
| [Model Support](docs/model-support.md)                                                 | Supported generative AI models for the Copilot Studio agent          |
| [Alert-Triggered Agent](docs/alert-triggered-agent.md)                                 | Alert-triggered investigation pattern using Azure Monitor and Teams  |
| [Autonomous / Proactive Monitoring Setup](docs/autonomous-proactive-monitoring.md)     | Configure the Recurring Store Monitoring Agent Flow                  |
| [Store Monitoring Agent Test Prompts](docs/store-monitoring-agent-test-prompts.md)     | Categorized prompts for manually testing the monitoring agent        |
| [Nontechnical Test Prompts](docs/store-monitoring-agent-nontechnical-test-prompts.md)   | Everyday-language prompts, conversational follow-ups, and informal wording |
| [Store Monitoring Agent Testing Guide](docs/store-monitoring-agent-v3-testing.md)  | Local test scripts, regression fixtures, and deployment validation    |
| [Known Limitations](docs/known-limitations.md)                                         | Current known limitations and workarounds                            |
| [Periodic Maintenance Guide](docs/periodic-maintenance.md)                             | Periodic rotation and expiration checks for secrets and certificates |
