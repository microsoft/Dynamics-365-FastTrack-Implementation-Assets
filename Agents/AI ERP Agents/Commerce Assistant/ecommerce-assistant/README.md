# Ecommerce assistant

Adds the Commerce Assistant chat to a Dynamics 365 Commerce **online storefront**.

It reuses your **existing** Commerce Assistant backend, adds **one new API** and changes nothing else.

| | |
| --- | --- |
| ⏱ **Time** | About 45 minutes |
| ✅ **You need** | An existing Commerce Assistant backend ([set it up first](../AzureResources/README.md)) · LCS access · Commerce headquarters access · Site Builder access · PowerShell 7.2+ and Azure CLI, already signed in |
| 🚫 **You don't need** | POS URLs, a publisher email or any new Azure resources |

## What changes

| ➕ Added | 🔒 Not touched |
| --- | --- |
| APIM API `commerce-assistant-ecommerce` (one `POST /chat`) | Every existing APIM API, including POS |
| Shopper prompt saved as a new file `ecommerce/<hash>/…` in the existing private container | POS prompt, Storage, Foundry, Search and role assignments |
| The `commerce-assistant` storefront module and one Site Builder fragment | The original `deploy.ps1` and `azuredeploy.json` |

## The 6 steps

1. [Turn on MCP in LCS](#step-1--turn-on-commerce-mcp-in-lcs)
2. [Fill in your values](#step-2--fill-in-your-values)
3. [Deploy the API](#step-3--deploy-the-api)
4. [Add the chat to your site](#step-4--add-the-chat-to-your-site)
5. [Allow the API in Site Builder](#step-5--allow-the-api-in-site-builder)
6. [Test](#step-6--test)

---

## Step 1 — Turn on Commerce MCP in LCS

1. In **LCS**, open your project, then your environment.
2. Open the **Commerce Scale Unit** details page.
3. Select **Enable MCP**. If the button says **Disable MCP**, it's already on.
4. Copy the CSU's **Retail Server URL** host, for example `<csu-id>-rs.<region>.commerce.dynamics.com`.

![LCS Commerce Scale Unit page with Enable MCP](docs/images/01-lcs-enable-mcp.png)

> ⚠️ MCP can be on for only **one CSU per environment**. Pick the CSU your storefront uses.

Then get the **online channel record ID**:

5. In Commerce headquarters, go to **Retail and Commerce > Channels > Online stores**.
6. Select your online store and copy its record ID.

**✅ Done when** you have this URL:

```text
https://<retail-server-host>/mcp?channelId=<online-channel-record-id>
```

More: [Commerce MCP on Microsoft Learn](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#self-service-enablement-on-a-commerce-scale-unit)

---

## Step 2 — Fill in your values

```powershell
cd ".\ecommerce-assistant\AzureResources"
Copy-Item .\ecommerce.config.example.json .\ecommerce.local.json
```

Edit `ecommerce.local.json`. Git ignores it, so your values stay local.

| Setting | Where to find it |
| --- | --- |
| `subscriptionId`, `tenantId` | The subscription that holds your existing backend |
| `resourceGroup` | The existing backend's resource group (default `<csu-id>-mcprg`) |
| `apimServiceName` | The APIM in that group (default `<csu-id>-apim`, or `<csu-id>-<suffix>-apim`) |
| `storageAccountName` | The storage account in that group |
| `assistantContainerName` | Keep `assistant-config` (or `assistant-config-<suffix>` if the backend used a suffix) |
| `foundryAccountName`, `foundryProjectName` | The Foundry account and project in that group |
| `modelDeploymentName` | Foundry project > **Models + endpoints** |
| `mcpServerUrl` | The URL from Step 1 |
| `storefrontOrigins` | Your **storefront** address, scheme and host only, e.g. `["https://www.contoso.com"]`. Not the Site Builder URL. No path, no trailing `/`. |
| `enableGuestAccess` | `true` lets signed-out shoppers chat |
| `identityProfiles` | Your shopper sign-in (Azure AD B2C or External ID). See [Shopper sign-in](docs/shopper-sign-in.md). |

Keep the other settings as they are in the example.

![Existing backend resource group showing the resource names](docs/images/02-azure-resource-group.png)

---

## Step 3 — Deploy the API

Run these one at a time from `ecommerce-assistant\AzureResources`:

```powershell
# 1. Check offline. No Azure calls.
.\deploy.ps1 -ConfigFile .\ecommerce.local.json -PlanOnly

# 2. Preview in Azure. Nothing changes.
.\deploy.ps1 -ConfigFile .\ecommerce.local.json -WhatIfDeployment

# 3. Deploy the add-on.
.\deploy.ps1 -ConfigFile .\ecommerce.local.json
```

Copy the endpoint it prints:

```text
Optional e-commerce API: https://<apim-name>.azure-api.net/commerce-assistant-ecommerce/chat
```

**✅ Done when** in the Azure portal:

- APIM > **APIs** shows **Ecommerce Chat Assistant** next to your existing API.
- Its **chat** operation policy lists your storefront under **CORS > allowed origins**.

![APIM APIs list with the new Ecommerce Chat Assistant API](docs/images/03-apim-ecommerce-api.png)
![Chat operation policy with the storefront URL in CORS allowed origins](docs/images/04-apim-cors-origins.png)

> 💡 **Adding another storefront later?** Rerun step 3 with **every** origin you need:
> `.\deploy.ps1 -ConfigFile .\ecommerce.local.json -StorefrontOrigins @("https://www.contoso.com", "https://b2b.contoso.com")`

---

## Step 4 — Add the chat to your site

First make sure the `commerce-assistant` module is in your deployed e-commerce package. See [Build the module](#build-the-module-developers).

1. In **Site Builder**, open your site > **Fragments** > **New**.
2. Pick the **Commerce assistant** module and give the fragment a name.
3. Set **APIM chat endpoint** to the URL from Step 3.
4. **Save** > **Finish editing** > **Publish**.
5. Open the site's **Header** fragment. Add your new fragment to it.
6. Remove any older chat fragment from the header.
7. **Save** > **Finish editing** > **Publish**.

![Commerce assistant fragment with the APIM chat endpoint](docs/images/05-site-builder-endpoint.png)
![Header fragment containing the Commerce assistant fragment](docs/images/06-site-builder-header.png)

**✅ Done when** the chat button shows on every page that uses the header.

> 🔁 Each site is separate (for example B2C and B2B). Repeat Steps 4 and 5 for each one.

---

## Step 5 — Allow the API in Site Builder

Without this, the browser blocks the chat with:
`Refused to connect because it violates the document's Content Security Policy`.

1. In **Site Builder**, open **Site settings > Extensions**.
2. Select the **Content security policy** tab.
3. Under **connect-src**, select **Add**.
4. Enter the APIM host **only**: `https://<apim-name>.azure-api.net`
5. Keep the existing entries. **Save and publish**.

![Content security policy tab with the APIM host under connect-src](docs/images/07-site-builder-csp-connect-src.png)

More: [Manage CSP on Microsoft Learn](https://learn.microsoft.com/en-us/dynamics365/commerce/dev-itpro/manage-csp)

---

## Step 6 — Test

1. Open the **live storefront** (not the Site Builder preview).
2. Select the chat button and ask: *"Show me jackets."*
3. You should see products.

| What you see | What to do |
| --- | --- |
| CSP error in the browser console | Do Step 5 for **this** site |
| CORS error | `storefrontOrigins` must match the storefront address exactly. Fix it and rerun Step 3. |
| `401` | The shopper token was rejected. Check `identityProfiles` ([Shopper sign-in](docs/shopper-sign-in.md)). |
| Signed-out shoppers get no answer | Set `enableGuestAccess` to `true` and rerun Step 3 |
| `409` | Start a new chat |
| No chat button | Check the header fragment is published and the package is deployed |

---

## Build the module (developers)

Pinned to Commerce SDK **1.61.0** and modules **9.61.1**. Uses the public npm registry.

```powershell
cd .\ecommerce-assistant
yarn install --frozen-lockfile --ignore-scripts
yarn build
yarn test:ci
yarn lint
yarn msdyn365 validate ./
```

- **Existing SDK app?** Copy only `src/modules/commerce-assistant` into its `src/modules`, then build, test and validate that app.
- **Package and deploy:** [e-commerce packaging guidance](https://learn.microsoft.com/en-us/dynamics365/commerce/e-commerce-extensibility/package-deploy)
- **Local preview:** `yarn start`, then open `https://localhost:4000/modules?type=commerce-assistant`

---

## More detail

| Topic | Page |
| --- | --- |
| Every config setting, prompt changes, updates and recovery | [Backend reference](docs/backend-reference.md) |
| Shopper tokens, HQ jobs 1110/1070, cart context, test limits | [Shopper sign-in](docs/shopper-sign-in.md) |
| Backend tests | `pwsh -NoProfile -File .\AzureResources\tests\Test-EcommerceCapability.ps1` |

This is a sample. Keep the included [license](LICENSE) and Microsoft source notices.
