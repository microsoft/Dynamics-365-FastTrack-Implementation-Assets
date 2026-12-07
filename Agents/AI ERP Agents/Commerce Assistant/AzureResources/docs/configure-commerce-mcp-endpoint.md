# Configure the Commerce MCP endpoint

The published sample targets C1/POS and defaults `mcpServerUrl` to `<retailServerBaseUrl>/mcp/store`. This default requires Commerce 10.0.48 or later with Commerce MCP enabled on the target Commerce Scale Unit (CSU).

## Choose the endpoint

| Commerce version and scenario | Endpoint | Configuration |
| --- | --- | --- |
| 10.0.48 or later, employee-authenticated C1/POS | `<retailServerBaseUrl>/mcp/store` | Sample default. |
| 10.0.47 with Commerce MCP already enabled | `<retailServerBaseUrl>/mcp` | Explicit compatibility override. |
| 10.0.48 or later, C2 customer or anonymous shopper scenarios | `<retailServerBaseUrl>/mcp` | Explicit consumer override. Configure authentication separately. |

Commerce 10.0.47 does not expose `/mcp/store`; using that path returns HTTP 404. Keep its existing `/mcp` endpoint when using this sample. Its legacy endpoint does not have the 10.0.48 employee-role gate. An endpoint override does not enable MCP or add tools unavailable in that Commerce version.

On Commerce 10.0.48 or later, `/mcp` is the consumer endpoint and rejects employee callers with HTTP 403. The store and consumer endpoints expose different tool sets; for example, `search_orders` is consumer-only.

See the [Commerce MCP prerequisites](https://learn.microsoft.com/en-us/dynamics365/commerce/commerce-mcp#prerequisites) for service requirements.

## Deployment inputs

The deployment command prompts for:

- `apimPublisherEmail`: API Management publisher email.
- `retailServerBaseUrl`: Retail Server base URL, including `https://` and without a trailing slash.
- `commerceChannelId`: Commerce channel record ID.
- `posOrigin`: Cloud POS origin containing only the scheme and host.

Keep `retailServerBaseUrl` as the base URL; do not append `/mcp` or `/mcp/store` to it. Use `mcpServerUrl` only when overriding the complete MCP URL.

## Override the endpoint during deployment

Set the four environment values in [azuredeploy.parameters.json](../azuredeploy.parameters.json). For Commerce 10.0.47 or a C2-only deployment, add the following entry **inside the existing `parameters` object**, replacing the placeholder with your Retail Server host:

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

Choose the endpoint for your Commerce version and caller scenario before changing an existing deployment:

1. In the Azure portal, open the deployed **API Management** resource and select **Named values**.
2. Set `mcp-server-url` to the complete endpoint URL from the table above and save. For C1/POS on Commerce 10.0.48 or later, use `https://<retail-server-host>/mcp/store`.
3. If your deployment parameters explicitly set `mcpServerUrl`, update that value too so a redeployment does not restore the old endpoint. For a compatibility or consumer override, retain it in the parameters file.
4. Start a new chat and retry the request. Changing only this named value does not require a POS extension rebuild.

## C2 and shared-deployment limitations

The Azure resources include optional [C2 customer authentication](configure-customer-authentication.md), but the current published sample is C1/POS-focused. A C2-only adaptation must explicitly select `/mcp`; changing APIM authentication alone does not select the consumer endpoint.

The current chat policy sends every caller to the single `mcp-server-url` named value. An override therefore changes the endpoint for the whole deployment, not just customer or anonymous requests. It does not preserve both the POS and consumer tool sets in a mixed C1/C2 deployment.

Serving both scenarios requires separate endpoint configurations, or a policy enhancement that selects separate store and consumer named values based on the validated caller identity. Per-caller routing is not implemented by this sample change.

Return to the [post-deployment guides](README.md) or the [deployment README](../README.md).
