# Deploy the Commerce assistant resources to Azure

Use PowerShell with Azure CLI installed and an Azure account permitted to create resources and assign roles. You need `Owner`, or both `Contributor` and `Role Based Access Control Administrator`, at the deployment scope, plus resource-group creation permissions if creating a group. Confirm regional model availability and quota before deploying.

For an explicit subscription without changing CLI defaults or starting login, use `.\deploy.ps1 -SubscriptionId "<subscription-id>" -Tenant "<expected-tenant-id>" -ParametersFile ".\azuredeploy.parameters.json"`. This path requires an already authenticated user in that enabled subscription, verifies the publisher from its tenant-specific management token, and scopes every Azure CLI call explicitly. Missing/expired authentication or a tenant mismatch stops deployment. Omitting `-SubscriptionId` retains the original current-subscription/sign-in behavior.

The original full foundation requires a real `posOrigin`: it is inserted into the chat, upload and delete CORS policies. Empty/omitted values are not a supported way to skip POS. Provide the intended exact POS HTTPS origin; do not substitute a storefront hostname merely to satisfy the parameter. Foundation runtime parameter files are created beside the script, ignored by Git and removed in `finally`.

Choose a model/version that supports text watermarking, and verify that watermarking is enabled after deployment.

Successful ARM validation/deployment alone does not prove model settings were applied.
Verify the deployed properties before production. The optional e-commerce add-on
does not change model properties or API versions.

Before creating a new foundation, validate and preview the **same** explicit subscription, resource group, location, suffix and parameter file:

```powershell
$target = @{
    SubscriptionId = "<subscription-id>"; Tenant = "<expected-tenant-id>"
    ResourceGroup = "<new-isolated-resource-group>"; ResourceGroupLocation = "<region>"
    ResourceSuffix = "<unique-lowercase-suffix>"; ParametersFile = ".\azuredeploy.parameters.json"
}
.\deploy.ps1 @target -FoundationValidateOnly
.\deploy.ps1 @target -FoundationWhatIf
# Review provider validation and the exact proposed changes before creating anything:
.\deploy.ps1 @target
```

These mutually exclusive preview switches require `SubscriptionId` and do not create a resource group, provision IQ, assign roles or publish prompts. If the group does not exist, a checkout-local subscription-scope preview wrapper embeds the unchanged original ARM template and proposed group; actual deployment still uses the original group creation/deployment flow. Preview files are removed in `finally`. Availability checks do not reserve names; recheck the preview if inputs or name availability change. A successful preview does not prove model capacity at creation time, data-plane propagation or application behavior.

See [MCP endpoint configuration](docs/configure-commerce-mcp-endpoint.md) for endpoint selection, optional overrides, and updates to an existing deployment.

To add a separate, optional storefront API **without changing POS or reprovisioning shared infrastructure**, see [Optional e-commerce capability](docs/optional-ecommerce-capability.md). It is disabled by default and uses the explicit `-EcommerceOnly` mode after the shared backend exists.

Storefront CORS is optional during that setup. Supply `-StorefrontOrigins @("https://<storefront-host>")` with `-EcommerceOnly`, or keep the approved origins in the private JSON configuration. Omitting both adds no e-commerce CORS policy; configure it before browser use. The [browser-access procedure](docs/optional-ecommerce-capability.md#optional-storefront-cors-and-later-configuration) covers deferred setup, preflight checks and the separate Site Builder CSP allowlist. It does not change the required POS origin for the original foundation.

For the storefront frontend source, dependency installation, configuration and build instructions, see the [Commerce SDK frontend guide](../OnlineSDK/README.md). Backend deployment does not install or deploy the frontend.

Open PowerShell in the `AzureResources` folder and run:

```powershell
.\deploy.ps1 -Tenant "<tenant-id>"
```

Enter the four values when prompted:

- `apimPublisherEmail`: API Management publisher email
- `retailServerBaseUrl`: Retail Server URL without a trailing slash
- `commerceChannelId`: Commerce channel record ID
- `posOrigin`: Cloud POS origin containing only the scheme and host

Save the final output. Use `apimGatewayUrl` as the assistant endpoint in POS.

A deployment creates billable Azure resources. If a connection is interrupted, check the deployment status in Azure before rerunning with the same values.

Continue with the [POS extension build and deployment](../Extensions/README.md) using the returned `apimGatewayUrl`. See the [post-deployment guides](docs/README.md) for assistant, model, authentication, and knowledge-source configuration.
