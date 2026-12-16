# Store Commerce App Update Procedure

This guide covers the steps to follow when applying an update to the Dynamics 365 Store Commerce application on a POS device that is part of the Store Monitoring solution.

## Why This Matters

The Store Commerce installer may overwrite the `config.json` file located at:

```
C:\Program Files\Microsoft Dynamics 365\10.0\Store Commerce\Microsoft\contentFiles\Pos\config.json
```

This file contains the `Diagnostics.Sinks.WebViewEventLogSink` configuration that enables Store Commerce events to flow to the Windows Event Log — which is required for Azure Monitor Agent (AMA) to collect and forward events to Log Analytics.

## Update Steps

### 1. Apply the Store Commerce Update

Install the Store Commerce update as directed by your organization's update process. This may involve running the Store Commerce installer or applying a servicing update from Lifecycle Services (LCS).

### 2. Uninstall and Reinstall EventLogSinkConfigService

After the Store Commerce update finishes, reinstall **EventLogSinkConfigService** to reapply the file permission through the MSI installer. A service restart alone is not sufficient.

1. Sign in as a local administrator and save a copy of the service's `appsettings.json` outside its installation directory.
2. Open **Settings > Apps > Installed apps**, select **EventLog Sink Config Service**, and choose **Uninstall**.
3. Run `EventLogSinkConfigService.Installer.msi` and complete the installation. See the [installer guide](../installer-eventlogsink/README.md).
4. Reapply any custom settings from the saved configuration. If settings changed, restart the service using **Windows Services** (`services.msc`).
5. Confirm **EventLogSinkConfigService** is **Running**.

> **Note:** The MSI grants access to the standard `config.json` path shown above. A different file path requires a matching installer change.

### 3. Verify the Configuration Was Restored

Check the Windows Event Log for confirmation that the service validated (and, if needed, repaired) the configuration:

1. Open **Event Viewer** (`eventvwr.msc`)
2. Navigate to **Windows Logs > Application**
3. Filter by Source: **EventLogSinkConfigService**
4. Look for one of the following events generated after reinstallation:
   - **Event ID 3000 (ConfigValid)** — The EventLog sink is correctly configured. No action was needed.
   - **Event ID 3002 (ConfigUpdated)** — The existing sink's `EventLevel` has been repaired to `Informational`.
   - **Event ID 3001 (ConfigInvalid)** — A problem was detected. Review the event details for specifics.

### 4. Confirm Monitoring Data Is Flowing

After the configuration is verified, confirm that event data is reaching Log Analytics:

1. Open the **Azure Portal** → **Log Analytics workspace**
2. Run a quick KQL query to check for recent events from the device:
   ```kql
   Event
   | where Computer == "<device-name>"
   | where TimeGenerated > ago(1h)
   | take 10
   ```
3. If no results appear after 10–15 minutes, check that the Azure Monitor Agent process is running on the Arc device:
   ```powershell
   Get-Process -Name MonAgentCore -ErrorAction Stop
   ```

## Troubleshooting

| Symptom                                  | Possible Cause                                     | Resolution                                                                                                               |
| ---------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| EventLogSinkConfigService fails to start | Service not installed or was removed by the update | Reinstall the service using the MSI installer (see [installer-eventlogsink README](../installer-eventlogsink/README.md)) |
| Event ID 3001 (ConfigInvalid) persists   | `config.json` structure changed in the new version | Check the `config.json` for the expected `Diagnostics.Sinks.WebViewEventLogSink` section and update manually if needed   |
| No events in Log Analytics               | AMA not running or DCR misconfigured               | Verify AMA process status and check Azure Policy compliance for the device                                               |
