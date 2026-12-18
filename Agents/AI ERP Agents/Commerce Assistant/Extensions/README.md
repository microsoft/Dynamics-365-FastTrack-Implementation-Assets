# Commerce Assistant POS extension

Build and install the Commerce Assistant chat experience for Cloud POS or Windows Store Commerce.

## Prerequisites

- Windows and Visual Studio with MSBuild and the .NET development tools required by the [Store Commerce extension SDK](https://learn.microsoft.com/dynamics365/commerce/dev-itpro/pos-extension/pos-extension-overview), including .NET Framework 4.7.2 targeting support for the installers.
- Node.js and npm on `PATH`.
- Access to Commerce SDK NuGet packages matching the target Commerce release. This sample is built and tested with Commerce SDK **9.59.26259.5**.
- An activated POS device and a signed-in associate, with channel/product/customer/order data appropriate to the scenario.
- The [Azure resources](../AzureResources/README.md) deployed for your environment, with Commerce MCP enabled and accessible to the assistant.
- For returns, Commerce must expose `find_purchase_for_return`, `create_return_cart`, `process_return_refund`, and `suspend_return_cart` at the store MCP endpoint. An open shift, a device-bound session, and the associate's return permissions are required. Installing the POS sample does not add these server tools.

## Build

Run the build from the `Extensions` directory. If you encounter Windows path-length errors, copy the complete `Commerce Assistant` folder to a short path such as `C:\CommerceAssistant` and retry.

Supply the `apimGatewayUrl` returned by Azure deployment, without `/chat` or `/attachments`:

```powershell
.\Build-ExtensionArtifacts.ps1 `
    -ApimEndpoint "https://your-apim.azure-api.net/commerce-assistant" `
    -CommerceSdkPackagesVersion "<exact-sdk-version-for-your-release>"
```

The script restores dependencies and builds the CSU deployment ZIP and Windows Store Commerce installer. No separate build commands are required. Supply `-MSBuildPath` if automatic discovery cannot find your installation. `-BuildNumber` defaults to `1.0`; the package version combines the SDK's major and minor version with that build number. For example, `-CommerceSdkPackagesVersion "9.59.26259.5" -BuildNumber "1.52"` produces package version `9.59.1.52`.

Package restore requires access to the configured NuGet and npm feeds. If a corporate network blocks a feed or causes TLS errors, configure an approved reachable mirror through NuGet or MSBuild's `RestoreSources` setting before running the script; do not disable certificate validation.

Do not put keys, credentials, query strings, or fragments in the endpoint URL. Use the same endpoint, SDK version, and package version for CSU and Windows packages.

## Generated artifacts and installation

The package identity is `Contoso.PosExtensions`. Do not install it beside another package using that identity.

The build script reports the generated files:

| Output | Use |
| --- | --- |
| `ScaleUnit\bin\Release\netstandard2.0\CloudScaleUnitExtensionPackage.zip` | Deploy to the CSU for Cloud POS and Windows Store Commerce. |
| `StoreCommerce.Installer\bin\Release\net472\Contoso.PosExtensions.StoreCommerce.Installer.exe` | Install on Windows Store Commerce devices in addition to the CSU package. |

For Commerce environments managed through Power Platform admin center, upload the generated CSU ZIP through your approved Commerce extension-asset process, then apply that exact asset to the target CSU. Do not upload a source ZIP or the Windows installer archive as the CSU asset.

For Windows Store Commerce, keep the generated installer and companion files together and follow the SDK installation procedure (including elevation where required). Cloud POS does not require the Windows installer. Reopen POS and sign in after deployment.

Configure authentication and allowed POS origins using the [Azure deployment guide](../AzureResources/README.md). For Windows Store Commerce, also allow `https://local.storecommerce.dynamics.com` in the gateway's CORS settings.

## Shifts and cash

The **Shifts** view and chat cards use the same `StoreMcpClient.ts` and POS
session as returns. The client derives `/mcp/store` from the register's Retail
Server URL, not from `-ApimEndpoint`. No second build parameter is required.
Allow the POS origin and worker/device headers on Retail Server. The store must
already expose the following tools; this extension does not install them:

| Scenario | Commerce store MCP tools |
| --- | --- |
| Shift list and X/Z reports | `get_store_shifts`, `get_shift_report` |
| Safes and cash forms | `get_safe_snapshot`, `get_cash_management_options`, `record_cash_movement` |
| Review, reconcile and undo | `manage_cash_reconciliation` |
| Full or blind close | `close_shift` |

Use an activated device and test accounts with the appropriate store, shift,
cash and report permissions. The sample relies on private POS host APIs for
Retail Server discovery and device authentication. Check compatibility after upgrades.

When upgrading, deploy the POS packages and [update the assistant instructions](../AzureResources/docs/update-assistant-instructions.md).
Restrict the model's tool access in your service configuration: keep
`record_cash_movement`, `close_shift` and `manage_cash_reconciliation` off
the model's tool list. POS calls these directly; the reconciliation tool
supports writes as well as reads. Instructions alone do not enforce this.
See [Manage shifts and cash](../docs/using-commerce-assistant.md#manage-shifts-and-cash).

## Returns integration

The `showReturnPurchase` POS action accepts `details.orderReference` (a receipt,
sales order or invoice number, 1-50 characters). Optional `returnLines` proposes up
to 100 unique lines with a positive `lineNumber` and `quantity`, and optional
`reasonCodeId`, `subReasonCodeId`, and `reasonCodeInput` (up to 100 characters).
POS checks proposed lines and reasons against the purchase; it never trusts
model-written amounts. Mirror the action's full schema from
`Pos\Extend\Agent\posActionCatalogue.ts` if you customize the instructions.

| Source | Purpose |
| --- | --- |
| `Pos\Create\SideChatPanel\ReturnCards.tsx` | Quantity/reason selection, confirmations, refund outcomes, and receipt preview/printing. |
| `Pos\Extend\Agent\ReturnsHelper.ts` | Purchase/invoice lookup and confirmed return, refund, suspend and POS-handoff operations. |
| `Pos\Extend\Agent\StoreMcpClient.ts` | Authenticated JSON-RPC calls to the current Retail Server's `/mcp/store` endpoint. |
| `Pos\Extend\Agent\PosSession.ts` | Invalidates pending return and shift callbacks on sign-out or terminal lock. |

Returns tools take their store and register from the authenticated session, so POS
calls them without a `channelId`. Configure the current Retail Server to allow
your POS origin and the worker/device authentication headers. No additional APIM
endpoint or subscription key is required for these direct store-tool calls.

Update the deployed
[assistant instructions](../AzureResources/docs/update-assistant-instructions.md)
as well as the POS packages when upgrading an existing deployment. The supplied
instructions route returns to the card rather than asking the model to refund.
An instruction is not an authorization boundary: if the agent's MCP connection
exposes `create_return_cart`, `process_return_refund` or `suspend_return_cart`,
deny those write tools to the model through your service/tool configuration.
Only the associate-confirmed POS card should invoke them.

The persistent panel's DOM hosting and the private
`window.Commerce.Authentication.AuthenticationProviderManager` device-token API
are unsupported sample dependencies, not supported POS extensibility contracts.
See the [returns usage and limitations](../docs/using-commerce-assistant.md#return-items).

## Validate changes

After building to restore dependencies, run the focused returns and shift regression suites
from `Extensions`:

```powershell
node --test Tests\returns.test.cjs Tests\shifts.test.cjs
```

For a React type check:

```powershell
Set-Location Pos\Create\SideChatPanel
npx --no-install tsc -p app.tsconfig.json
```

## Next step

Follow [Configure and use Commerce Assistant](../docs/using-commerce-assistant.md)
to try product search, cart suggestions, shifts and cash, returns, counter orders, and customer-order lookup.
