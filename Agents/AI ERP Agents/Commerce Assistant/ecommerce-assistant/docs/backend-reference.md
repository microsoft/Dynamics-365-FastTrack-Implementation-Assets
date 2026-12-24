# E-commerce backend reference

> Start with the step-by-step [README](../README.md). This page is the detailed reference behind it.

**Opt-in sample capability.** Confirm the intended subscription, resource group, shared resource outputs and shopper configuration before running commands that contact Azure. Do not substitute an unrelated environment. Keep deployment-specific inputs, backups and live validation evidence private and untracked; offline tests are not deployment or storefront-readiness proof. Authenticated shopper end-to-end behavior remains unverified.

The original installation and POS defaults are unchanged. This option adds `POST /commerce-assistant-ecommerce/chat` to the **existing** APIM and uses its existing identity, Foundry account/project/model, and private configuration container. It does not create resources for Search/IQ, another APIM, Storage, Foundry, models, identities, loggers or roles. Existing POS/Search resources remain unchanged.

## Prerequisites and boundaries

- PowerShell 7.2+ and Azure CLI; an already authenticated session in the approved tenant. This mode never logs in or changes the CLI's default subscription, account or configuration. Every resource operation is explicitly scoped by subscription or full resource ID.
- Confirm the shared subscription, resource group and all resource names from the original installation's outputs. All referenced resources must already exist in that resource group. Custom Foundry domains, sovereign-cloud endpoints and custom APIM hostnames are not handled by this sample.
- The APIM system-assigned identity already needs Storage Blob Data Reader on the selected **private** configuration container and the existing Foundry User permission. The deployment principal needs permission to deploy APIM API children and Storage Blob Data Contributor to publish the prompt. No role is granted or repaired by this mode.
- Commerce MCP must be enabled for the online channel. Confirm the exact URL `https://<retail-server-host>/mcp?channelId=<online-channel-record-id>` with the CSU owner. The example explicitly enables `discoverTools: true`. Commerce MCP determines availability and authorizes calls using the forwarded shopper token, or its absence for guests. Business mode additionally restricts guests to public product reads. Tool transport uses `require_approval: "never"`; the assistant requests ordinary conversational confirmation when needed, including confirmation of current terms before placing an order or charging payment.
- Configure **shopper access tokens**, not POS device/employee tokens or ID tokens. Identity profiles require exact customer discovery, issuer, audience and delegated `scp` permission. B2C additionally requires the approved `tfp`/`acr` policy when the issuer/audience do not distinguish permitted flows. External ID can omit both policy fields. Never reuse workforce authorities; the source rejects the standard workforce and CSU issuer hosts. Identity metadata must be reachable by APIM. Commerce independently validates the forwarded shopper token and enforces authorization.
- Guest access is off in the example and must be explicitly approved/enabled both here and at Commerce. Guest session UUIDs are browser-held bearer secrets for conversation isolation, **not** authenticated customer identities. Generate a cryptographically random UUID per browser session, retain it for guest continuation, and never share it across shoppers or log it. Guests are also rate-limited by IP. Clear conversation IDs on sign-in/sign-out/channel changes; no guest-to-account history migration is implemented.
- Review inherited APIM policies and existing Foundry/observability settings with the shared owner. They must not log prompts, request/response bodies, authorization headers, session IDs or tool arguments/results. Preflight rejects APIM service/API diagnostics configured to capture any bodies or headers; it never changes shared diagnostic settings. This does not inspect arbitrary inherited policy code or external telemetry pipelines. New policy traces contain correlation ID and HTTP status only.

## One script for POS and e-commerce

Use the shared `AzureResources/deploy.ps1`. It deploys only what you supply values for:

| You pass | It deploys |
| --- | --- |
| `-ParametersFile` (or answer the prompts) | The shared resources and the POS chat API, as before |
| `-EcommerceConfigFile` | Only the e-commerce chat API, on the existing APIM |
| Both | The shared resources first, then the e-commerce API on that same APIM |

- **Existing backend?** Pass only `-EcommerceConfigFile`. Rerunning the shared deployment republishes POS prompts, policies and named values.
- **New install?** Pass both. E-commerce resource names left blank or as a `<placeholder>` are filled from the resources that run created; explicit values win.
- Combined installs validate e-commerce JSON, identity profiles, MCP URL and local prompt before the first foundation write. The model deployment name comes from the foundation parameters, or the ARM template default when omitted; it is not an ARM output. The configured tenant is checked before writes.
- Combined `-PlanOnly` resolves local foundation name/model defaults without Azure access. Unselected subscription and collision-resolved resource names remain provisional; use a concrete confirmed subscription for an exact target preview. An actual combined deployment rejects an explicit e-commerce subscription that differs from the active foundation subscription before resource writes.
- `-PlanOnly` and `-EcommerceWhatIf` preview the e-commerce API only. They never run the shared deployment.

The e-commerce path never changes the POS `mcpServerUrl` default or the `mcp-server-url` named value.

## Configuration and offline inspection

Run from the shared `AzureResources` folder. Copy `ecommerce.config.example.json` to a private, untracked configuration file and replace every placeholder:

```powershell
Copy-Item ".\ecommerce.config.example.json" ".\ecommerce.local.json"
# Edit ecommerce.local.json locally; do not commit private deployment configuration.
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json" -PlanOnly
```

Required existing resource inputs: `subscriptionId`, `resourceGroup`, `apimServiceName`, `storageAccountName`, `assistantContainerName`, `foundryAccountName`, `foundryProjectName`, and `modelDeploymentName`. Also required: the channel-bound `mcpServerUrl`, `identityProfiles`, and boolean `enableGuestAccess`. `storefrontOrigins` is optional and defaults to no e-commerce CORS policy; see the browser-access procedure below before using a storefront. No new resource-name defaults or live target guesses are used.

### Optional storefront CORS and later configuration

The optional `-StorefrontOrigins` script parameter accepts an array of up to eight exact remote HTTPS origins, with no trailing slash, path, wildcard or localhost. It takes precedence over JSON `storefrontOrigins` **for that invocation only** and does not rewrite the private configuration file. Without the parameter, existing JSON origins continue to work unchanged.

The example JSON uses an empty array. Omitting the JSON field or supplying `[]` lets setup finish without adding a CORS policy; it does **not** add `*`, disable authentication or allow every storefront. Existing inherited APIM policies remain in force. Browser calls require a suitable CORS allowlist before use.

To configure CORS now, or later using the same reviewed resource/authentication configuration:

```powershell
# Use the browser's actual storefront Origin, not the Site Builder authoring URL.
$origins = @("https://<storefront-host>")
# Include EVERY origin that must remain allowed, not just a newly added origin.
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json" -StorefrontOrigins $origins -PlanOnly
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json" -StorefrontOrigins $origins -EcommerceWhatIf
# Azure writes: only after reviewing the plan and obtaining deployment approval.
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json" -StorefrontOrigins $origins
```

This is the existing **four-resource e-commerce deployment**, not a CORS-only patch: it also reapplies the configured API, schema, chat operation and policy, and checks/publishes the configured prompt. It does not redeploy the foundation or modify POS. Review the complete plan, retain the previous configuration, and either save the approved origins in the private JSON or supply them on future invocations. Otherwise a later deployment can restore a different JSON allowlist or remove this operation's CORS policy when no origins are configured.

For an authorized origin-only portal change, edit **APIM > APIs > Ecommerce Chat Assistant > POST /chat > Inbound processing > Code editor**. Preserve all existing policy/authentication code and origins; add the exact origin under the existing `<cors><allowed-origins>` element and save. This policy belongs to the **chat operation**, not the API-level policy. Do not replace the complete policy with a CORS-only example. Record the change in the private deployment configuration as well so the next scripted deployment retains it.

The generated policy allows `POST` and preflight `OPTIONS`; request headers are `Authorization`, `Content-Type`, `x-correlation-id` and `X-Commerce-Assistant-Session`. Cookies/credentialed CORS are not enabled. Use the exact storefront origin, without a trailing slash; the Site Builder authoring origin is different.

Validate the gateway independently of Site Builder, without a token, shopper data or a model request:

```powershell
$endpoint = "https://<existing-apim-name>.azure-api.net/commerce-assistant-ecommerce/chat"
$origin = "https://<storefront-host>"
curl.exe --silent --show-error --max-time 30 --request OPTIONS --dump-header - --output NUL `
  --header "Origin: $origin" `
  --header "Access-Control-Request-Method: POST" `
  --header "Access-Control-Request-Headers: authorization,content-type,x-correlation-id,x-commerce-assistant-session" `
  $endpoint
```

Expect a successful preflight with `Access-Control-Allow-Origin` equal to `$origin`, `Access-Control-Allow-Methods` containing `POST`, and all requested headers allowed. **HTTP 200 alone is not a pass**: APIM can return an empty 200 without CORS headers for a rejected origin. Repeat for each retained origin and an unapproved test origin; the latter must not receive an allow-origin header. An invalid bearer token must still receive 401, never a guest fallback. A successful preflight is not a successful shopper/MCP/model test.

### Allow APIM in Site Builder (separate CSP setting)

APIM CORS and the storefront's Content Security Policy (CSP) are independent:

| Location | Value to allow |
| --- | --- |
| APIM CORS `allowed-origins` | Storefront origin, such as `https://<storefront-host>` |
| Site Builder CSP `connect-src` | APIM origin only: `https://<existing-apim-name>.azure-api.net` |
| Commerce assistant module's **APIM chat endpoint** | Full URL: `https://<existing-apim-name>.azure-api.net/commerce-assistant-ecommerce/chat` |

In the Site Builder environment/site connected to the deployed storefront, open **Site settings > Extensions > Content security policy**. Under **connect-src**, select **Add** and enter the APIM origin, without `/commerce-assistant-ecommerce/chat`. Retain existing sources, keep CSP enabled and enforcing, then select **Save and publish**. Do not add a subscription key or switch off CSP to work around a blocked connection. See [Microsoft Learn: Manage CSP](https://learn.microsoft.com/en-us/dynamics365/commerce/dev-itpro/manage-csp).

Reload the storefront and inspect the document response's `Content-Security-Policy` header and the assistant request in browser developer tools. Check that the APIM origin is permitted by `connect-src`, the actual preflight passes, and the POST is no longer blocked by CORS/CSP. Then validate an approved guest and/or signed-in product request. A 401/403 after CORS succeeds is a separate authentication/authorization issue; do not broaden origins or disable token validation to fix it.

If POST returns **400** with `A nonempty message and nonconflicting store channel are required.`, inspect the request JSON: `message` must be nonempty, and any supplied `context.channelId`, `context.apiSettings.channelId` or `context.channel.RecordId` must match the channel in the configured `mcpServerUrl`. Adding a storefront to CORS does not connect its Commerce environment to that backend. Confirm both the Retail Server host and online channel against the storefront's Commerce configuration. Use a matching storefront/backend pair or a separately approved channel-bound backend; do not strip/forge the module's channel context, remove the guard or change only the channel while leaving a different Retail Server configured.

### Shopper access-token setup

Follow [Commerce MCP authenticated-workflow setup](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#set-up-commerce-mcp-for-authenticated-workflows-for-existing-dynamics-365-commerce-e-commerce-customers).
For B2C, HQ must use provider type **Microsoft Entra ID B2C (access_token)** and
a **Confidential / Customer** shopper relying party. Use your own validated
issuer, API audience and client configuration. S2S application trust is distinct
from shopper B2C trust; configuring one does not establish the other.

The online-store authentication profile needs the correct sign-in policy, **full
delegated API scope**, a validated client-secret reference and store mapping.
Keep the secret in the supported secret store, never in the browser or sample.
After profile/store changes, run distribution jobs **1110** (identity trust) and
**1070** (channel mapping); confirm completion before a fresh sign-in.
The profile's **Application secret** must select an existing, validated HQ
Key Vault secret configuration holding the actual B2C application-secret value.
Creating a profile or typing a reference name does not establish a valid reference.
If `GetOnlineChannelAzureB2CConfiguration` fails with
`Microsoft_Dynamics_Commerce_Runtime_SecretNotFound` / `SecretConfigurationNotFoundException`
and the inner HQ `getSecretValue` error is `InvalidSecretName`, check that
reference, its store scope and validation before changing identity trust.
An Application-authenticated configuration lookup reaching this error is not
evidence that another S2S trust identity must be added. A separate customer 401
with anonymous context still does not establish a usable shopper token.
The official [key-vault guide](https://learn.microsoft.com/en-us/dynamics365/commerce/e-commerce-extensibility/set-up-key-vault)
skips manual legacy Node S2S registration for 10.0.31 and later. Do not prescribe
that legacy step unconditionally or assume a missing trust row is the diagnosis.

The module forwards only `context.request.user.token`. A signed-in header or ID
token does not prove a usable SDK customer access token exists. If the SDK token
is null or `isAuthenticated` is false, investigate identity/profile/channel setup
independently. Record only safe token-present/authenticated booleans, HTTP status,
error codes and correlation IDs; never raw tokens, claims, cookies or customer
objects. Do not bypass issuer/audience/scope/policy checks, accept ID tokens, or
enable `EnablePassTokenRegardlessRetail`.

The API renders 1-8 approved profiles with exact issuer/audience routing, signature,
expiration, delegated `scp` and configured `tfp`/`acr` validation. Invalid supplied
tokens never downgrade to guests. The backend forwards the original validated
Authorization value only to the fixed Commerce MCP endpoint. Use the actual
permission emitted in `scp`; the full scope requested during sign-in can differ
from that permission name.

Populate `identityProfiles` in the private configuration with the verified metadata for the intended storefront. A two-profile configuration has this shape; placeholders must be replaced, and the second profile is needed only if an approved existing client actually obtains tokens for it:

```json
{
  "identityProfiles": [
    {
      "discoveryUrl": "https://<customer-host>/<tenant>/<sign-in-policy>/v2.0/.well-known/openid-configuration",
      "issuer": "https://<customer-host>/<tenant-guid>/v2.0/",
      "audience": "<storefront-access-token-audience>",
      "requiredScope": "<required-delegated-permission>",
      "policyClaim": "tfp",
      "policy": "<sign-in-policy>"
    },
    {
      "discoveryUrl": "https://<customer-host>/<tenant>/<approved-test-policy>/v2.0/.well-known/openid-configuration",
      "issuer": "https://<customer-host>/<tenant-guid>/v2.0/",
      "audience": "<approved-test-access-token-audience>",
      "requiredScope": "<second-required-delegated-permission>",
      "policyClaim": "tfp",
      "policy": "<approved-test-policy>"
    }
  ]
}
```

This is a fragment, not a complete deployment file. Do not copy another environment's metadata or add passwords/client secrets. The sample validates existing access tokens; it does not implement a password-grant sign-in flow. Preserve exact policy casing from the approved metadata, keep one unambiguous issuer/audience pair per profile, and verify a real signed-in request after a separately authorized deployment. Policy generation and mocked JWT tests are not live shopper validation.

All policy sections are generated from the same e-commerce configuration. Original POS/global settings remain unchanged. The optional `apiId` sets both the e-commerce API ID and path; it defaults to `commerce-assistant-ecommerce` and accepts that prefix with lowercase hyphen-separated suffixes, at most 80 characters. Use different IDs for separate channels on one APIM. API ID and storefront channel participate in continuation isolation. Use `-PlanOnly` for offline inspection, `-EcommerceWhatIf` for an authorized Azure preview, and explicit apply only after approval; none of these switches performs login or changes the CLI's default subscription.

The example sets `rateLimitCalls: 100` for guests (per IP) and
`authenticatedRateLimitCalls: 100` for validated shoppers (per issuer/subject,
across conversations), each over 60 seconds. Each chat POST counts once, not
each internal tool call. If `authenticatedRateLimitCalls` is omitted, shoppers
retain `rateLimitCalls` (15 by default). Changing only these limits does not
invalidate chat continuations. `apiRateLimitCalls` and `modelRateLimitCalls`
default to 100 over 60 seconds. The API counter is shared by its callers;
the model counter is shared by these APIs on the same APIM gateway when they
target the same Foundry account and deployment. The API counter does not reset
when the prompt changes, and model counters do not depend on storefront/channel.
These counters also count requests subsequently rejected by content validation.
429 responses expose `Retry-After` to the browser. APIM's distributed counters
are approximate, not an exactly-once execution or strict global scheduling guarantee.
Foundry/model and CSU throttles still apply; model/tool execution can involve
multiple upstream requests per chat POST, so provider quotas remain independent.

An upstream 429 with `x-ratelimit-key` naming the model and exhausted
`x-ratelimit-remaining-tokens` is a model token-budget limit, not a cart-tool
restriction or the APIM caller counter. Tool-enabled turns may include tool
schemas, retained history, results and multiple model requests. Increasing APIM
calls alone cannot resolve that limit. Check the existing model deployment's
actual request/token limits and available regional quota, then obtain approval
before changing its capacity. For example, a Standard deployment may report
100 requests/minute and 100,000 tokens/minute at capacity 100; ratios vary by
model and SKU, so verify the returned limits rather than assuming them.
The deployment's token/request budgets are shared by all callers using that
deployment, including other assistants; they are not per-shopper limits.
The e-commerce-only deployment never changes model capacity. Honor the service's
retry guidance, but never blindly replay an entire cart/order mutation after a
timeout or uncertain outcome.

For an explicitly approved capacity-only update, first inspect native service
quota with `az cognitiveservices usage list --subscription "<subscription-id>" --location "<deployment-region>"`.
Keep the existing model, version, SKU, content filter and upgrade policy:

```powershell
$subscriptionId = "<confirmed-subscription-id>"
$deploymentId = "/subscriptions/$subscriptionId/resourceGroups/<existing-resource-group>/providers/Microsoft.CognitiveServices/accounts/<existing-foundry-account>/deployments/<existing-model-deployment>"
# Azure write: only after confirming available quota and approval for capacity 100.
az resource update --subscription $subscriptionId --ids $deploymentId `
    --api-version 2024-10-01 --set sku.capacity=100 `
    --query "{sku:sku,limits:properties.rateLimits,state:properties.provisioningState}"
```

Pass `--subscription` explicitly even with a full resource ID so Azure CLI uses
the target subscription's tenant, not an unrelated default account context.
Read back the effective limits and verify a nontransactional chat response;
do not test throughput by automatically repeating cart or checkout mutations.

To select a separately reviewed prompt, keep its contents private:

```powershell
# Edit the ignored ecommerce.prompt.local.txt yourself; do not copy private storage content automatically.
# Set "promptPath": "ecommerce.prompt.local.txt" in ecommerce.local.json, then review:
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json" -PlanOnly
```

Changing the input does not authorize publishing that content. The included [e-commerce prompt](../../AzureResources/ecommerce-assistant-instructions.txt) follows the tools exposed for the caller and the gateway's cart mode. A reviewed local `promptPath` can override that default.

With `discoverTools: true`, APIM omits `allowed_tools` for consumer guests and authenticated shoppers. With `shopperMode: "business"`, guests remain restricted to `allowedTools` (public product reads); authenticated shoppers can discover the business tools. The model discovers the configured Commerce MCP endpoint's tools, and Commerce enforces caller authorization. APIM still validates supplied shopper tokens and scopes conversation ownership. UI channel aliases must match the configured storefront channel; only a selected, entitled distributor's tool-returned channel may be used for a business purchase. Arbitrary UI channels cannot select another backend.

The MCP declaration and current validated shopper header are supplied on every chat request. The model service may reuse an imported tool manifest through a conversation; this is not a promise of fresh discovery on every message. Explicit inventory-only questions such as "what tools do you have access to right now" disable tool execution and return names from the actual imported `mcp_list_tools` schema, not a model-generated subset. Verified names are retained only in the same caller/channel/API-bound continuation cache when the native service reuses its manifest.

For authenticated business discovery, the full manifest remains imported, but `tool_choice.allowed_tools` initially permits only order/account/cart reads and organization/distributor/catalog discovery. Product tools, cart mutations, extensions and checkout are not callable until the shopper selects a catalog returned by a successful Commerce call. The gateway renders actual catalog choices and records the selected catalog/channel/account tuple in the existing caller-bound continuation cache. A catalog on another channel is accepted only when that channel was returned by distributor discovery; duplicate catalog IDs across contexts remain separate choices. Numbered replies select a catalog only immediately after the catalog chooser, not after an intervening order-history answer. On the selection turn, a server-written developer message resolves that choice and continues the unfinished request; it explicitly does not confirm purchase/payment. All input messages carry an explicit Responses `message` type. Inventory questions still return the full imported inventory, not this temporary callable subset. This requires model-service support for named MCP entries in `tool_choice.allowed_tools`; verify the deployed model rather than inferring support from an offline test.

Recognized organization/outlet/distributor/channel/catalog change requests clear the recorded selection before the next model request. The prompts additionally require current entitlement checks and prevent reuse of another outlet's catalog, price or cart assumptions; old order context is only a candidate, and order details may omit catalog IDs entirely. This is a catalog-readiness gate, not a per-call argument validator or permanent entitlement grant: Commerce must still authorize each action. Consumer requests have no business gate or business catalog-selection step. Neither a complete tool inventory nor a valid access token guarantees that every product or workflow is available.

`find_extension_tool` discovers optional extensions, not the built-in inventory. An extension can share a name with a built-in tool: a promotions-only `search_products` extension does not restrict the built-in general product search. Business account-context errors are not blanket catalog denials. Omit optional account overrides for the current token-bound buyer rather than substituting an organization's `businessPartnerId`; use actual authorized organization/distributor/catalog results. The prompt forbids invented date filters for unqualified order-history requests, and the gateway supplies the current UTC time for relative-date requests.

If `discoverTools` is omitted or false, existing restrictive behavior is preserved: `allowedTools` selects only the two product tools; optional `authenticatedTools` selects product discovery, active-cart line operations and read-only own orders. Without `authenticatedTools`, authenticated access stays product-only. A richer storage prompt alone cannot override that policy. Verify customer-scoped authorization on the actual CSU in either mode; UI account fields never select an authorized customer.

The prompt hash covers the selected file's exact bytes, including UTF-8 BOM and line endings. A Windows CRLF checkout can therefore have a different hash from the Git LF blob while containing identical instructions; compare normalized text separately when diagnosing parity.

`-PlanOnly` validates local configuration, builds the API-only ARM template and policy, and returns a plan object with the endpoint, prompt hash/blob name and template. It performs **zero Azure calls and no file writes**. It does not confirm resource existence, permissions, available tools, identity discovery, model support or APIM policy acceptance.

## Authorized what-if and deployment

```powershell
# Azure reads/ARM what-if only; no prompt upload or resource creation:
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json" -EcommerceWhatIf

# Only after target/permissions/security review and separate deployment authorization:
.\deploy.ps1 -EcommerceConfigFile ".\ecommerce.local.json"
```

`-PlanOnly` and `-EcommerceWhatIf` are mutually exclusive. Azure what-if verifies existing resources, API namespace ownership and APIM diagnostic capture settings, then evaluates an **Incremental** deployment containing exactly four resources: the e-commerce API, request schema, POST operation and its policy. It cannot verify the as-yet-unpublished prompt or runtime permissions. Neither path invokes the full `azuredeploy.json` or updates any POS/global named value.

The request representation references an **API-local OpenAPI component schema**. `validate-content` uses that operation's default schema; it does not reference or create a service-global validation schema. An ARM validation/what-if success alone does not prove that APIM will compile a policy or enforce the request schema: verify deployment completion and positive/negative runtime cases.

The actual add-on step:

1. Performs the same read-only preflight; rejects an occupied API ID/path unless marked as this capability.
2. Publishes the selected reviewed UTF-8 prompt (the checked-in `ecommerce-assistant-instructions.txt` by default) to `ecommerce/<SHA256>/assistant-instructions.txt` inside the existing container, with Entra data-plane authentication, `overwrite=false` and `If-None-Match: *`. An existing blob must match its content hash; otherwise deployment stops.
3. Applies only the four API resources, with an isolated prompt cache key containing the API/resource scope and prompt hash. The policy embeds e-commerce configuration directly, avoiding writes to shared named values.

Runtime JSON/prompt snapshots are created in a unique `.ecommerce-runtime-*` directory under `AzureResources` and removed in `finally`. No OS temporary directory is used by this add-on. Do not run deployment from a shared writable checkout or commit local configurations/runtime snapshots.

## Frontend contract and isolation

```http
POST https://<existing-apim-name>.azure-api.net/commerce-assistant-ecommerce/chat
Content-Type: application/json
Authorization: Bearer <shopper-access-token>

{"message":"Find a bike","previous_response_id":"resp_<id>","context":{"apiSettings":{"channelId":"<online-channel-record-id>"}}}
```

`previous_response_id` and `context` are optional; omit `Authorization` for approved guest access and send `X-Commerce-Assistant-Session: <random-session-uuid>` instead. When configured, this operation's CORS policy explicitly allows that header and only the configured exact HTTPS origins (no wildcard/credentialed cookies). Deferred CORS must be configured before browser use; inherited policies are unchanged. Invalid/empty/unsupported Authorization headers visible to the policy are rejected, never downgraded to a guest. POS `DeviceToken` and cookies are not forwarded to Foundry or Commerce.

**Gateway normalization limitation:** that rejection applies to the Authorization header visible to the policy. APIM can normalize a raw, empty HTTP header away before policy evaluation; it is then indistinguishable from an omitted header and can take the approved guest path. Nonempty invalid tokens must still return 401. The local harness's visible-empty-header rejection is not proof of raw wire behavior. Record the actual platform result during live validation; do not claim a policy-only guarantee APIM cannot enforce or add an unapproved ingress component to distinguish these requests.

The bounded `message` is preserved as a user input item. A separate user input item carries allowlisted, bounded `context.storefront` UI hints: store/catalog/locale/currency, current page/product, internal routes, and profile hints only for validated shoppers. Discovery mode also accepts the same recognized fields from older modules' flat `context` shape; it never copies the raw context. Authentication flags are overwritten from the JWT path. Context never grants authorization or overrides backend/channel routing. Optional context image settings are used internally to resolve strictly relative product image filenames against the restricted HTTPS Commerce CMS image root; arbitrary absolute, encoded/traversal image paths and HTML image tags are removed. The browser must safely render untrusted Markdown without raw HTML.

Continuation is checked **before** sending the next model request: the public `resp_...` ID is an opaque random handle, not a raw Foundry response ID. APIM resolves it only through a server-created cache entry scoped to the API/resources/channel and validated issuer/subject (or guest UUID hash), checking the stored identity and channel. No second Foundry response GET is needed: the client cannot supply or rewrite this authoritative mapping. Missing/expired/mismatched mappings return 409; invalid IDs return 400. Identity-provider signature, expiration, issuer, audience, required scope and optional policy validation are performed by `validate-jwt`, not by the prompt. Unauthorized tokens return 401. Only signed-in shopper Authorization is passed to the fixed Commerce MCP endpoint. Conversation metadata stores hashes, not access tokens; messages and tool data are subject to the existing Foundry response retention/governance policy.

**Why opaque handles are necessary here:** the unchanged original POS policy accepts raw Foundry continuation IDs without checking e-commerce ownership. Exposing those IDs from a second API in the same project would allow reuse through that legacy path. The e-commerce relay therefore returns only a random alias, strips backend resource-location headers, and stores the raw ID only in an internal APIM cache mapping. Raw IDs cannot be supplied directly to the e-commerce API. This avoids changing the POS API, provisioning a separate project, or introducing a signing secret.

**Continuation availability trade-off:** mappings have a one-hour TTL per returned turn and can be evicted sooner; APIM cache is volatile, asynchronously populated, and region-local. A cache miss fails closed with 409 and requires a new chat. This is not durable/cross-region chat history. The prompt and latest continuation share one conditional cache lookup per inbound section, as APIM permits; prompt and continuation entries use distinct namespaced keys. Each mapping stores the raw response ID, ownership/channel binding, reviewed base prompt, verified tool names and any bounded business catalog choices, not credentials, shopper messages or raw tool results. Retaining the base prompt costs additional cache memory but avoids a Blob round trip and Blob-outage dependency on warm follow-up turns. The confirmation-only context version invalidates old handles, including paused tool requests; start a new chat after upgrading. No old pending action is automatically executed.

Success returns Foundry-style `{"id":"resp_...","status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"..."}]}]}`. `incomplete` and `failed` outcomes retain the new public continuation and sanitized outcome details; they are not an invitation to repeat a mutation. Upstream non-200 failures map to 502 rather than masquerading as shopper-token 401 or conversation-expired 409; 429 is preserved.

Responses contain only shopper-facing assistant messages. MCP transport never pauses for a separate structured decision, and the browser sends normal chat messages such as a confirmation of the displayed terms. There are no technical decision buttons, tool arguments or additional decision fields in the API contract. An unexpected legacy tool pause is treated as an unfinished response, not exposed as UI controls.

Removing the technical decision protocol does not grant access: Commerce still authorizes each caller and tool. The prompts require clarification of ambiguous changes and explicit conversational confirmation of the current items, quantities, total, currency, delivery and payment terms before order placement or charging payment. This is model-guided confirmation, not a separate deterministic consent service or an exactly-once guarantee. Never automatically retry a mutation after an uncertain result; reconcile through read-only tools first. For `submit_order`, use the actual payment method's `confirmationAmount` as `confirmedAmountDue`. Creating a payment link is not proof of payment or order placement.

Raw tool results, tool-list schemas, credentials and server ownership metadata are not relayed. Follow the [Commerce SDK frontend guide](../README.md) for dependency installation, configuration and build instructions. This backend deployment does not install or deploy the frontend; including its source does not establish package publication, feed access or end-to-end readiness.

### Header and context flow (all policy sections)

| Boundary | Explicit behavior |
| --- | --- |
| Browser CORS request allowlist | `Authorization`, `Content-Type`, `x-correlation-id`, `X-Commerce-Assistant-Session`; methods `POST`, `OPTIONS`; only configured origins. CORS permission is **not** forwarding or authentication. |
| Browser response | Explicit CORS exposed headers: `x-correlation-id`, `x-apim-request-id`, `Retry-After`. Responses also set JSON `Content-Type` and `Cache-Control: no-store`. Early returns and on-error also receive correlation/request IDs and no-store. |
| Foundry → Commerce MCP | The `tools[0].headers.Authorization` body field contains only the validated shopper bearer header for signed-in requests; absent for guests. Foundry executes this call, not the browser/APIM directly. No raw guest session, device token, cookie or UI context header is added. In discovery mode the configured URL gains an `assistant_context` query parameter containing the deployment scope and hashed caller/session key. This pseudonymous identifier separates tool-manifest caches across guests, shoppers, channels and APIs; it is not authorization and may appear in upstream URL logs. Govern those logs accordingly. Raw tokens and shopper identifiers are never put in that URL. |
| APIM → Foundry Responses POST | Replace `Authorization` with the APIM managed-identity token for `https://ai.azure.com`; set `Content-Type: application/json`, `Accept: application/json`, `Accept-Encoding: identity` and sanitized `x-correlation-id`. Explicitly delete `Cookie`, `DeviceToken`, `X-Commerce-Assistant-Session`. Fixed URL rewrite drops browser query parameters. |
| Continuation resolution | Internal, caller/channel/API-scoped cache lookup only; no extra Foundry GET or MCP token-validation preflight. |
| APIM → private prompt Blob GET | New request with `x-ms-version: 2023-11-03`, current `x-ms-date` and MI `Authorization` for `https://storage.azure.com/`; no shopper authorization. |
| Outbound strip/relay | Remove `Location`, `Content-Location`, `Operation-Location`; return opaque `id`, sanitized completion status and assistant `output_text` only. Raw tool results, technical controls, credentials and ownership metadata are not relayed. Traces remain metadata-only. |

These are explicit policy rules, not a claim that CORS filters every HTTP header: normal transport headers and other headers/inherited-policy behavior may still be forwarded by `forward-request`. They are not authorized model/context inputs. Review shared inherited policies/diagnostics as a separate prerequisite.

Runtime request inputs are `message`, optional `previous_response_id` and optional `context`. Channel aliases `context.channelId`, `context.apiSettings.channelId` and `context.channel.RecordId` must all match the configured channel; if omitted, the trusted configured channel is used. The CMS `context.apiSettings.baseImageUrl` is at most 2048 characters and must match the restricted HTTPS Commerce CMS root. `context.storefront` is independently projected into UI data, not copied wholesale.

With `discoverTools: true`, the assistant manages its own Commerce cart using the available tools and ordinary conversational confirmation. It creates a cart on the first cart request when necessary and authorized, then reuses successful tool-returned cart IDs in the same caller-owned conversation. It does not require `context.cartId`, adopt the storefront cart, or ask the shopper for an internal ID. The module does not load/create or refresh the unrelated SDK storefront cart in this mode. The separate cart's items do not automatically appear in the storefront mini-cart; use the supported MCP checkout/payment flow. Business guests must sign in before cart access. Cart continuity depends on retained Foundry conversation history and the bounded continuation cache, not durable browser cart storage. Do not blindly retry uncertain mutations or create duplicate carts after a timeout.

**Order confirmation and status:** a successful order-placement result supplies an actual confirmation/sales/receipt ID that can be reused in the same conversation. `create_payment_link` alone does not supply proof of a completed order, and external hosted checkout does not automatically send a receipt back into this module. Without a trusted callback/receipt integration, use the confirmation page/email or an available authenticated own-order search. Guest `get_order_details` requires the confirmation number and the email explicitly supplied by the shopper as required by the actual MCP schema. Never infer payment success or fabricate an ID, and report `detailedStatus` when returned. A prospective order has no final ID until Commerce creates it.

In the backward-compatible restrictive mode, authenticated turns use the SDK active cart from `context.cartId`; cart tools are withheld if it is absent or malformed, and `create_cart` is not enabled. Enable **Synchronize the storefront cart** (`useStorefrontCart: true`, off by default) so the module retrieves/creates and refreshes that SDK cart. Leave it off for discovery mode, whose assistant-managed cart is separate. In either mode, UI projection excludes addresses, payment data, cookies, raw tokens/claims and full cart snapshots. Tool results have their own Foundry retention/governance requirements.

The generated Responses body contains `model`, `max_output_tokens`, `store: true`, server-written ownership/channel `metadata`, `instructions` (selected prompt plus storefront channel/authentication/security rules), `input` (separate UI-data and shopper-message items), and `tools` (fixed configured MCP authority/path/channel, the server-derived discovery cache query parameter described above, and optional validated shopper Authorization). `allowed_tools` is absent in discovery mode and always present in the backward-compatible restrictive mode. `previous_response_id` is added only after resolving an opaque public handle and checking stored ownership/channel. Profile/account/B2B hints are untrusted presentation data, never identity or entitlement.

All other policy variables are internal: correlation/request IDs; `hasShopperToken`, `customerAuthorization`, `routingToken`, validated `customerJwt`, scoped `callerKey`; parsed message/context/channel; public/raw continuation IDs and cache entries; `foundryToken`, prompt response and prompt hash; schema errors and safe relay/image intermediates. Never configure a token, caller hash, conversation ID, cache key, signing identity, dynamic image root or tool result at deployment.

The actual policy is attached to **operation** `<apiId>/operations/chat/policies/policy`, not the API-level `.../apis/<apiId>/policies/policy`. Use the configuration's `apiId` (default `commerce-assistant-ecommerce`), not another storefront's ID. A 404 for the API-level path does not mean the chat policy is missing. Compare metadata and the operation policy separately when verifying a display-name change.

## Updating, failure and recovery

- Change only the separate checked-in e-commerce prompt/configuration, rerun offline inspection and obtain deployment approval. Content changes produce a new blob name/cache key; the original POS prompt/cache remain untouched. Prompt/tool/context-version changes invalidate old handles as do resource/project/channel changes, preventing cached product-only tool definitions from surviving an upgrade. Start a new chat.
- Permission/resource/diagnostic preflight failures stop without attempting login, provisioning or role/diagnostic repair. Have the shared owner confirm prerequisites; do not rerun the full stack as a repair.
- An upload failure stops before the API deployment. A deployment failure can leave a newly published **isolated** blob and partially applied e-commerce child resources; ARM deployment is not atomic. Keep prior configuration, prompt source and successful plan for recovery. After approval, restore the previous prompt/configuration and rerun `deploy.ps1 -EcommerceConfigFile`. Never delete or overwrite the POS API/prompt to recover this add-on.
- Disabling/removing this capability requires the owner to confirm and remove only the configuration's `apiId` (including its API children), defaulting to `commerce-assistant-ecommerce` only when `apiId` was omitted. Do not remove another B2C/B2B API or the shared POS API. Unreferenced `ecommerce/<hash>/...` blobs can be cleaned separately after retention review. No automatic rollback or blob deletion is performed.

## Offline validation performed

```powershell
pwsh -NoProfile -File ".\tests\Test-EcommerceCapability.ps1"
```

The dependency-free suite parses PowerShell/XML/JSON, compiles all generated C# policy expressions, executes them through a local mock APIM harness, and mocks every Azure/Foundry response and identity signature/expiration result. It covers the frontend schema/output, API-local schema binding, CORS, token/guest routing, bounded UI projection, guest/authenticated tool ceilings, active-cart gating, fixed channel, caller/channel continuation isolation, image filtering, API-only provisioning, prompt immutability, failures and cleanup. It is **not** a cryptographic validator, ARM/APIM service validation, live deployment, live MCP/model test or storefront integration test. For each authorized target, separately record provider validation/what-if, completed deployment, policy/prompt hashes, live scoped roles, original POS configuration preservation and nontransactional endpoint behavior. Signed-in shopper, activated POS and browser/frontend/feed readiness require their own evidence.
