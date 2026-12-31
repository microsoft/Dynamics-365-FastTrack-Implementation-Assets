# Quick Start Guide - Azure Portal

A streamlined guide for deploying the Store Monitoring solution using the Azure Portal.

> **V3 Preview:** Store Monitoring Agent V3 is in preview, not generally available. It uses the new Copilot Studio experience with the GitHub Copilot harness. Features, model access, and rendering depend on the target Copilot Studio environment and host.

## 📋 Prerequisites Checklist

- [ ] Azure subscription with Owner/Contributor role
- [ ] Access to POS devices (local admin)
- [ ] Copilot Studio with Agents enabled
- [ ] For V3, access to the new Copilot Studio experience with the GitHub Copilot harness

## Quick Setup

### Step 1: Create Resources (5 minutes)

**Resource Group:**

1. Portal → Resource groups → Create
2. Name: `rg-store-monitoring`
3. Region: `East US`

**Log Analytics Workspace:**

1. Search "Log Analytics" → Create
2. Name: `law-store-monitoring`
3. **📝 Save Workspace ID and Primary Key**

> **Required workspace isolation:** Use a dedicated Log Analytics workspace containing only Store Monitoring telemetry collected by Azure Monitor Agent (AMA) from Azure Arc-enabled POS devices through the Store Monitoring Data Collection Rules (DCRs). This includes the configured event logs, performance counters, heartbeat records, and service-generated monitoring events. Do not ingest unrelated application, infrastructure, security, business, or other workload data into this workspace, or connect the agent to a shared workspace containing such data. Agent query access is scoped to the workspace; device filters and agent instructions are not a data-access isolation boundary.

**Service Principal:**

1. Azure AD → App registrations → New
2. Name: `sp-arc-onboarding`
3. Create client secret:
   - Certificates & secrets → New client secret
   - Description: `Arc onboarding`
   - Expires: 24 months
   - **📝 Save: App ID, Tenant ID, Secret Value**

**Assign Roles:**

Assign **Azure Connected Machine Onboarding** to `sp-arc-onboarding` on `rg-store-monitoring` to register devices.

Steps:

1. Go to Resource Group → `rg-store-monitoring`
2. Click **Access control (IAM)** in left menu
3. Click **+ Add** → **Add role assignment**
4. Search and select **Azure Connected Machine Onboarding**
5. Click **Next**
6. Click **+ Select members**
7. Search for `sp-arc-onboarding`
8. Select it → **Select**
9. Click **Review + assign** (twice)

### Step 2: Onboard Devices (10 minutes)

**Generate Script:**

1. Search for **Azure Arc** in the portal
2. Click **Azure Arc** service
3. In the left menu under **Infrastructure**, click **Machines**
4. Click **+ Add/Create** → **Add a machine**
5. Select **Onboard existing machine** (or **Add a single server**)
6. Fill in:
   - Resource group: `rg-store-monitoring`
   - Region: Same as resource group
   - Operating system: **Windows**
   - **Connectivity method**: Public endpoint (default)
   - **Authentication**:
     - **Service principal** (recommended for bulk/automated deployment)
       - Enter the App ID, Tenant ID, and Client Secret from Step 1
       - This allows unattended authentication - no user login required
     - _Alternative: "Interactive" for single device testing (requires manual Azure login on device)_
   - **Authenticate machines automatically**: Leave unchecked (service principal handles authentication)
7. Optionally add tags (Location, Environment, Role)
8. Click **Generate script** (or **Download and run script**)
9. **Copy** the entire PowerShell script

**On Each POS Device:**

```powershell
# Run as Administrator
# Paste the generated script
```

**Verify:**

- Azure Arc → Machines → See your devices

### Step 3: Configure Data Collection (10 minutes)

**Create DCE:**

1. Monitor → Data Collection Endpoints → Create
2. Name: `dce-store-monitoring`

**Create DCR:**

1. Search for **Monitor** in the portal
2. Under **Settings**, click **Data Collection Rules**
3. Click **+ Create**
4. **Basics** tab:
   - Rule name: `dcr-windows-events`
   - Subscription: Your subscription
   - Resource group: `rg-store-monitoring`
   - Region: Same as resource group
   - Platform Type: **Windows**
   - Data Collection Endpoint: Select `dce-store-monitoring`
   - Click **Next: Resources**
5. **Resources** tab:
   - Click **+ Add resources**
   - Expand your subscription → resource group
   - Check **Enable Data Collection Endpoints**
   - Select your Arc-enabled machines (POS devices)
   - Click **Apply**
   - Click **Next: Data sources**
6. **Data sources** tab - Add Windows Event Logs:
   - Click **+ Add data source**
   - Data source type: **Windows Event Logs**
   - **Custom** tab (for filtering specific providers):
     - Click **Custom**
     - **1. Collect Store Commerce warnings and errors.**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=1 or Level=2 or Level=3) and (EventID!=40111 and EventID!=40135 and EventID!=40136 and EventID!=40137 and EventID!=40138 and EventID!=40143 and EventID!=40152 and EventID!=40174 and EventID!=40175 and EventID!=40184 and EventID!=44545 and EventID!=44547)]]
       ```
       Collects Store Commerce Critical/Error/Warning events (levels 1/2/3), except the removed switching diagnostics: 40111, 40135-40138, 40143, 40152, 40174, 40175, 40184, 44545 and 44547. These events are intentionally excluded from collection. Other warnings/errors, including Retail Server failures (40101), Hardware Station request failures (40450), and login, payment, offline-sync, fiscal-registration, receipt-delivery, and activation errors/warnings remain covered. Do not add separate XPath rules for those error IDs.

     - **2. Add the remaining diagnostic events.** Add each `Application!...` line below as a separate XPath query. The level condition excludes events already collected by rule 1; only the listed IDs are selected, not all informational or verbose logs.

       **Retail Server requests, activation, logon, and operation/refund activity**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=40015 or EventID=40016 or EventID=40102 or EventID=40163 or EventID=40253 or EventID=47167 or EventID=48326)]]
       ```
       Collects Retail Server successful-request timing (40102) and informational failed-request timing (40163), activation start/end observations (40015/40016), logon duration/outcome (47167), completed operations (40253), and refund capture-token starts (48326). A 40163 failure can be expected workflow behavior; an activation end or refund start is not proof of success.

       **Offline switching: starts, failures and completed online returns**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=40112 or EventID=40140 or EventID=40141 or EventID=40142 or EventID=40151)]]
       ```
       Collects completed offline switches, offline-switch failures/request-trigger evidence, and completed online returns. Error-level members of this retained event family are already collected by rule 1. Online-switch starts/failures and manual-online-switch requirements are excluded.

       **Online/offline switching: request decisions and mode changes**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=40162 or EventID=40176 or EventID=40180 or EventID=40185 or EventID=40186)]]
       ```
       Collects session-request switch evidence, offline execution decisions, and pre-logon online success. Configuration errors and other switch warnings in this retained family are already collected by rule 1. Completed online returns (40151/40180) remain collected; pending-switch flags (40174/40175) and connection-status transition event 40184 are excluded. Do not add the removed event IDs listed under rule 1 to this selector or another collection rule. Update existing DCRs with both revised switching and warnings/errors selectors to stop collecting these events; previously ingested records remain in Log Analytics.

       **Offline CRT, Hardware Station requests, and application startup**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=40103 or EventID=40104 or EventID=40105 or EventID=40448 or EventID=40449 or (EventID >= 51150 and EventID <= 51162) or EventID=51167 or EventID=51168)]]
       ```
       Collects POS-side offline Commerce Runtime (CRT) request lifecycle/timing (40103-40105), Hardware Station request starts/successes (40448/40449), and application startup-stage evidence (51150-51162, 51167/51168). Warning/error records are covered by rule 1; stage boundaries help identify slow or incomplete startup phases.

       **Extension loading, triggers, and runtime requests**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=46813 or EventID=46624 or EventID=46626 or EventID=46628 or EventID=46629 or EventID=40210 or EventID=40211 or EventID=46614 or EventID=46800 or EventID=46801)]]
       ```
       Collects extension package/category loading details (46813, 46624/46626/46628/46629), custom-trigger execution/registration (40210/40211/46614), and extension runtime request boundaries (46800/46801). These support loading and execution timing; slow-loading warnings remain covered by rule 1.

       **Native offline CRT and SQL diagnostics**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=49950 or EventID=49959 or EventID=7 or EventID=10 or EventID=1417 or EventID=1017 or EventID=1804 or EventID=1809 or EventID=2811)]]
       ```
       Collects native broker/CRT response-path evidence (49950/49959/7/10/1417) and offline SQL execution, connection-opening, and enumeration timings (1804/1809/2811). The family also includes slow-handler event 1017, whose warning-level records are collected by rule 1. Native intervals are separate from total POS elapsed time.

       **HTTP retries, connectivity, and offline-monitor rules**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Store Commerce'] and (Level=0 or Level=4 or Level=5) and (EventID=54020 or EventID=54022 or EventID=54023 or EventID=52393 or (EventID >= 52530 and EventID <= 52543))]]
       ```
       Collects application connectivity observations (54020/52393), actual HTTP retries (54023), separate stale-upload abort warnings (54022), and performance-based switching/offline-monitor evidence (52530-52543). Diagnostic event 54021 and retry-skipped events 54024/54025 are excluded from this selector and from HTTP retry queries and reports. Warning-level records, including stale-upload warnings, are covered by rule 1. These application observations do not replace heartbeat-based device/network checks or independently prove that a switch occurred. Update existing DCRs to use the revised XPath; previously ingested records remain in Log Analytics.

       Keep heartbeat collection unchanged. Test these rules on a small device scope first: native bridge/SQL events can contain sensitive data and generate high volume. Review access, retention, and ingestion cost; do not enable all informational logs. Collection changes affect new records only. Native diagnostics also verify the logged `EventName`, not just the ID.

     - **3. Add the other providers.** Add each line as a separate XPath query.

       **Hardware Station errors**
       ```xpath
       Application!*[System[Provider[@Name='Microsoft Dynamics - Retail Hardware Station'] and EventID=7103]]
       ```
       Collects errors logged by the separate Retail Hardware Station provider, including shared Hardware Station errors; POS-side request timing is collected above.

       **Offline database metrics**
       ```xpath
       Application!*[System[Provider[@Name='DatabaseMetricsService'] and (EventID=3000)]]
       ```
       Collects offline database metrics used by database-health diagnostics, separate from individual SQL execution timings.

       **Store Commerce event-log configuration monitoring**
       ```xpath
       Application!*[System[Provider[@Name='EventLogSinkConfigService']]]
       ```
       Collects all events from the event-log configuration service for monitoring Store Commerce logging configuration; this rule has no Event ID or severity restriction.
   - Click **Next: Destination**
   - Destination type: **Azure Monitor Logs**
   - Subscription: Your subscription
   - Account or namespace: Select `law-store-monitoring`
   - Click **Add data source**
7. **Data sources** tab - Add Performance Counters:
   - Click **+ Add data source** (again)
   - Data source type: **Performance Counters**
   - Sample rate: **60 seconds** _(once per minute)_
   - Click **Add** next to each counter:
     - `\Processor Information(_Total)\% Processor Time`
     - `\Memory\Available Bytes`
   - Click **Next: Destination**
   - Destination type: **Azure Monitor Logs**
   - Select `law-store-monitoring`
   - Click **Add data source**
8. Click **Review + create**
9. Click **Create**

For German, French, Italian, or mixed-language devices, also complete [region-wide performance-counter normalization in the Azure portal](regional-performance-counter-normalization.md) before testing CPU and memory requests. Apply it to every DCR serving the fleet.

### Step 4: Enable Auto-Deployment (3 minutes)

**Assign the AMA Installation Policy:**

Use one policy assignment to install AMA automatically, then manually add devices to the DCR through the Azure portal. Installing AMA alone does not associate devices with your DCR.

**A. Automatically install AMA**

1. Search for **Policy** in the portal
2. Click **Assignments** in the left menu
3. Click **Assign policy** at the top
4. **Basics** tab:
   - Click **...** button next to **Policy definition**
   - Search: `Configure Windows Arc-enabled machines to run Azure Monitor Agent`
   - Select it and click **Select**
   - **Scope**: Click **...** button
     - Select your subscription
     - Select resource group: `rg-store-monitoring`
     - Click **Select**
   - **Assignment name**: Auto-generated (or customize)
   - **Policy enforcement**: Enabled
   - Click **Next**
5. **Parameters** tab:
   - Leave **Effect** at "DeployIfNotExists"
   - Click **Next**

6. **Remediation** tab:

- Check ✅ **Create a remediation task** (deploys the policy action to Arc-enabled devices that already exist in the selected scope)
- Click **Next**

7. **Managed Identity** tab:
   - **Permissions**: Select **System assigned managed identity**
   - **Managed Identity Location**: Same region as resource group (e.g., East US)
   - Click **Next**

8. **Review + create** tab:
   - Review settings
   - Click **Create**

> **Permissions are assigned automatically:** When you create the policy assignment in the portal, it assigns the managed identity the required roles, provided your account can assign roles. No manual role assignment is normally needed. If the portal or remediation reports a permissions error, ask an IAM administrator to grant the policy identity its required roles.

**B. Manually add devices to the DCR**

1. In the Azure portal, open **Monitor > Data Collection Rules**.
2. Select `dcr-windows-events`.
3. Open **Resources** in the left menu and select **+ Add**.
4. Expand the subscription and resource group containing the Arc-enabled POS devices.
5. Select the devices that should use this DCR, then select **Apply**.
6. Confirm the selected devices appear in the DCR's **Resources** list. Devices already associated in Step 3 do not need to be added again.

**Repeat this manual association for every newly onboarded device.** The AMA installation policy does not perform it. For regional deployments, add each device to its intended regional DCR and avoid duplicate collection into the same workspace.

See [Azure Monitor Agent policy guidance](https://learn.microsoft.com/azure/azure-monitor/agents/azure-monitor-agent-policy) for installation and association policies.

**Verify installation and DCR association** (allow time for policy evaluation, remediation, and ingestion):

- Go to **Policy** → **Compliance**
- Find the AMA installation assignment and resolve any noncompliance or remediation failures.
- Open **Azure Arc > Machines > your device > Extensions** and confirm **AzureMonitorWindowsAgent** reports **Succeeded**.
- Open **Monitor > Data Collection Rules > dcr-windows-events > Resources** and confirm the device is associated.
- Validate a newly onboarded device as well as an existing device. Confirm fresh `Heartbeat`, `Event`, and `Perf` records in the destination workspace; extension installation alone is not proof of collection.

### Step 5: Install Database Metrics Service (5 minutes per device)

The Database Metrics Service is a Windows service that collects SQL Server database metrics (size, table sizes, index sizes) and writes them to the Windows Event Log, where AMA picks them up and sends them to Log Analytics.

**Option 1: Using the MSI Installer (Recommended)**

1. Build the installer (if not already built):
   ```powershell
   cd installer\scripts
   .\build-installer.ps1
   ```
2. Copy the generated `.msi` file to each POS device
3. Run the installer on each device:
   ```cmd
   msiexec /i DatabaseMetricsService.Installer.msi
   ```
4. Follow the wizard:
   - Accept the license agreement
   - Choose the installation directory (default: `C:\Program Files\StoreMonitoring\DatabaseMetricsService`)
   - Enter the **SQL Server instance** (e.g., `localhost`, `.\SQLEXPRESS`)
   - Enter the **Database name** (e.g., `RetailOfflineDatabase`)
5. The installer will create and start the Windows service (runs as Virtual Service Account `NT SERVICE\DatabaseMetricsService`)

6. **Grant SQL permissions** (required post-install step):
   - Open **PowerShell as Administrator** on the POS device.
   - Ensure the **SqlServer** PowerShell module is installed; it provides `Invoke-Sqlcmd`.
   - Use a Windows account with **SQL Server `sysadmin` access** to the target instance. Windows local administrator access alone is not sufficient. These setup permissions apply to the account running the script, not the service account.
   - Run the command from the installer `scripts\` folder, replacing the SQL instance and database names with your actual values:

   ```powershell
   .\Grant-SqlPermissions.ps1 -SqlServer "localhost" -DatabaseName "RetailOfflineDatabase"
   ```
   This creates the SQL login for the service account and grants `VIEW SERVER STATE`, `VIEW ANY DATABASE`, `VIEW DATABASE STATE`, and `VIEW DEFINITION`.
   The script is located in the installer `scripts\` folder.

**Option 2: Silent Installation**

```cmd
msiexec /i DatabaseMetricsService.Installer.msi /quiet ^
    SQL_SERVER=localhost ^
    DATABASE_NAME=RetailOfflineDatabase ^
    INSTALLFOLDER="C:\Program Files\StoreMonitoring\DatabaseMetricsService"
```

**Verify:**

- Open **Services** (`services.msc`) → Look for **Database Metrics Service** (should be Running)
- Open **Event Viewer** → **Application** log → Look for events from source `DatabaseMetricsService`

> **Important:** After silent installation, you must still run `Grant-SqlPermissions.ps1` to configure SQL access for the service.

> 📖 For full build instructions, troubleshooting, and uninstall steps, see the [Installer README](../installer/README.md).

### Step 6: Install EventLog Sink Config Service (5 minutes per device)

The EventLog Sink Config Service is a Windows service that monitors the Store Commerce `config.json` and ensures the `WebViewEventLogSink` is configured with the correct `EventLevel` (Informational). This is required so that Store Commerce diagnostic events are written to the Windows Event Log, where AMA picks them up and sends them to Log Analytics.

**Option 1: Using the MSI Installer (Recommended)**

1. Build the installer (if not already built):
   ```powershell
   cd installer-eventlogsink\scripts
   .\build-installer.ps1
   ```
2. Copy the generated `.msi` file to each POS device
3. Run the installer on each device:
   ```cmd
   msiexec /i EventLogSinkConfigService.Installer.msi
   ```
4. Follow the wizard:
   - Accept the license agreement
   - Choose the installation directory (default: `C:\Program Files\StoreMonitoring\EventLogSinkConfigService`)
5. The installer will create and start the Windows service

**Option 2: Silent Installation**

```cmd
msiexec /i EventLogSinkConfigService.Installer.msi /qn
```

**Post-Install Configuration (optional):**

The service uses default settings that work for standard Store Commerce installations. To customize:

```powershell
cd "C:\Program Files\StoreMonitoring\EventLogSinkConfigService"
.\Configure-Service.ps1 -ConfigFilePath "C:\path\to\config.json" -CollectionIntervalMinutes 720
```

Default settings in `appsettings.json`:

- **ConfigFilePath**: `C:\Program Files\Microsoft Dynamics 365\10.0\Store Commerce\Microsoft\contentFiles\Pos\config.json`
- **CollectionIntervalMinutes**: `1440` (24 hours)

**Verify:**

- Open **Services** (`services.msc`) → Look for **EventLog Sink Config Service** (should be Running)
- Open **Event Viewer** → **Application** log → Look for events from source `EventLogSinkConfigService`

> 📖 For full build instructions, troubleshooting, and uninstall steps, see the [EventLog Sink Config Installer README](../installer-eventlogsink/README.md).

### Step 7: Setup Copilot Studio Agent (5 minutes)

**Import Power Platform Solution:**

1. Go to [Power Platform Admin Center](https://admin.powerplatform.microsoft.com)
2. Select your environment
3. Go to [Copilot Studio](https://copilotstudio.microsoft.com)
4. Click **Solutions** in the left menu
5. Click **Import solution**
6. Choose the solution package for your Copilot Studio experience from the root of this repository:
   - **V3 Preview - new Copilot Studio experience with the GitHub Copilot harness:** use [D365StoreMonitoringAgentV3_1_0_0_10.zip](../D365StoreMonitoringAgentV3_1_0_0_10.zip).
   - **Old Copilot Studio experience with the standard harness (not V3):**
     - [StoreMonitoringAgent_1_0_0_32.zip](../StoreMonitoringAgent_1_0_0_32.zip) for the solution with Teams connections.
     - [StoreMonitoringAgent_1_0_0_33_wT.zip](../StoreMonitoringAgent_1_0_0_33_wT.zip) for the solution without Teams connections.
7. Browse to the selected solution package.
8. On the **Connections** page, map the required connection references, including **Azure Monitor Logs**, to existing connections or create them. Identify the account used to sign in to the **Azure Monitor Logs** connection. In the Azure portal, open `law-store-monitoring` → **Access control (IAM) > Add role assignment** and grant that account **Log Analytics Reader** at workspace scope, unless it already has sufficient query access. Allow time for the role assignment to propagate before testing the agent.
9. If prompted for the three Log Analytics environment variables, enter the values for the workspace created in Step 1:

   | Display name | Schema name | Value |
   | --- | --- | --- |
   | `sma_SubscriptionId` | `new_sma_SubscriptionId` | Azure subscription ID (GUID) containing the workspace |
   | `sma_ResourceGroup` | `new_sma_ResourceGroup` | Resource group containing the workspace, such as `rg-store-monitoring` |
   | `sma_WorkspaceName` | `new_sma_WorkspaceName` | Workspace resource name, such as `law-store-monitoring`, **not** the Workspace ID |

   These are Power Platform solution environment variables, not Windows environment variables. Set values for your deployment rather than relying on imported defaults. If the import does not prompt for them, configure their **Current Value** in the imported solution before testing the agent.
10. If prompted for the optional `SMAAlertObjectId` environment variable, keep the imported value or enter a temporary GUID. This value is not a secret and is only used by the optional alert-triggered flows. Replace it with the correct object ID when completing [Step 8](#step-8-optional---enable-autonomous-alert-capabilities).
11. Click **Next** → **Import** and wait for the import to complete.

For V3, open **D365 Store Monitoring Agent V3** in the **new Copilot Studio experience** and confirm that it uses the **GitHub Copilot harness**. The two older packages are for the **old Copilot Studio experience with the standard harness**; do not select them when deploying V3.

**Apply region-wide performance-counter settings:**

For German, French, Italian, or mixed-language devices, follow the separate [Region-wide Performance Counter Normalization guide](regional-performance-counter-normalization.md). It covers user-entered counter mappings, portal-only DCR updates, pilot validation, regional rollout, and rollback. Complete it for every collection DCR serving the region before testing CPU and memory requests.

**Configure the Log Analytics cloud flow:**

For **D365 Store Monitoring Agent V3**, open the imported solution's **Environment variables** and set or verify the **Current Value** of all three variables listed above. Open **RunLogAnalyticsWQueryV3** and confirm that both **Run_query_1** and **Run_query_2** use `sma_SubscriptionId`, `sma_ResourceGroup`, and `sma_WorkspaceName` for their subscription, resource group, and resource name fields. Keep these environment-variable bindings rather than replacing them with hardcoded values. Confirm the **Azure Monitor Logs** connection reference, save the flow, run the flow checker, and turn it on if disabled. Test a monitoring prompt in the V3 agent, verify the flow run history, and publish the agent after validation.

> 💡 **Tip:** To capture Database Metrics Service events in Log Analytics, add a custom XPath filter to your DCR. See [Database Metrics Log Analytics Guide](database-metrics-log-analytics.md) for instructions.

### Step 8: Optional - Enable Autonomous Alert Capabilities

After the agent, Log Analytics workspace, and data collection are working, you can add autonomous alert-triggered investigations. This optional setup uses Azure Monitor scheduled query alerts to trigger the Store Monitoring Agent, generate an investigation summary, and post the result to Teams.

Use the alert documentation for the full setup:

- [Alert-Triggered Agent](alert-triggered-agent.md) - architecture, supported alert types, Agent Flow actions, prompt routing, Teams notification setup, deployment scripts, parameters, and validation checklist

## 🔧 Common Issues

### No Devices in Arc

- Check firewall allows HTTPS:443 outbound
- Verify service principal permissions
- Re-run onboarding script

### No Data in Log Analytics

- Wait 15 minutes after setup
- Check Policy compliance
- Verify AMA extension installed (Arc → Machines → Extensions)

### Agent Not Returning Results

- Check the **Azure Monitor Logs** connection reference in the imported solution
- For **RunLogAnalyticsWQueryV3**, verify the **Current Value** of `sma_SubscriptionId`, `sma_ResourceGroup`, and `sma_WorkspaceName` in the solution and confirm both query actions retain their environment-variable bindings
- Test KQL query manually in Log Analytics portal
- Ensure Agent has proper permissions to query workspace
