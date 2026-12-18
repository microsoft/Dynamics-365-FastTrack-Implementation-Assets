# Dynamics 365 Field Service Mobile Playwright Testkit — Test Device & Debugging: Security Rationale

**Audience:** Customer/partner IT Security and Mobile Device Management teams
**Ask in one line:** authorize **Android debugging on a single, dedicated, purpose-built test device** —
not on anyone's daily-driver phone.
This document is a rationale, not policy approval or a security certification.

---

## 1. What we're asking to permit

Android **USB or wireless debugging (ADB)** on **one dedicated test device per test operator** — a
phone used solely for automated testing of the Dynamics 365 **Field Service Mobile** app against a
**demo/test** environment. Not a request to change policy on any user's primary/daily device.

## 2. Why debugging is genuinely required (not a convenience)

The implemented Android transport uses ADB to reach the real app WebView and
device diagnostics. Depending on the selected scenario and available channels,
the framework can capture performance, memory, battery, data usage, sync, and
failure evidence. This inventory is not a guarantee that every run captures
every signal or that no other product can measure them:

| Evidence the tool produces | Why it needs ADB |
|---|---|
| App load time, frame rate, CPU, memory (incl. competing apps) | Read from OS diagnostics (`dumpsys`, `/proc`) over ADB |
| Battery drain attribution (per-app mAh) | `dumpsys batterystats` over ADB |
| **Mobile-data used per sync** (a top field-support question) | `dumpsys netstats` deltas over ADB |
| Offline-sync state & timing | App WebView + sync-service state over ADB |
| Weak-signal / disconnect behaviour | Network shaping + radio control over ADB |
| Forensic repro bundle for a support case | logcat + screen recording + system snapshots over ADB |

The supported testkit path does not implement an ADB-free replacement. Other
tools may provide different evidence, but an emulator or hosted device does
not by itself reproduce your physical device, MDM, Conditional Access, data,
and offline configuration. Record those differences when interpreting results.

## 3. How a DEDICATED device limits exposure

The concern a debugging-detection control addresses is **data exfiltration from a debugging-enabled
device that holds sensitive data**. A dedicated test device reduces exposure,
but a signed-in test environment can still contain sensitive records,
credentials, identifiers, cached data, and corporate configuration:

- **Not a daily driver.** Keep unrelated mail, documents, and everyday corporate
  app data off the device; do not assume test data is non-sensitive.
- **Purpose-bound.** Used only to test Field Service Mobile against a **demo/test** D365 environment —
  no production customer data.
- **Authorized hosts only.** Approve only identified test hosts and review/revoke
  obsolete ADB authorizations. Host compromise or an inappropriate trust
  approval remains a risk; pairing is not a substitute for host/network policy.
- **Isolated network option.** Wireless debugging can be confined to an isolated test VLAN/SSID.
- **Physically controlled.** Kept on the test bench, not carried as a personal device.
- **Separately governed.** Enrolled in a **dedicated MDM group/policy** scoped to this device, so the
  exception never widens policy for the general fleet.

The proposed exception is narrow and purpose-bound, not risk-free. IT must
approve the device, host, network, data access, retention, and any policy
exception. Never expose ADB/CDP publicly or bypass a preventive control.

## 4. Recommended device setup checklist

For the operator provisioning the dedicated device:

- [ ] Use a **separate device**, not a personal/daily phone. If reprovisioning
      is required, obtain explicit authorization and preserve required data
      before a separately approved reset; resetting is not an onboarding step.
- [ ] Enrol in a **dedicated MDM group** that permits debugging features for this device only.
- [ ] Sign the device into the **demo/test** D365 environment (not production).
- [ ] Enable Developer Options → **USB debugging** (or **Wireless debugging** for cable-free use).
- [ ] On first host connection, **approve the RSA key prompt** ("Always allow from this computer") so
      only that host is trusted.
- [ ] Keep the device unlocked and awake during an approved run, within policy.
      Do not disable mandated lock/security controls. Record original settings:
      preflight can leave stay-awake enabled and stops Chrome; shared-fixture
      cleanup restores only its captured value. Verify settings after a run.
- [ ] (Optional) Confine wireless debugging to an **isolated test SSID/VLAN**.
- [ ] Record only the device identifiers required by IT in the private exception
      process; do not publish them. An exception does not guarantee compliance
      status or suppress every alert.
- [ ] Review local reports, screenshots, traces, logs, and record values before
      approved private sharing. Testkit bundling does not redact or upload them;
      the app still makes its normal service/product-telemetry calls.

## 5. What we are NOT asking for

- ❌ Not asking to enable debugging on users' primary/daily devices.
- ❌ Not asking to send the app or any credentials to a third-party/cloud service.
- ❌ Not asking for a fleet-wide policy change — the exception is scoped to named test devices.

## 6. Fallback if debugging cannot be permitted at all

If a customer's control is **preventive** (a hard block with no per-device exception possible), the
implemented testkit path is not available on that estate. Stop rather than
bypassing policy. Other accessibility/manual tooling has different capabilities
and is not an implemented fallback here. An ADB-free on-device relay is a design
target, not a supplied or certified runtime.

---

*Prepared for the Dynamics 365 Field Service Mobile Playwright Testkit.
For setup and recovery, follow the [quickstart](quickstart.md).*
