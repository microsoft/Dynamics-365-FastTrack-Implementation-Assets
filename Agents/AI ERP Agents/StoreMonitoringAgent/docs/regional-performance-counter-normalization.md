# Region-wide Performance Counter Normalization (Azure Portal)

Use this guide when applying regional or fleet-wide settings for German, French, Italian, or mixed-language Windows devices. Complete the performance-counter collection setup in the [Quick Start Guide](quick-start-portal.md#step-3-configure-data-collection-10-minutes) first.

CPU and memory agent queries expect English names. Normalize incoming `Perf` records once in the **collection DCR**, rather than translating individual agent topics or skills. Every device associated with that DCR receives the same ingestion behavior. Repeat for every collection DCR and destination used by the fleet; do not assume one regional DCR covers all stores.

## 1. Enter the actual counter names for your fleet

In the Azure portal, open **Log Analytics workspace > Logs**. Run this query, then use representative German, French, and Italian devices to identify their CPU total and available-memory counters:

```kusto
Perf
| where TimeGenerated > ago(7d)
| summarize Samples = count(), LastSeen = max(TimeGenerated) by Computer, ObjectName, CounterName, InstanceName
| order by Computer asc, ObjectName asc, CounterName asc
```

Copy the exact values, including capitalization, punctuation, and spaces. Use the Windows counter language, not store geography. Fill the following placeholders in the JSON below; do not guess translations:

| Placeholder prefix | Required user-entered values |
| --- | --- |
| `DE` (German) | `CPU_OBJECT`, `CPU_COUNTER`, `CPU_TOTAL_INSTANCE`, `MEMORY_OBJECT`, `MEMORY_BYTES_COUNTER` |
| `FR` (French) | `CPU_OBJECT`, `CPU_COUNTER`, `CPU_TOTAL_INSTANCE`, `MEMORY_OBJECT`, `MEMORY_BYTES_COUNTER` |
| `IT` (Italian) | `CPU_OBJECT`, `CPU_COUNTER`, `CPU_TOTAL_INSTANCE`, `MEMORY_OBJECT`, `MEMORY_BYTES_COUNTER` |

For example, `<DE_CPU_COUNTER>` must be replaced with the exact observed counter name, such as `Prozessorzeit (%)` **only if your records contain that value**. The memory mapping must refer to **available bytes**, not available MB, percentage used, or committed bytes. The transform does not convert units. If a counter has no rows, correct its DCR collection selector for that device language first; an ingestion transform cannot create missing samples. For additional name variants or languages, add matching clauses using their observed values.

## 2. Edit the existing DCR entirely in the Azure portal

1. Open **Monitor > Data Collection Rules** and select the collection DCR associated with the pilot devices. Record its resource ID and download its current template as a rollback copy.
2. Select **Export template > Deploy > Edit template**. Keep the existing subscription, resource group, DCR name, location, parameters, destinations, data sources, sampling interval, and associations unchanged.
3. In the DCR resource's `properties.dataFlows`, locate the flow whose `streams` contains `Microsoft-Perf` and whose destination is the intended Log Analytics workspace. If a flow also contains other streams, separate `Microsoft-Perf` into its own flow, retaining its original destinations; leave the other streams and their behavior unchanged.
4. Add the following **property** to that performance flow. This is not a replacement for the whole DCR or `dataFlows` array. If the flow already has a transformation other than `source`, preserve and review that logic and append normalization while the required columns are still present; do not overwrite existing filtering or enrichment.

```json
{
  "transformKql": "source | extend SmaCpuTotal = ((ObjectName == 'Processor Information' or ObjectName == 'Processor') and CounterName == '% Processor Time' and InstanceName == '_Total') or (ObjectName == '<DE_CPU_OBJECT>' and CounterName == '<DE_CPU_COUNTER>' and InstanceName == '<DE_CPU_TOTAL_INSTANCE>') or (ObjectName == '<FR_CPU_OBJECT>' and CounterName == '<FR_CPU_COUNTER>' and InstanceName == '<FR_CPU_TOTAL_INSTANCE>') or (ObjectName == '<IT_CPU_OBJECT>' and CounterName == '<IT_CPU_COUNTER>' and InstanceName == '<IT_CPU_TOTAL_INSTANCE>'), SmaMemoryBytes = (ObjectName == 'Memory' and CounterName == 'Available Bytes') or (ObjectName == '<DE_MEMORY_OBJECT>' and CounterName == '<DE_MEMORY_BYTES_COUNTER>') or (ObjectName == '<FR_MEMORY_OBJECT>' and CounterName == '<FR_MEMORY_BYTES_COUNTER>') or (ObjectName == '<IT_MEMORY_OBJECT>' and CounterName == '<IT_MEMORY_BYTES_COUNTER>') | extend ObjectName = iff(SmaCpuTotal, 'Processor Information', iff(SmaMemoryBytes, 'Memory', ObjectName)), CounterName = iff(SmaCpuTotal, '% Processor Time', iff(SmaMemoryBytes, 'Available Bytes', CounterName)), InstanceName = iff(SmaCpuTotal, '_Total', InstanceName) | project-away SmaCpuTotal, SmaMemoryBytes"
}
```

5. Replace **all 15 placeholders** before saving. Names appear inside single-quoted KQL strings nested in JSON: escape an apostrophe as `\\'`, a backslash as `\\\\`, and a double quote as `\"` in the JSON text. Keep the JSON valid. Search for `<DE_`, `<FR_`, and `<IT_` to confirm no placeholders remain.
6. Select **Save > Review + create > Create** to update the same DCR. Inspect deployment errors if validation fails; do not proceed with an unsuccessful deployment. Preserve the existing output stream, or use `Microsoft-Perf` when the flow requires an explicit `outputStream`.

The transform maps English `Processor` total samples as well as localized CPU totals to the agent's canonical `Processor Information` / `% Processor Time` / `_Total`. Available-memory names become `Memory` / `Available Bytes`. It preserves `CounterValue`, timestamps, device identity, units, and every unrelated row. `CounterPath` remains the original collected path for provenance. Per-core rows and unrecognized names remain unchanged; they are not silently reclassified as total CPU or available memory.

## 3. Validate a pilot, then roll out to every regional DCR

Wait for new records after the deployment and at least one configured collection interval ([Quick Start](quick-start-portal.md#step-3-configure-data-collection-10-minutes) uses 60 seconds by default), allowing additional time for ingestion. In **Logs**, replace the timestamp and device placeholders below with the deployment's UTC time and representative device names:

```kusto
let DeploymentTime = datetime(<DEPLOYMENT_UTC_TIME>);
Perf
| where TimeGenerated >= DeploymentTime
| where Computer in ("<GERMAN_DEVICE>", "<FRENCH_DEVICE>", "<ITALIAN_DEVICE>")
| extend IsCpuTotal = ObjectName == "Processor Information" and CounterName == "% Processor Time" and InstanceName == "_Total",
    IsMemoryBytes = ObjectName == "Memory" and CounterName == "Available Bytes"
| summarize CpuSamples = countif(IsCpuTotal), MemorySamples = countif(IsMemoryBytes),
    LastSeen = max(TimeGenerated) by Computer
| order by Computer asc
```

Each pilot device must appear with nonzero CPU **and** memory sample counts. An absent device, zero count, unchanged localized target name, or deployment error is a validation failure, not a healthy result. Rerun the discovery query for fresh records, check unmatched names, confirm other counter rows and numeric values are preserved, and test CPU/memory, comparison, anomaly, and health-ranking requests in the agent.

After pilot validation, repeat the same portal update for every DCR used by German, French, Italian, and mixed-language stores. Updating a shared DCR immediately affects all associated devices; use a separate pilot DCR if necessary, without adding duplicate collection associations. New devices using the normalized fleet DCR need no per-device agent-query changes.

Normalization is prospective: historical localized rows remain unchanged. Preserve existing agent filters, thresholds, and MB/GB calculations. The [standalone performance queries](../kql-queries/performance-metrics.kql) accept both historical English `Processor` rows and normalized `Processor Information` rows; make the same compatibility check for any custom queries. Do not combine missing samples with zero usage. To roll back, redeploy the saved original DCR template.

> **Important:** Future edits through the DCR's ordinary data-source wizard can remove transformations that the wizard does not support. Maintain this rule through **Export template > Deploy > Edit template**, and verify `transformKql` after every update. See [Microsoft's portal-only DCR editing procedure](https://learn.microsoft.com/azure/azure-monitor/data-collection/data-collection-rule-create-edit#use-arm-template-to-edit-a-dcr-in-place) and [transformation guidance](https://learn.microsoft.com/azure/azure-monitor/data-collection/data-collection-transformations-create).

Return to [Quick Start: Copilot Studio agent setup](quick-start-portal.md#step-7-setup-copilot-studio-agent-5-minutes) after regional validation.
