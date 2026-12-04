# Field Service Mobile Automated Testkit - Beta quickstart

The starter uses an existing downloaded Booking. It changes device connectivity
but does not create, edit, save, or delete business records.

## Install

Use the supplied source checkout or clone the public repository once available.
Select the supplied immutable version before installing.

```powershell
git clone https://github.com/jaduplesms/field-service-mobile-automated-testkit.git
Set-Location field-service-mobile-automated-testkit
git checkout v0.1.0-beta.1
npm ci
```

The repository/tag must exist before these clone/checkout commands can succeed.
For a supplied source export, extract it and start at `npm ci`.
Use Windows, the Node version required by `package.json`, and `adb` on PATH
(or `$env:ADB` pointing to adb.exe). No Appium or Playwright browser installation
is required by the Android/CDP path.

## Configure

```powershell
Copy-Item config\fixture.example.json config\fixture.local.json
notepad config\fixture.local.json
$env:FSM_FIXTURE_CONFIG = (Resolve-Path config\fixture.local.json).Path
```

Do not overwrite an existing local file. Set `org.url` to the hostname of the
environment already signed into the app, without `https://`.
The [configuration guide](customer-configuration.md) explains every field group.
The starter only needs that hostname and a usable Booking in the rendered list;
leave lifecycle mutation disabled and other scenario placeholders unchanged.
No Azure login or separate Dataverse token is needed for the starter.

## Prepare the device

Use a dedicated non-production Android test device with USB debugging authorized,
unlocked, and awake. Install and sign in to
[Field Service Mobile](https://play.google.com/store/apps/details?id=com.microsoft.crm.crmphone.fieldServices).
Enable remote debugging for model-driven apps in the app.

The signed-in user must have a mobile offline profile with a Booking already
downloaded. Start on its Bookings list without blocking dialogs or unsaved
changes. The starter expects an English form with the standard Duration input
on its initial tab. See [device guidance](test-device-debugging-exception.md).

```powershell
adb devices -l
$env:DEVICE_SERIAL = "<SERIAL_FROM_ADB_DEVICES>"
```

Replace the placeholder with the first column from `adb devices -l`.
The serial is optional with one ready device and required to select between
multiple devices. Do not select or operate a personal/daily-driver device.

## Run and inspect

Record approved original stay-awake and network settings first.
Readiness can foreground the app, request stay-awake, and stop Chrome; it does
not automatically restore its stay-awake request.

```powershell
npm run preflight:smoke
npm run sync:wait
npm run test:partner
npm run test:report
```

Run commands individually and stop at the first failure. The starter opens a
rendered Booking row, focuses Duration without changing its value, disconnects
and reconnects the Android network, then returns to the Booking list.
Verify the app is usable and restore original approved device settings afterward.
Network restore enables Wi-Fi/mobile data rather than restoring arbitrary radio
preferences. A Connected label does not prove a record is downloaded.

The test and reports are local. Review screenshots, traces, URLs, and values
before sharing. To package one reviewed persistent run:

```powershell
npm run evidence:bundle -- --include "local-artifacts\runs\<REVIEWED_RUN_ID>"
```

Replace the run placeholder. Bundling is not anonymization and does not upload.
For authoring, copy `tests\partner-starter.spec.mjs` within `tests`, keeping the
shared fixture, public API imports, assertions, and unconditional restoration.
Do not run bare `npm test`: other scenarios can write business data.

## Troubleshooting

| Problem | Action |
|---|---|
| Missing config or placeholder hostname | Edit `config\fixture.local.json`; never substitute a sample as a working environment. |
| npm cannot download dependencies | The lockfile uses a Microsoft-hosted feed. Use an authorized package cache or review the package source; never weaken TLS or bypass policy. |
| Missing/unauthorized/ambiguous device | Check USB authorization and `adb devices -l`; explicitly select the dedicated device when necessary. |
| WebView unavailable | Enable app remote debugging, foreground the app, and close competing debugging sessions. |
| Booking unavailable | Verify the selected view/date, user assignment, offline profile and completed download. |
| Duration differs | Adapt the focused spec to the actual rendered control; do not remove its assertions. |
| Interruption or failed recovery | Restore approved network/stay-awake settings, check unsaved changes and preserve local failure evidence. |

Use the [handbook](user-manual.html) and its
[canonical guide](manual/user-guide.md) for detailed contracts.
