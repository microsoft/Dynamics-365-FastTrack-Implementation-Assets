# Screenshots to add

## Architecture diagram

`01-ecommerce-deployment-components.png` is a generated architecture illustration,
not a screenshot or evidence of a deployed environment. It shows the e-commerce
module, shared Azure backend and Commerce-hosted MCP server without POS components.
The B2C/B2B prompt labels describe separately configured prompts, not automatic
creation of two APIs by the current deployment script.

## Site Builder screenshots

Site Builder screenshots used by the README. Crop to the relevant panel. Blur or cover every ID, host name and name listed under "Hide".

| File | Capture | Hide |
| --- | --- | --- |
| `05-site-builder-endpoint.png` | Site Builder fragment with the **Commerce assistant** module and its **APIM chat endpoint** property | APIM host, environment name in the URL bar |
| `06-site-builder-header.png` | Site Builder **Header** fragment outline showing the assistant fragment | Environment name, site name if internal |
| `07-site-builder-csp-connect-src.png` | Site settings > Extensions > **Content security policy** > **connect-src** with the APIM host | APIM host, other allowlisted hosts |
