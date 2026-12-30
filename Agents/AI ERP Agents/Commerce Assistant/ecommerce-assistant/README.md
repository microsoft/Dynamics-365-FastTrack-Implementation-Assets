# Ecommerce assistant

Adds the Commerce Assistant chat to a Dynamics 365 Commerce **online storefront**.

This guide covers **internal development and test storefronts** under the bundled
[license](LICENSE): access is limited to employees and consultants, a valid
Dynamics 365 Commerce subscription is required, and transactions must be simulated
tests, not actual payments. It does not authorize a public customer deployment.

It reuses your **existing** Commerce Assistant backend, adds **one new API** and changes nothing else.

| | |
| --- | --- |
| ⏱ **Time** | About 45 minutes |
| ✅ **You need** | The Commerce Assistant backend: existing, or deployed in the same run ([backend guide](../AzureResources/README.md)) · LCS access · Commerce headquarters access · Site Builder access · PowerShell 7.2+ and Azure CLI, already signed in |
| 🚫 **You don't need** | POS URLs, a publisher email or any new Azure resources |

## What changes

| ➕ Added | 🔒 Not touched |
| --- | --- |
| APIM API `commerce-assistant-ecommerce` (one `POST /chat`) | Every existing APIM API, including POS |
| Shopper prompt saved as a new file `ecommerce/<hash>/…` in the existing private container | POS prompt, Storage, Foundry, Search and role assignments |
| The `commerce-assistant` storefront module and one Site Builder fragment | The POS chat API (unless you also pass POS values) |

## Deployment components

![Ecommerce assistant module calling API Management and Microsoft Foundry, with private instructions in Blob Storage and Commerce MCP tools hosted in the Commerce environment](docs/images/01-ecommerce-deployment-components.png)

The **ecommerce-assistant module** calls APIM, which validates supplied shopper access
tokens and calls Foundry using managed identity. Foundry invokes the **Commerce MCP
server hosted in your Commerce environment**. The validated shopper token is included
only in that fixed MCP tool configuration; it is not the credential used to call
Foundry. Approved guest requests omit the MCP authorization header.
Discovery adds a pseudonymous `assistant_context` URL parameter to isolate tool
manifest caches. It contains a scoped hash, not a raw shopper identifier or token;
govern upstream URL logs accordingly and never log credentials or shopper data.

APIM reads the assistant instructions from private Blob Storage. This diagram shows
the e-commerce chat flow only, not a POS integration or a separate MCP hosting service.
Each API configuration selects its own storefront channel and prompt. Use distinct
`apiId` values, such as `commerce-assistant-ecommerce-b2c` and
`commerce-assistant-ecommerce-b2b`, to deploy both on the same APIM with the same MCP
host. Set `shopperMode: "business"` for the B2B instructions and product-only guest
access; the default consumer mode preserves the consumer workflow. Business
purchases select only organizations, distributors and catalogs returned by
authorized Commerce tools. Business mode uses the distinct APIM display name
**Ecommerce Chat Assistant (B2B)**.

The gateway requires current organization/distributor discovery before catalog
selection. The selected channel/account/catalog is passed as model guidance;
Commerce enforces entitlement, not a match to this recorded choice. Deterministic
execution binding requires a separately agreed MCP execution proxy or contract.
Organizations sharing identical supported selectors cannot be distinguished.

The example configures 100 requests per minute for guests and authenticated
shoppers, with a separate 100/minute aggregate API budget and a shared
100/minute model budget across these APIs on the same gateway. Verify the
model deployment's provider-side request and token quotas separately.
Tool execution does not pause for technical decisions: the assistant asks for
ordinary confirmation in chat when needed, including current purchase terms
before placing an order or charging payment. This is model-guided confirmation,
not gateway-enforced transaction consent.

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
cd ".\AzureResources"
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
| `discoverTools` | Keep `true` for full native tool discovery; required for business mode. |
| `identityProfiles` | Verified shopper access-token settings (Azure AD B2C or External ID). See [Shopper sign-in](#shopper-sign-in). |

Keep the other settings as they are in the example.

With discovery enabled, `authenticatedTools` is **not an enforced allowlist**.
Consumer guest `allowedTools` is also ignored; business guests retain the fixed
public-product subset. Use restrictive mode only for consumer tool allowlisting.

### Shopper sign-in

Follow [Commerce MCP authenticated-workflow setup](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#set-up-commerce-mcp-for-authenticated-workflows-for-existing-dynamics-365-commerce-e-commerce-customers)
for your storefront's **delegated access token**, not an ID token or POS token.

- For B2C in HQ, use **Microsoft Entra ID B2C (access_token)** and a
  **Confidential / Customer** shopper relying party. The online-store profile
  needs its sign-in policy, full delegated API scope, validated application-secret
  reference and store mapping. Keep secrets in the supported secret store, never
  in this module or configuration committed to Git.
- Set `identityProfiles` in the example JSON to the verified `discoveryUrl`,
  `issuer`, API `audience`, delegated `requiredScope` permission and, for B2C,
  approved `policyClaim`/`policy`. Do not copy another environment's values.
- After profile/store changes, run distribution jobs **1110** and **1070**,
  confirm success, then sign in again.

The module uses `context.request.user.token`; a signed-in header alone does not
prove that token is available. If it is missing, fix the storefront/HQ setup.
A supplied invalid token returns 401, never guest fallback. Do not disable
validation or log tokens to work around it.

---

## Step 3 — Deploy the API

Run these one at a time from the shared `AzureResources` folder. It is the same `deploy.ps1` that deploys the POS assistant:

```powershell
# 1. Check offline. No Azure calls.
.\deploy.ps1 -EcommerceConfigFile .\ecommerce.local.json -PlanOnly

# 2. Preview in Azure. Nothing changes.
.\deploy.ps1 -EcommerceConfigFile .\ecommerce.local.json -EcommerceWhatIf

# 3. Deploy the add-on.
.\deploy.ps1 -EcommerceConfigFile .\ecommerce.local.json
```

> 🆕 **No backend yet?** Pass POS values too, and one run deploys both:
> `.\deploy.ps1 -ParametersFile .\azuredeploy.parameters.json -EcommerceConfigFile .\ecommerce.local.json`
> E-commerce resource names you leave blank are filled from that run.

Copy the endpoint it prints:

```text
Optional e-commerce API: https://<apim-name>.azure-api.net/commerce-assistant-ecommerce/chat
```

**✅ Done when** in the Azure portal:

- APIM > **APIs** shows **Ecommerce Chat Assistant** next to your existing API.
- Its **chat** operation policy lists your storefront under **CORS > allowed origins**.


> 💡 **Adding another storefront later?** Rerun step 3 with **every** origin you need:
> `.\deploy.ps1 -EcommerceConfigFile .\ecommerce.local.json -StorefrontOrigins @("https://www.contoso.com", "https://b2b.contoso.com")`
>
> Those storefronts must use the **same configured Commerce endpoint and online channel**.
> A different storefront channel needs a separate configuration with a distinct
> `apiId`. Rerunning the same API ID updates that API; adding CORS origins alone
> does not create another API or change its storefront channel guard.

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

Leave **Synchronize the storefront cart** off for the example's discovery mode
(`discoverTools: true`). Only the older restrictive mode needs this setting
(`useStorefrontCart: true`) to load and refresh the SDK cart; it is off by default.

![Commerce assistant fragment with the APIM chat endpoint](docs/images/05-site-builder-endpoint.png)
![Header fragment containing the Commerce assistant fragment](docs/images/06-site-builder-header.png)

**✅ Done when** the chat button shows on every page that uses the header.

> 🔁 Each site is separate (for example B2C and B2B). Repeat Steps 4 and 5 for each one.
> Reuse an endpoint only for sites on its configured channel; use a separate
> channel-bound backend for sites on a different channel.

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

1. Open the **published internal test storefront** (not the Site Builder preview).
2. Select the chat button and ask: *"Show me jackets."*
3. You should see products.
4. Ask a follow-up and confirm proposed actions through ordinary chat messages.
   There are no technical decision buttons or raw tool arguments. Before
   a simulated test purchase, check the items, quantities, total, delivery and
   payment terms; adding an item is not confirmation to place an order. Use only
   test payment details and never process an actual transaction.

Start a new chat after upgrading from the old tool-pause workflow. Existing
conversation handles are intentionally invalidated rather than automatically
executing pending actions.

Discovery mode uses an **assistant-managed cart**; the module does not need to
pass a cart ID. A hosted payment link is not proof of order placement. After
external checkout, use the actual confirmation number from the confirmation
page/email if no receipt reached the chat. Guest order lookup also requires the
order email requested by Commerce; signed-in order lookup uses the validated
shopper token and the tools available for that shopper.

For signed-in B2B, choose an entitled catalog before product/cart/checkout operations.
Order-history reads can run first, but an old order may not contain its catalog.
Switching organization, outlet or distributor requires a fresh selection; never
reuse another outlet's prices or cart assumptions. B2C has no business catalog
selection step. Imported tool inventory is not a guarantee of authorization.

The assistant-managed cart is separate from the storefront mini-cart. If an
action's outcome is uncertain, check the actual cart/order before retrying.
A lost first response is not durably recoverable by this sample.

Tab-scoped browser storage retains matching handles and one assistant turn
(at most 32,768 characters, restorable for one hour), not tokens, raw SDK context
or full chat history. Legacy, invalid or expired records start fresh rather than
restore hidden catalog choices.

| What you see | What to do |
| --- | --- |
| CSP error in the browser console | Do Step 5 for **this** site |
| CORS error | `storefrontOrigins` must match the storefront address exactly. Fix it and rerun Step 3. |
| `401` | The shopper token was rejected. Check `identityProfiles` and [Shopper sign-in](#shopper-sign-in). |
| Signed-out shoppers get no answer | Set `enableGuestAccess` to `true` and rerun Step 3 |
| `409` | For a proven pre-execution cache miss, wait briefly and retry with the retained conversation. If it persists, use **New chat**. Never replay an uncertain action automatically. |
| `429` | Honor `Retry-After`. Check uncertain cart/order outcomes before retrying an action. |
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

- **Existing SDK app?** Copy `src/modules/commerce-assistant` into its `src/modules`, excluding `__tests__/commerce-runtime.test.ts`. That test belongs to this sample's root `commerce-runtime.js` launcher, not the reusable module. Then build, test and validate the receiving app.
- **Package and deploy:** [e-commerce packaging guidance](https://learn.microsoft.com/en-us/dynamics365/commerce/e-commerce-extensibility/package-deploy)
- **Local preview:** `yarn start`, then open `https://localhost:4000/modules?type=commerce-assistant`
- **Backend offline checks:** `pwsh -NoProfile -File ..\AzureResources\tests\Test-EcommerceCapability.ps1`. These do not replace live sign-in, MCP and checkout testing.

---

This is a sample. Keep the included [license](LICENSE) and Microsoft source notices.
