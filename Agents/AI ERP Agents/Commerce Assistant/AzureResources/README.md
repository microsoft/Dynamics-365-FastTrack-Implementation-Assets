# Deploy the Commerce assistant resources to Azure

Use PowerShell with Azure CLI installed and an Azure account permitted to create resources and assign roles. You need `Owner`, or both `Contributor` and `Role Based Access Control Administrator`, at the deployment scope, plus resource-group creation permissions if creating a group. Confirm regional model availability and quota before deploying.

Choose a model/version that supports text watermarking, and verify that watermarking is enabled after deployment.

Open PowerShell in the `AzureResources` folder and run:

```powershell
.\deploy.ps1 -Tenant "<tenant-id>"
```

Enter the four values when prompted:

- `apimPublisherEmail`: API Management publisher email
- `retailServerBaseUrl`: Retail Server URL without a trailing slash
- `commerceChannelId`: Commerce channel record ID
- `posOrigin`: Cloud POS origin containing only the scheme and host

The sample uses `<retailServerBaseUrl>/mcp/store` for employee-authenticated POS requests.
The `/mcp` endpoint is for consumer requests and rejects employee callers with HTTP 403.
Keep `retailServerBaseUrl` as the base URL; do not append either MCP path to it.

Save the final output. Use `apimGatewayUrl` as the assistant endpoint in POS.

A deployment creates billable Azure resources. If a connection is interrupted, check the deployment status in Azure before rerunning with the same values.

Continue with the [POS extension build and deployment](../Extensions/README.md) using the returned `apimGatewayUrl`. See the [post-deployment guides](docs/README.md) for assistant, model, authentication, and knowledge-source configuration.

## Update an existing deployment

If you deployed an earlier version of this sample:

1. In the Azure portal, open the deployed **API Management** resource and select **Named values**.
2. Set `mcp-server-url` to `https://<retail-server-host>/mcp/store` and save.
3. Start a new chat in POS and retry the request. No POS extension rebuild is required.

If your deployment parameters explicitly set `mcpServerUrl`, update that value too so a
redeployment does not restore the consumer endpoint.
