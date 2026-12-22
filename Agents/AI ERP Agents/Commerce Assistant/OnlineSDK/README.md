# Commerce Assistant storefront (OnlineSDK)

This source-installed `commerce-assistant` module adds a floating launcher,
chat panel, guest or shopper-access-token requests, conversation continuation,
and filtered Markdown/product images to a Dynamics 365 Commerce storefront.
It calls the sibling [APIM backend](../AzureResources/README.md), never Foundry
or Commerce MCP directly. The backend example enables `discoverTools`: Commerce
MCP determines tool availability and authorizes guest/authenticated calls, with no
APIM tool-name allowlist. The assistant creates and reuses its own conversation
cart and follows the available shopping/checkout tools. Order submission or payment
requires explicit shopper confirmation. Existing configurations without discovery
retain their restricted tool settings.

This is a custom-module sample, not the `chat-v2` package. Install exactly one
source copy of `commerce-assistant`. Existing PVA/Omnichannel modules are unchanged.
Retain the included [license](LICENSE) and Microsoft source notices.

## 1. Prepare and deploy the backend

Follow [optional e-commerce capability](../AzureResources/docs/optional-ecommerce-capability.md)
for prerequisites, permissions, offline planning, deployment and recovery.
For a new installation, first deploy the original backend foundation. For an
existing installation, **do not rerun full provisioning**: use `-EcommerceOnly`
on the existing APIM, private configuration storage and Foundry project/model.
The add-on does not grant roles or change the shared POS endpoint.

From `AzureResources`, copy the example to an ignored local configuration:

```powershell
Copy-Item ".\ecommerce.config.example.json" ".\ecommerce.local.json"
# Replace every placeholder with reviewed values for your environment.
.\deploy.ps1 -EcommerceOnly -EcommerceConfigFile ".\ecommerce.local.json" -PlanOnly
# Azure reads only; run after confirming the target and permissions.
.\deploy.ps1 -EcommerceOnly -EcommerceConfigFile ".\ecommerce.local.json" -EcommerceWhatIf
# Azure writes: run only with separate deployment approval.
.\deploy.ps1 -EcommerceOnly -EcommerceConfigFile ".\ecommerce.local.json"
```

Set the existing subscription, tenant, resource group, APIM, storage/container,
Foundry account/project and model deployment from foundation outputs. Configure
the matching consumer `https://<retail-server-host>/mcp?channelId=<online-channel-record-id>`,
trusted `identityProfiles`, optional exact HTTPS `storefrontOrigins`, and
`enableGuestAccess` (off in the example).
`-StorefrontOrigins @("https://<storefront-host>")` overrides the entire origin
allowlist for that invocation. Preserve all origins needed on future deployments.
The normal e-commerce API/schema/operation/policy are redeployed; this is not a
CORS-only patch. `-PlanOnly` makes no Azure calls.

### Where is the prompt?

[`AzureResources/ecommerce-assistant-instructions.txt`](../AzureResources/ecommerce-assistant-instructions.txt)
is the included shopper prompt, separate from the POS prompt.
The backend publishes it privately as
`ecommerce/<SHA256>/assistant-instructions.txt` and reads it using managed identity.
It is not bundled into the browser.
To select another reviewed local UTF-8 prompt (at most 64 KiB), set `promptPath`
relative to the private configuration file and review a new plan before deployment.
A prompt change alone cannot change gateway tool configuration. Enable
`discoverTools` in the separately reviewed backend configuration to let Commerce
MCP control its tool catalog for both guests and authenticated shoppers.

### Storefront context and cart synchronization

The module sends allowlisted store/catalog/locale, page/product and internal-route
hints, plus profile hints only when a shopper token is present. APIM independently
projects these fields and derives authentication from validated JWTs, never UI flags.
Tokens remain in the Authorization header; raw SDK objects, cookies, addresses,
payment data and telemetry cart snapshots are not model context.

For authenticated turns, `getCartState` retrieves or creates the SDK's real active
cart. Only its ID is included. In the backward-compatible restrictive backend mode,
APIM omits cart tools if that ID is unavailable.
The module refreshes the same SDK cart after each authenticated turn, including
uncertain gateway failures, without automatically replaying a mutation. If refresh
fails, check the normal cart before repeating a change. Older module packages do
not send this context/cart ID and require replacement only for shared storefront-cart integration.
With backend `discoverTools: true`, no module replacement or browser cart ID is
required: the assistant manages a separate cart through Commerce tools. That cart
is not automatically synchronized into the storefront mini-cart. The backend also
accepts recognized fields from older modules' flat context shape.
Start a new chat after backend/prompt/tool changes; previous handles return 409.

## 2. Configure genuine delegated shopper access tokens

Follow the public [Commerce MCP authenticated-workflow setup](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#set-up-commerce-mcp-for-authenticated-workflows-for-existing-dynamics-365-commerce-e-commerce-customers)
and [backend shopper setup](../AzureResources/docs/optional-ecommerce-capability.md#shopper-access-token-setup).

- In HQ, the shopper issuer provider type is **Microsoft Entra ID B2C
  (access_token)**. The shopper relying party is **Confidential / Customer**.
  Configure your own verified issuer/audience/client settings, not sample or
  internal application IDs. S2S application trust is separate from shopper trust.
- Configure the online-store authentication profile with the correct B2C policy,
  **full delegated API scope**, validated client-secret reference and store
  mapping. Never put that secret in a module, mock, browser setting or this repo.
  **Application secret** must select an existing, validated HQ Key Vault secret
  configuration containing the actual B2C app-secret value; merely creating the
  profile does not make the reference valid. See the backend guide's
  [secret-reference diagnostics](../AzureResources/docs/optional-ecommerce-capability.md#shopper-access-token-setup).
- After profile/store changes, run distribution jobs **1110** (identity trust)
  and **1070** (channel mapping), wait for successful distribution, then use a
  fresh sign-in session.
- Configure APIM `identityProfiles` with the exact discovery issuer, API audience,
  required delegated `scp` permission, and approved `tfp`/`acr` policy. A full
  scope requested during sign-in can appear as its permission name in `scp`;
  verify the contract rather than copying strings blindly. Profile arrays support
  multiple approved issuer/audience pairs without environment-specific defaults.
- A nonempty invalid token must receive 401, never retry as a guest. Do not use
  ID-token compatibility, fabricate a client token, disable validation, or enable
  `EnablePassTokenRegardlessRetail` to make sign-in appear to work.

The module uses `context.request.user.token`. A visible signed-in header or an
OIDC ID token does **not** prove this SDK customer access token is available.
If `user.token` is null or `isAuthenticated` is false, investigate the storefront
identity/profile/channel configuration independently of APIM. Diagnose using only
booleans (token present, SDK authenticated), HTTP status, safe error codes and
correlation IDs; never log raw tokens, claims, cookies or whole customer objects.
An SDK flag is diagnostic context, not an authorization decision.

See the official [Set up a key vault](https://learn.microsoft.com/en-us/dynamics365/commerce/e-commerce-extensibility/set-up-key-vault)
guidance for your product version. Manual legacy Node S2S registration is skipped
for 10.0.31 and later; do not make that legacy step an unconditional prerequisite.
This sample does not establish that any particular trust row is missing.

## 3. Allow browser access

- APIM CORS allows the **storefront origin**, such as `https://<storefront-host>`,
  with `Authorization`, `Content-Type`, `x-correlation-id` and
  `X-Commerce-Assistant-Session`. Omitted origins do not mean wildcard access.
- In Site Builder, use **Site settings > Extensions > Content security policy >
  connect-src > Add** to allow the **APIM origin only**,
  `https://<existing-apim-name>.azure-api.net`. Retain existing sources and
  **Save and publish**. Keep CSP enforcing; do not disable it to unblock chat.
- Configure the module's **APIM chat endpoint** with the full URL:
  `https://<existing-apim-name>.azure-api.net/commerce-assistant-ecommerce/chat`.
  This is public configuration, not a subscription key.

See [Manage CSP](https://learn.microsoft.com/en-us/dynamics365/commerce/dev-itpro/manage-csp)
and the backend's [preflight procedure](../AzureResources/docs/optional-ecommerce-capability.md#optional-storefront-cors-and-later-configuration).
A 200 preflight without the correct allow-origin/method/header values is not a pass.
Do not broaden CORS to fix a separate 401/403 or channel mismatch.

## 4. Build and integrate the module

Use the [Commerce development environment](https://learn.microsoft.com/en-us/dynamics365/commerce/e-commerce-extensibility/setup-dev-environment)
with Node supported by the pinned SDK. This app pins SDK **1.61.0** and modules/
retail-proxy **9.61.1**, React 16 and Jest 26. The `.npmrc` and lockfile use the
public npm registry, including explicit public registry settings for Commerce
package scopes. No private package feed or feed authentication is required.
Do not commit credentials or replace the public registry with an organization-only feed.

From this `OnlineSDK` directory on Windows:

```powershell
yarn install --frozen-lockfile --ignore-scripts
yarn build
yarn test:ci
yarn lint
yarn format
yarn msdyn365 validate ./
```

Stop on any failure. Build generates `*.props.autogenerated.ts`; build before
running tests. Dependencies, generated bundles, build output and deployment ZIPs
must remain untracked. Source, six test suites, lockfile, app settings, mock and
tool configuration are included to make this a runnable SDK app, not just a
copied component.
The lockfile pins `jsonschema` 1.4.1 because 1.5.0 rejects the SDK's module-schema
reference URLs during strict validation. Do not bypass validation to hide that
dependency incompatibility.

For an existing, compatible Commerce SDK app, copy only
`src/modules/commerce-assistant` (not generated files) into its `src/modules`;
retain that app's own manifests/configuration. Resolve dependency compatibility
and run the destination app's build, tests and strict SDK validation. Do not
replace a customer's app with this sample or infer validation across SDK versions.
Package and deploy that app using the public
[e-commerce packaging guidance](https://learn.microsoft.com/en-us/dynamics365/commerce/e-commerce-extensibility/package-deploy).
Add the module to the intended shared page/header fragment and publish in Site
Builder; building the backend does not deploy the frontend.

For local inspection, `yarn start` serves
`https://localhost:4000/modules?type=commerce-assistant`. The checked-in mock leaves
`apimChatEndpoint` empty, disabling sends until configured locally. Mock rendering
is not a live authenticated storefront. Do not commit environment exports.

## Validation boundaries

Unit tests/build/lint are not APIM policy compilation, live MCP/model execution,
or authenticated end-to-end proof. Guest product search has been observed in a
separately configured environment; **authenticated shopper flow remains
unverified**. This sample does not fix or validate storefront/HQ sign-in.

After separately approved deployment, verify approved/unapproved CORS origins,
guest search (if enabled), genuine access-token search, invalid issuer/audience/
scope/policy rejection, and conversation isolation on sign-in/out/channel changes.
The gateway can expire opaque continuation mappings; 409 requires a new chat.
Never silently fall back from an invalid signed-in token to guest mode.
Do not claim order history or transactional flows are enabled by this sample.
