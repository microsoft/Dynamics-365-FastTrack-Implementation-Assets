#!/usr/bin/env python3
"""
Packs Managed and Unmanaged Dataverse Solution .zip archives for
Screen-Lock Presence Guard (PCF Control + HTML Web Resource + Environment Variables).
"""
from pathlib import Path
import zipfile

REPO_ROOT = Path(__file__).resolve().parent.parent
PCF_OUT = REPO_ROOT / "src" / "pcf" / "out" / "controls" / "ScreenLockPresenceGuard"
WEBRESOURCE_HTML = REPO_ROOT / "src" / "webresource" / "ccg_screenlock_guard.html"
SOLUTIONS_DIR = REPO_ROOT / "solutions"

SOLUTION_UNIQUE_NAME = "ScreenLockPresenceGuard"
SOLUTION_DISPLAY_NAME = "Screen-Lock Presence Guard for Contact Center"
SOLUTION_VERSION = "1.0.0.0"
PUBLISHER_UNIQUE = "ContactCenterGuard"
PUBLISHER_DISPLAY = "Contact Center Guard"
PUBLISHER_PREFIX = "ccg"
OPTION_PREFIX = "72410"

CONTROL_NAME = "ccg_ContactCenter.ScreenLockPresenceGuard"
WR_NAME = "ccg_screenlock_guard.html"
WR_GUID = "4b7c8910-81e2-4c9a-9f12-000d3aa72410"

CONTENT_TYPES_XML = (
    '<?xml version="1.0" encoding="utf-8"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="xml" ContentType="text/xml" />'
    '<Default Extension="js" ContentType="application/octet-stream" />'
    '<Default Extension="html" ContentType="application/octet-stream" />'
    '<Default Extension="txt" ContentType="application/octet-stream" />'
    f'<Override PartName="/Controls/{CONTROL_NAME}/ControlManifest.xml" ContentType="application/octet-stream" />'
    "</Types>"
)


def build_solution_xml(managed: int) -> str:
    return f"""<?xml version="1.0" encoding="utf-8"?>
<ImportExportXml version="9.1.0.643" SolutionPackageVersion="9.1" languagecode="1033" generatedBy="CrmLive" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <SolutionManifest>
    <UniqueName>{SOLUTION_UNIQUE_NAME}</UniqueName>
    <LocalizedNames>
      <LocalizedName description="{SOLUTION_DISPLAY_NAME}" languagecode="1033" />
    </LocalizedNames>
    <Descriptions>
      <Description description="Automatically transitions Dynamics 365 Contact Center representative presence to Away on workstation screen lock and restores prior presence after a configurable unlock grace buffer." languagecode="1033" />
    </Descriptions>
    <Version>{SOLUTION_VERSION}</Version>
    <Managed>{managed}</Managed>
    <Publisher>
      <UniqueName>{PUBLISHER_UNIQUE}</UniqueName>
      <LocalizedNames>
        <LocalizedName description="{PUBLISHER_DISPLAY}" languagecode="1033" />
      </LocalizedNames>
      <Descriptions>
        <Description description="Community accelerators for Dynamics 365 Contact Center" languagecode="1033" />
      </Descriptions>
      <EMailAddress xsi:nil="true"></EMailAddress>
      <SupportingWebsiteUrl xsi:nil="true"></SupportingWebsiteUrl>
      <CustomizationPrefix>{PUBLISHER_PREFIX}</CustomizationPrefix>
      <CustomizationOptionValuePrefix>{OPTION_PREFIX}</CustomizationOptionValuePrefix>
      <Addresses>
        <Address>
          <AddressNumber>1</AddressNumber>
          <AddressTypeCode>1</AddressTypeCode>
          <City xsi:nil="true"></City>
          <County xsi:nil="true"></County>
          <Country xsi:nil="true"></Country>
          <Fax xsi:nil="true"></Fax>
          <FreightTermsCode xsi:nil="true"></FreightTermsCode>
          <ImportSequenceNumber xsi:nil="true"></ImportSequenceNumber>
          <Latitude xsi:nil="true"></Latitude>
          <Line1 xsi:nil="true"></Line1>
          <Line2 xsi:nil="true"></Line2>
          <Line3 xsi:nil="true"></Line3>
          <Longitude xsi:nil="true"></Longitude>
          <Name xsi:nil="true"></Name>
          <PostalCode xsi:nil="true"></PostalCode>
          <PostOfficeBox xsi:nil="true"></PostOfficeBox>
          <PrimaryContactName xsi:nil="true"></PrimaryContactName>
          <ShippingMethodCode>1</ShippingMethodCode>
          <StateOrProvince xsi:nil="true"></StateOrProvince>
          <Telephone1 xsi:nil="true"></Telephone1>
          <Telephone2 xsi:nil="true"></Telephone2>
          <Telephone3 xsi:nil="true"></Telephone3>
          <TimeZoneRuleVersionNumber xsi:nil="true"></TimeZoneRuleVersionNumber>
          <UPSZone xsi:nil="true"></UPSZone>
          <UTCOffset xsi:nil="true"></UTCOffset>
          <UTCConversionTimeZoneCode xsi:nil="true"></UTCConversionTimeZoneCode>
        </Address>
      </Addresses>
    </Publisher>
    <RootComponents>
      <RootComponent type="61" schemaName="{WR_NAME}" behavior="0" />
      <RootComponent type="66" schemaName="{CONTROL_NAME}" behavior="0" />
    </RootComponents>
    <MissingDependencies />
  </SolutionManifest>
</ImportExportXml>
"""


CUSTOMIZATIONS_XML = f"""<?xml version="1.0" encoding="utf-8"?>
<ImportExportXml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Entities />
  <Roles />
  <Workflows />
  <FieldSecurityProfiles />
  <Templates />
  <EntityMaps />
  <EntityRelationships />
  <OrganizationSettings />
  <optionsets />
  <CustomControls>
    <CustomControl>
      <Name>{CONTROL_NAME}</Name>
      <FileName>/Controls/{CONTROL_NAME}/ControlManifest.xml</FileName>
    </CustomControl>
  </CustomControls>
  <SolutionPluginAssemblies />
  <SdkMessageProcessingSteps />
  <ServiceEndpoints />
  <AppModuleSiteMaps />
  <AppModules />
  <EntityDataProviders />
  <CanvasApps />
  <Connectors />
  <connectionreferences />
  <environmentvariabledefinitions>
    <environmentvariabledefinition schemaname="ccg_ScreenLockTargetPresence">
      <defaultvalue>Away - Workstation Locked</defaultvalue>
      <description default="Exact Presence Text of the custom Away presence applied on workstation lock (falls back automatically to Appear away if not found).">
        <label description="Exact Presence Text of the custom Away presence applied on workstation lock (falls back automatically to Appear away if not found)." languagecode="1033" />
      </description>
      <displayname default="Screen-Lock Target Presence Text">
        <label description="Screen-Lock Target Presence Text" languagecode="1033" />
      </displayname>
      <introducedversion>1.0.0.0</introducedversion>
      <iscustomizable>1</iscustomizable>
      <isrequired>0</isrequired>
      <secretstore>0</secretstore>
      <type>100000000</type>
    </environmentvariabledefinition>
    <environmentvariabledefinition schemaname="ccg_ScreenLockUnlockGraceSeconds">
      <defaultvalue>10</defaultvalue>
      <description default="Seconds to wait after workstation unlock before restoring previous presence (allows agent to put headset back on or click Stay Away).">
        <label description="Seconds to wait after workstation unlock before restoring previous presence (allows agent to put headset back on or click Stay Away)." languagecode="1033" />
      </description>
      <displayname default="Screen-Lock Unlock Grace Seconds">
        <label description="Screen-Lock Unlock Grace Seconds" languagecode="1033" />
      </displayname>
      <introducedversion>1.0.0.0</introducedversion>
      <iscustomizable>1</iscustomizable>
      <isrequired>0</isrequired>
      <secretstore>0</secretstore>
      <type>100000000</type>
    </environmentvariabledefinition>
    <environmentvariabledefinition schemaname="ccg_ScreenLockAllowAsyncChat">
      <defaultvalue>false</defaultvalue>
      <description default="Set to true to also switch agents from Busy to Away on screen lock when they have active non-voice async sessions (0 active voice calls).">
        <label description="Set to true to also switch agents from Busy to Away on screen lock when they have active non-voice async sessions (0 active voice calls)." languagecode="1033" />
      </description>
      <displayname default="Screen-Lock Allow Async Chat Transition">
        <label description="Screen-Lock Allow Async Chat Transition" languagecode="1033" />
      </displayname>
      <introducedversion>1.0.0.0</introducedversion>
      <iscustomizable>1</iscustomizable>
      <isrequired>0</isrequired>
      <secretstore>0</secretstore>
      <type>100000000</type>
    </environmentvariabledefinition>
  </environmentvariabledefinitions>
  <WebResources>
    <WebResource>
      <WebResourceId>{{{WR_GUID}}}</WebResourceId>
      <Name>{WR_NAME}</Name>
      <DisplayName>Screen-Lock Presence Guard (HTML)</DisplayName>
      <Description>Standalone HTML Web Resource alternative for Screen-Lock Presence Guard</Description>
      <WebResourceType>1</WebResourceType>
      <IntroducedVersion>1.0.0.0</IntroducedVersion>
      <IsEnabledForMobileClient>0</IsEnabledForMobileClient>
      <IsAvailableForMobileOffline>0</IsAvailableForMobileOffline>
      <IsCustomizable>1</IsCustomizable>
      <CanBeDeleted>1</CanBeDeleted>
      <IsHidden>0</IsHidden>
      <FileName>/WebResources/{WR_NAME}</FileName>
    </WebResource>
  </WebResources>
  <Languages>
    <Language>1033</Language>
  </Languages>
</ImportExportXml>
"""


def write_package(out_zip: Path, managed: int) -> None:
    manifest_bytes = (PCF_OUT / "ControlManifest.xml").read_bytes()
    bundle_bytes = (PCF_OUT / "bundle.js").read_bytes()
    license_file = PCF_OUT / "bundle.js.LICENSE.txt"
    html_bytes = WEBRESOURCE_HTML.read_bytes()

    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", CONTENT_TYPES_XML.encode("utf-8"))
        zf.writestr("solution.xml", build_solution_xml(managed).encode("utf-8"))
        zf.writestr("customizations.xml", CUSTOMIZATIONS_XML.encode("utf-8"))
        zf.writestr(f"Controls/{CONTROL_NAME}/ControlManifest.xml", manifest_bytes)
        zf.writestr(f"Controls/{CONTROL_NAME}/bundle.js", bundle_bytes)
        if license_file.exists():
            zf.writestr(f"Controls/{CONTROL_NAME}/bundle.js.LICENSE.txt", license_file.read_bytes())
        zf.writestr(f"WebResources/{WR_NAME}", html_bytes)


def main() -> None:
    import sys
    SOLUTIONS_DIR.mkdir(parents=True, exist_ok=True)
    unmanaged_zip = SOLUTIONS_DIR / "ScreenLockPresenceGuard_1_0_0_0_unmanaged.zip"
    write_package(unmanaged_zip, managed=0)
    print(f"Created {unmanaged_zip.name} ({unmanaged_zip.stat().st_size} bytes)")
    if "--include-managed" in sys.argv:
        managed_zip = SOLUTIONS_DIR / "ScreenLockPresenceGuard_1_0_0_0_managed.zip"
        write_package(managed_zip, managed=1)
        print(f"Created {managed_zip.name} ({managed_zip.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
