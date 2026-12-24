# Shopper sign-in, context and limits

> Back to the step-by-step [README](../README.md).

## Configure genuine delegated shopper access tokens

Follow the public [Commerce MCP authenticated-workflow setup](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#set-up-commerce-mcp-for-authenticated-workflows-for-existing-dynamics-365-commerce-e-commerce-customers)
and [backend shopper setup](backend-reference.md#shopper-access-token-setup).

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
  [secret-reference diagnostics](backend-reference.md#shopper-access-token-setup).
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

## Storefront context and cart synchronization

The module sends allowlisted store/catalog/locale, page/product and internal-route
hints, plus profile hints only when a shopper token is present. APIM independently
projects these fields and derives authentication from validated JWTs, never UI flags.
Tokens remain in the Authorization header; raw SDK objects, cookies, addresses,
payment data and telemetry cart snapshots are not model context.

In the backward-compatible restrictive backend mode, enable **Synchronize the
storefront cart** (`useStorefrontCart: true`, off by default). For authenticated
turns, `getCartState` then retrieves or creates the SDK's real active cart. Only
its ID is included; APIM omits cart tools if that ID is unavailable.
With that setting enabled, the module refreshes the same SDK cart after each authenticated turn, including
uncertain gateway failures, without automatically replaying a mutation. If refresh
fails, check the normal cart before repeating a change. Older module packages do
not send this context/cart ID and require replacement only for shared storefront-cart integration.
Leave **Synchronize the storefront cart** off with backend `discoverTools: true`.
No module replacement or browser cart ID is
required: the assistant manages a separate cart through Commerce tools. That cart
is not automatically synchronized into the storefront mini-cart. The backend also
accepts recognized fields from older modules' flat context shape.
Start a new chat after backend/prompt/tool changes; previous handles return 409.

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
