# Screenshots to add

Add these PNGs here before merging. Crop to the relevant panel. Blur or cover every ID, host name and name listed under "Hide".

| File | Capture | Hide |
| --- | --- | --- |
| `01-lcs-enable-mcp.png` | LCS > environment > Commerce Scale Unit details, with **Enable MCP** / **Disable MCP** visible | Project ID, environment ID, CSU host, tenant |
| `02-azure-resource-group.png` | Azure portal > backend resource group > Overview resource list | Subscription ID and name, resource-name prefixes |
| `03-apim-ecommerce-api.png` | APIM > APIs, showing **Ecommerce Chat Assistant** beside the existing API | APIM name, gateway URL |
| `04-apim-cors-origins.png` | APIM > Ecommerce Chat Assistant > chat > Inbound policy, the `<cors>` `<allowed-origins>` block | Storefront host (use `https://www.contoso.com`), blob/Foundry URLs |
| `05-site-builder-endpoint.png` | Site Builder fragment with the **Commerce assistant** module and its **APIM chat endpoint** property | APIM host, environment name in the URL bar |
| `06-site-builder-header.png` | Site Builder **Header** fragment outline showing the assistant fragment | Environment name, site name if internal |
| `07-site-builder-csp-connect-src.png` | Site settings > Extensions > **Content security policy** > **connect-src** with the APIM host | APIM host, other allowlisted hosts |
