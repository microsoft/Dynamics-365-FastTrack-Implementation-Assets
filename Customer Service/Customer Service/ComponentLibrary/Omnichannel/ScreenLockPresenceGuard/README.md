# Screen-Lock Presence Guard

> **Dynamics 365 Contact Center — Browser-Native OS Screen-Lock Presence Automation for Copilot Service Workspace**

> [!CAUTION]
> **Do NOT import this solution directly into a Production environment.**
> Always import the **Unmanaged Solution (`ScreenLockPresenceGuard_1_0_0_0_unmanaged.zip`) into an isolated DEV / Sandbox environment first**. Inspect the source code, validate all routing, voice, break, browser-policy, and VDI scenarios end-to-end in DEV and UAT, and promote to higher environments **only through your organization's standard ALM pipeline** after full sign-off.

![Before and After in Copilot Service workspace](./assets/before-after-overview.svg)

---

| Field | Value |
|-------|-------|
| **Solution Unique Name** | `ScreenLockPresenceGuard` |
| **Version** | `1.0.0.0` |
| **Publisher** | `ContactCenterGuard` (prefix: `ccg_`, option value prefix: `72410`) |
| **Target Application** | Copilot Service workspace / Customer Service workspace |
| **Platform** | Dynamics 365 Contact Center / Dynamics 365 Customer Service |
| **Components Included** | Global Productivity Pane PCF Control + Standalone HTML Web Resource + 3 Environment Variables |
| **Solution Type** | Unmanaged (`ScreenLockPresenceGuard_1_0_0_0_unmanaged.zip`) |
| **Browser Support** | Microsoft Edge ≥ 145 / Google Chrome ≥ 94 |
| **License** | MIT |

---

## Table of Contents

- [Problem](#problem)
- [Solution](#solution)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Usage](#usage)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Security, Privacy & Supportability](#security-privacy--supportability)
- [Building from Source](#building-from-source)
- [License](#license)

---

## Problem

Enterprise security policies train every service representative with automatic **`Win+L`** muscle memory whenever they step away from their workstation—yet representatives routinely forget to change their **Dynamics 365 Contact Center** presence from **Available** to **Away** first.

Out of the box, this creates an operational routing gap:

1. **Missed Notifications (`Inactive`) triggers too late:** Unified Routing still pushes the call or chat to the locked workstation first, burning **20–30 seconds of customer ring/wait time** before rerouting, inflating RONA (Redirect on No Answer) / missed-offer metrics, and leaving the representative stuck in `Inactive` until manually reset.
2. **Teams Presence Sync intentionally ignores `Away`:** Out-of-the-box Teams Presence Sync only synchronizes active call/meeting states (`Busy DND in Teams Call`).
3. **Desktop Companion App is voice/recording-only:** It manages WebRTC audio continuity and screen-recording uploads, not OS session-lock presence transitions.

---

## Solution

![Architecture and Guarded State Machine](./assets/architecture.svg)

Modern Chromium browsers (**Microsoft Edge ≥ 145** / Chrome) expose the W3C **`IdleDetector` API**, whose `screenState` property emits `"locked"` and `"unlocked"` immediately upon OS lock/unlock—and can be pre-granted silently via standard Microsoft Edge Enterprise Policy (`IdleDetectionAllowedForUrls`).

Paired with Microsoft's publicly documented **`Microsoft.CCaaS.StandaloneSDK.presence`** and **`Microsoft.CIFramework`** client SDKs, **Screen-Lock Presence Guard** pauses inbound routing the instant `Win+L` fires and restores prior presence after a configurable headset-readiness countdown on unlock—with **zero desktop tray installers** and **zero Supervisor privileges**.

### Six Built-In Contact Center Safety Guardrails

| # | Guardrail | Operational Problem Prevented |
|---|---|---|
| **G1** | **Active Voice Call Protection** | Queries live `msdyn_ocliveworkitems` (`msdyn_channel = 192370000`) and skips the Away transition if the representative locks their screen during an active voice call. |
| **G2** | **Manual Break & Lunch Preservation** | Only transitions from `Available` (and optionally `Busy` async chat). If an agent manually selected `Appear away` or `Do not disturb` before locking, unlocking **never** flips them back to `Available`. |
| **G3** | **`BroadcastChannel` Multi-Tab Leader Lock** | Elects a single primary browser tab per `orgId + userId` so duplicate workspace tabs never send conflicting `setPresence` calls. |
| **G4** | **Crash-Safe Snapshot with 4-Hour Shift TTL** | Persists the pre-lock presence snapshot in `localStorage` with a 4-hour expiration so brief tab reloads survive while stale snapshots never carry into the next shift. |
| **G5** | **Mid-Lock Supervisor Override Respect** | Re-verifies live presence before restoring; if a supervisor changed the agent's status while locked, auto-restore aborts cleanly. |
| **G6** | **Headset-Readiness Unlock Grace Toast** | Shows a non-blocking countdown toast (*default 10s*) on unlock with **Resume Now** and **Stay Away** buttons so calls don't ring before the headset is back on. |

---

## Prerequisites

| Requirement | Details |
|---|---|
| **Dynamics 365 Contact Center** | Omnichannel / Unified Routing provisioned in Copilot Service workspace |
| **Browser** | Microsoft Edge ≥ 145 (or Google Chrome ≥ 94) over HTTPS |
| **Edge Enterprise Policies** | `IdleDetectionAllowedForUrls` and `SleepingTabsBlockedForUrls` scoped to your Dynamics 365 origin |
| **Representative Roles** | Standard **Omnichannel Agent** + **Productivity tools user** (when using the PCF Global Productivity Tool) |

---

## Installation

### Step 1 — Apply Microsoft Edge Policies

Deploy the two URL policies for your Dynamics 365 environment origin (e.g., `https://contoso-dev.crm4.dynamics.com`) using [`policies/intune-settings-catalog.json`](./policies/intune-settings-catalog.json), [`policies/Apply-EdgeScreenLockPolicies.ps1`](./policies/Apply-EdgeScreenLockPolicies.ps1), or ADMX Group Policy:

| Edge Policy | Minimum Version | Purpose |
|---|---|---|
| **`IdleDetectionAllowedForUrls`** | Edge ≥ 145 | Pre-grants `IdleDetector` permission silently with **zero** user prompts or clicks. |
| **`SleepingTabsBlockedForUrls`** | Edge ≥ 88 | Prevents Edge from freezing the locked workspace tab (avoiding SignalR disconnects after 2.5 minutes). |

> **Tip:** Both policies support *Dynamic Policy Refresh*—navigate to `edge://policy` and select **Reload policies** to activate immediately without restarting Edge.

### Step 2 — Create the Custom Presence Status (Recommended)

1. Open **Copilot Service admin center** → **Support experience** → **Productivity** → **Custom Presence** → **Manage** → **+ New**:
   - **Name:** `Away - Workstation Locked`
   - **Presence text:** `Away - Workstation Locked`
   - **Base status:** `Away`
2. Select **Save**. *(If skipped, the guard falls back automatically to out-of-the-box `Appear away`.)*

### Step 3 — Import the Unmanaged Solution into DEV / Sandbox First

> [!WARNING]
> **Never import community solutions directly into Production.** Import into **DEV** first, validate thoroughly across your channels, security roles, Edge policies, and VDI setup, and promote via your standard ALM pipeline.

1. Go to [make.powerapps.com](https://make.powerapps.com), select your **DEV / Sandbox** environment, and go to **Solutions** → **Import solution**.
2. Upload [`solutions/ScreenLockPresenceGuard_1_0_0_0_unmanaged.zip`](./solutions/ScreenLockPresenceGuard_1_0_0_0_unmanaged.zip).
3. Review the default Environment Variable values and complete the import.

### Step 4 — Enable in Copilot Service Workspace

Choose **Option A (PCF Global Productivity Tool — Recommended)** or **Option B (HTML Web Resource)**:

#### Option A: Native Global Productivity Pane Tool (Zero Dashboard Edits)
1. In **Copilot Service admin center** → **Support experience** → **Productivity** → **Productivity tools** → **Manage** → **+ New**:
   - **Name:** `Screen-Lock Presence Guard`
   - **Unique Name:** `ccg_screenlock_guard`
   - **Type:** `Control`
   - **Control Name:** `ccg_ContactCenter.ScreenLockPresenceGuard`
   - **Global:** `Yes` *(ensures automatic initialization on the Home session and persistence across all sessions)*
2. Go to **Workspaces** → **Experience profiles** → open your custom representative profile → **Productivity pane** → toggle **Screen-Lock Presence Guard** **On** and **Save**.

#### Option B: Standalone HTML Web Resource (`ccg_screenlock_guard.html`)
Add the included `ccg_screenlock_guard.html` Web Resource to your representatives' default **Home Dashboard** (2 rows, no border) or **Copilot Service workspace** navigation in App Designer. *(Avoid clicking "Publish all customizations" in large Omnichannel orgs—publish only the single modified component to prevent gateway timeouts.)*

---

## Usage

1. Sign in to **Copilot Service workspace** in Microsoft Edge and wait for representative presence to load as **Available**.
2. Open the **Screen-Lock Presence Guard** icon in the right-hand Productivity Pane to view live status (**Armed — Watching OS Lock**) and the session audit log.
3. Press **`Win+L`** to lock the workstation:
   - Representative presence immediately transitions to **`Away - Workstation Locked`** (pausing new push assignments).
4. Unlock Windows:
   - A non-blocking top-right toast displays the **10-second headset readiness countdown** with **Resume Now** and **Stay Away** buttons.
   - When the timer completes (or **Resume Now** is clicked), presence restores automatically to **Available**.

You can also open [`demo/index.html`](./demo/index.html) over `http://localhost` (e.g., `npx serve ./demo`) to test real `Win+L` hardware events and simulate all 6 guardrails locally without a Dynamics 365 environment.

---

## Configuration

All runtime settings are controlled without code changes via Dataverse **Environment Variables** included in the solution:

| Display Name | Schema Name | Default | Description |
|---|---|---|---|
| **Screen-Lock Target Presence Text** | `ccg_ScreenLockTargetPresence` | `Away - Workstation Locked` | Exact `Presence text` applied on OS lock. Falls back to `Appear away` if not found. |
| **Screen-Lock Unlock Grace Seconds** | `ccg_ScreenLockUnlockGraceSeconds` | `10` | Countdown buffer (0–120 seconds) after unlock before restoring prior presence. |
| **Screen-Lock Allow Async Chat Transition** | `ccg_ScreenLockAllowAsyncChat` | `false` | When `true`, also transitions from `Busy` to `Away` on lock if the agent has active non-voice chats (`0` active voice calls). |

---

## Troubleshooting

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Status shows **Permission Needed** | `IdleDetectionAllowedForUrls` policy not applied yet | Apply the Edge policy for your org URL and click **Reload policies** at `edge://policy` (or click **Enable OS Lock Detection** once). |
| Presence resets to **Offline** after ~3 minutes locked | Browser Sleeping Tabs froze the background workspace tab | Add your Dynamics 365 URL to `SleepingTabsBlockedForUrls` (or `edge://settings/system` → *Never put these sites to sleep*). |
| Locking thin client in Citrix / AVD does not change presence | `msedge.exe` runs inside the remote VDI OS, which remained unlocked | Configure Citrix / AVD client policy to lock or disconnect the remote Windows session when the local endpoint locks. |
| Solution publish times out in Maker Portal | Using *Publish all customizations* in a large Omnichannel org | Publish only the specific modified Dashboard, App, or Web Resource instead of running a full org publish. |
| Presence does not restore after unlock | Agent was manually in `Appear away` / `DND` before locking, or a supervisor changed presence while locked | Expected guardrail behavior (**G2** / **G5**) to protect breaks and supervisor overrides. |

---

## Security, Privacy & Supportability

- **Least-Privilege Execution & Zero Egress:** Executes within the signed-in representative's existing Dataverse session using standard **Omnichannel Agent** permissions. Representatives can only update *their own* presence, PCF `external-service-usage` is disabled (`false`), and zero external network requests are made.
- **Exact-Origin Policy Scoping:** In production, scope `IdleDetectionAllowedForUrls` and `SleepingTabsBlockedForUrls` to your exact Contact Center environment origin (e.g., `https://contoso-prod.crm4.dynamics.com`) rather than wildcard `https://[*.]dynamics.com`.
- **Works Council (*Betriebsrat*) / Employee Privacy Alignment:** If local labor policies restrict logging workstation-lock duration as a distinct reporting bucket, set `ccg_ScreenLockTargetPresence` to **`Appear away`** so routing pauses on lock without creating a separate analytics category.
- **Publicly Documented APIs & Supportability:** Uses W3C `IdleDetector` (Edge ≥ 145), `Microsoft.CIFramework.getPresence` / `setPresence` (GA), `Microsoft.CCaaS.StandaloneSDK.presence` (Public Preview), and standard OData `GET` queries on `msdyn_presence`, `msdyn_agentstatus`, and `msdyn_ocliveworkitem`. Always disable custom extensions when reproducing unrelated platform support cases.

---

## Building from Source

```bash
cd tools/screenlock-presence-guard/src/pcf
npm install
npm run build

cd ../..
python scripts/pack-solutions.py
```

### Tool Directory Structure

```text
tools/screenlock-presence-guard/
├── README.md
├── CHANGELOG.md
├── LICENSE
├── assets/
│   ├── before-after-overview.svg
│   └── architecture.svg
├── demo/index.html
├── policies/
│   ├── Apply-EdgeScreenLockPolicies.ps1
│   ├── intune-settings-catalog.json
│   └── windows-edge-policies.reg
├── scripts/pack-solutions.py
├── solutions/
│   └── ScreenLockPresenceGuard_1_0_0_0_unmanaged.zip
└── src/
    ├── pcf/ScreenLockPresenceGuard/
    └── webresource/ccg_screenlock_guard.html
```

---

## License

Licensed under the [MIT License](../../../../../LICENSE).

