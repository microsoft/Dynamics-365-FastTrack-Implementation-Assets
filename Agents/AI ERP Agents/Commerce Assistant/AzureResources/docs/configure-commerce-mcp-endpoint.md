# Configure the Commerce MCP endpoint

The published sample targets C1/POS and defaults `mcpServerUrl` to `<retailServerBaseUrl>/mcp/store`. No endpoint override is needed for the default POS deployment. Commerce MCP must be enabled on the target Commerce Scale Unit (CSU).

To add e-commerce **alongside** POS on shared resources, use the [optional e-commerce capability](optional-ecommerce-capability.md) instead of the overrides below. Do not change the existing POS MCP named value or redeploy the full stack just to add that API.

## Choose the endpoint

| Scenario | Endpoint | Configuration |
| --- | --- | --- |
| Employee-authenticated C1/POS | `<retailServerBaseUrl>/mcp/store` | Sample default. |
| C2 customer or anonymous shopper scenarios | `<retailServerBaseUrl>/mcp` | Explicit consumer override. Configure authentication separately. |

The `/mcp` consumer endpoint rejects employee callers with HTTP 403. The store and consumer endpoints expose different tool sets; for example, `search_orders` is consumer-only.

See the [Commerce MCP prerequisites](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#prerequisites) for service requirements.

## Base URL and endpoint URL

Keep `retailServerBaseUrl` as the base URL; do not append `/mcp` or `/mcp/store` to it. Use `mcpServerUrl` only when overriding the complete MCP URL.

## Override the endpoint during deployment

Set the four environment values in [azuredeploy.parameters.json](../azuredeploy.parameters.json). For a C2-only deployment, add the following entry **inside the existing `parameters` object**, replacing the placeholder with your Retail Server host:

```json
{
  "mcpServerUrl": {
    "value": "https://<retail-server-host>/mcp"
  }
}
```

Run from the `AzureResources` folder:

```powershell
.\deploy.ps1 -Tenant "<tenant-id>" -ParametersFile .\azuredeploy.parameters.json
```

Use the same parameters file for subsequent deployments to retain the override. Running without it uses the template's `/mcp/store` default.

## Update an existing deployment

Choose the endpoint for your caller scenario before changing an existing deployment:

1. In the Azure portal, open the deployed **API Management** resource and select **Named values**.
2. Set `mcp-server-url` to the complete endpoint URL from the table above and save. For C1/POS, use `https://<retail-server-host>/mcp/store`.
3. If your deployment parameters explicitly set `mcpServerUrl`, update that value too so a redeployment does not restore the old endpoint. For a consumer override, retain it in the parameters file.
4. Start a new chat and retry the request. Changing only this named value does not require a POS extension rebuild.

Return to the [post-deployment guides](README.md) or the [deployment README](../README.md).
