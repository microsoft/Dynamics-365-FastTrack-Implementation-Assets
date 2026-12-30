#requires -Version 7.2

function Assert-EcommerceHttpsUrl {
    param([string]$Value, [string]$Name, [switch]$Origin, [switch]$ChannelQuery)
    $uri = $null
    if (-not [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -cne 'https' -or $uri.UserInfo -or $uri.Fragment -or $uri.IsLoopback -or
        $Value -match '[\s"''<>\\{}*]' -or
        ($Origin -and ($uri.AbsolutePath -ne '/' -or $Value.EndsWith('/'))) -or
        ($uri.Query -and -not $ChannelQuery)) {
        throw "$Name must be an exact remote HTTPS URL$(if ($Origin) { ' origin without path or trailing slash' })."
    }
    if ($ChannelQuery -and ($uri.AbsolutePath -cne '/mcp' -or
        $Value -cnotmatch '\Ahttps://[a-zA-Z0-9.-]+(?::443)?/mcp\?channelId=[1-9][0-9]{0,18}\z')) {
        throw "$Name must be the fixed consumer endpoint https://<host>/mcp?channelId=<positive-online-channel-record-id>."
    }
    if ($ChannelQuery) {
        $channel = 0L
        if (-not [long]::TryParse($uri.Query.Substring('?channelId='.Length), [ref]$channel) -or $channel -le 0) {
            throw "$Name channelId must be a positive Int64."
        }
    }
}

function Assert-EcommerceConfiguration {
    param([System.Collections.IDictionary]$Config)
    $required = @('subscriptionId', 'resourceGroup', 'apimServiceName', 'storageAccountName',
        'assistantContainerName', 'foundryAccountName', 'foundryProjectName', 'modelDeploymentName',
        'mcpServerUrl', 'enableGuestAccess', 'identityProfiles')
    foreach ($key in $required) {
        if (-not $Config.Contains($key) -or $null -eq $Config[$key]) { throw "Required configuration: $key." }
    }
    foreach ($key in $Config.Keys) {
        if ($key -notin ($required + @('storefrontOrigins', 'tenantId', 'promptPath', 'maxRequestBytes', 'maxOutputTokens', 'rateLimitCalls', 'authenticatedRateLimitCalls', 'apiRateLimitCalls', 'modelRateLimitCalls', 'allowedTools', 'authenticatedTools', 'discoverTools', 'apiId', 'shopperMode'))) {
            throw "Unknown e-commerce setting: $key."
        }
    }
    $guid = [Guid]::Empty
    if (-not [Guid]::TryParseExact([string]$Config.subscriptionId, 'D', [ref]$guid) -or $guid -eq [Guid]::Empty) {
        throw 'subscriptionId must be the explicitly confirmed shared subscription GUID.'
    }
    foreach ($key in @('resourceGroup', 'apimServiceName', 'foundryAccountName', 'foundryProjectName', 'modelDeploymentName')) {
        if ($Config[$key] -isnot [string] -or $Config[$key] -cnotmatch '\A[A-Za-z0-9][A-Za-z0-9_.()-]{0,89}\z') {
            throw "Invalid existing resource name: $key."
        }
    }
    if ($Config.storageAccountName -isnot [string] -or $Config.assistantContainerName -isnot [string] -or
        $Config.storageAccountName -cnotmatch '\A[a-z0-9]{3,24}\z' -or
        $Config.assistantContainerName -cnotmatch '\A[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])\z' -or
        $Config.assistantContainerName.Contains('--')) {
        throw 'Invalid existing storage account or container name.'
    }
    if ($Config.enableGuestAccess -isnot [bool]) { throw 'enableGuestAccess must be boolean.' }
    if ($Config.Contains('discoverTools') -and $Config.discoverTools -isnot [bool]) {
        throw 'discoverTools must be boolean.'
    }
    if ($Config.Contains('apiId') -and ($Config.apiId -isnot [string] -or $Config.apiId.Length -gt 80 -or
        $Config.apiId -cnotmatch '\Acommerce-assistant-ecommerce(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\z')) {
        throw 'apiId must be commerce-assistant-ecommerce or that prefix followed by lowercase hyphen-separated suffixes, at most 80 characters.'
    }
    if ($Config.Contains('shopperMode') -and ($Config.shopperMode -isnot [string] -or $Config.shopperMode -cnotin @('consumer', 'business'))) {
        throw 'shopperMode must be consumer or business.'
    }
    if ($Config.shopperMode -ceq 'business' -and $Config.discoverTools -ne $true) {
        throw 'shopperMode business requires discoverTools = true for outlet/catalog selection.'
    }
    if ($Config.Contains('tenantId') -and
        ($Config.tenantId -isnot [string] -or -not [Guid]::TryParseExact($Config.tenantId, 'D', [ref]$guid) -or $guid -eq [Guid]::Empty)) {
        throw 'tenantId must be the expected subscription tenant GUID.'
    }
    if ($Config.Contains('promptPath') -and
        ($Config.promptPath -isnot [string] -or [string]::IsNullOrWhiteSpace($Config.promptPath) -or
        $Config.promptPath -match '\A(?:[a-z]+://|\\\\|//)')) {
        throw 'promptPath must identify a reviewed local UTF-8 file, not a URL or network share.'
    }
    foreach ($setting in @(
        @{ Name = 'maxRequestBytes'; Min = 16384; Max = 262144 },
        @{ Name = 'maxOutputTokens'; Min = 1; Max = 32768 },
        @{ Name = 'rateLimitCalls'; Min = 1; Max = 1000 },
        @{ Name = 'authenticatedRateLimitCalls'; Min = 1; Max = 1000 },
        @{ Name = 'apiRateLimitCalls'; Min = 1; Max = 1000 },
        @{ Name = 'modelRateLimitCalls'; Min = 1; Max = 1000 }
    )) {
        if ($Config.Contains($setting.Name)) {
            $value = $Config[$setting.Name]
            if (($value -isnot [int] -and $value -isnot [long]) -or $value -lt $setting.Min -or $value -gt $setting.Max) {
                throw "$($setting.Name) must be an integer from $($setting.Min) to $($setting.Max)."
            }
        }
    }
    if ($Config.Contains('allowedTools')) {
        if ($Config.allowedTools -isnot [Array] -or $Config.allowedTools.Count -lt 1 -or $Config.allowedTools.Count -gt 2) {
            throw 'allowedTools must be a nonempty subset of the two reviewed read-only product tools.'
        }
        foreach ($tool in $Config.allowedTools) {
            if ($tool -isnot [string] -or $tool -cnotin @('search_products', 'get_product_by_id')) {
                throw 'allowedTools may only select search_products and get_product_by_id; broader tool access requires separate review.'
            }
        }
        if (@($Config.allowedTools | Select-Object -Unique).Count -ne $Config.allowedTools.Count) {
            throw 'allowedTools must not contain duplicates.'
        }
    }
    if ($Config.Contains('authenticatedTools')) {
        $reviewed = @('search_products', 'get_product_by_id', 'get_cart', 'add_product_to_cart', 'update_cart_line', 'search_orders', 'get_order_details')
        if ($Config.authenticatedTools -isnot [Array] -or $Config.authenticatedTools.Count -lt 1 -or
            $Config.authenticatedTools.Count -gt $reviewed.Count) {
            throw 'authenticatedTools must be a nonempty subset of the reviewed shopper tools.'
        }
        foreach ($tool in $Config.authenticatedTools) {
            if ($tool -isnot [string] -or $tool -cnotin $reviewed) {
                throw 'authenticatedTools only supports product discovery, active-cart lines and read-only own orders; checkout/payment/submission require separate review.'
            }
        }
        if (@($Config.authenticatedTools | Select-Object -Unique).Count -ne $Config.authenticatedTools.Count) {
            throw 'authenticatedTools must not contain duplicates.'
        }
    }
    if ($Config.Contains('storefrontOrigins')) {
        if ($Config.storefrontOrigins -isnot [Array] -or $Config.storefrontOrigins.Count -gt 8) {
            throw 'storefrontOrigins must be an array of 0-8 exact HTTPS origins.'
        }
        foreach ($origin in $Config.storefrontOrigins) { Assert-EcommerceHttpsUrl $origin 'storefrontOrigins' -Origin }
    }
    Assert-EcommerceHttpsUrl $Config.mcpServerUrl 'mcpServerUrl' -ChannelQuery
    if ($Config.identityProfiles -isnot [Array] -or $Config.identityProfiles.Count -lt 1 -or $Config.identityProfiles.Count -gt 8) {
        throw 'Supply 1-8 trusted shopper identityProfiles, even when guests are enabled.'
    }
    $routes = @{}
    foreach ($profile in $Config.identityProfiles) {
        if ($profile -isnot [System.Collections.IDictionary]) { throw 'Each identity profile must be an object.' }
        foreach ($key in @('discoveryUrl', 'issuer', 'audience', 'requiredScope')) {
            if (-not $profile.Contains($key) -or $profile[$key] -isnot [string] -or [string]::IsNullOrWhiteSpace($profile[$key])) {
                throw "Shopper identity profile requires $key."
            }
        }
        foreach ($key in $profile.Keys) {
            if ($key -notin @('discoveryUrl', 'issuer', 'audience', 'requiredScope', 'policyClaim', 'policy')) {
                throw "Unknown identity setting: $key."
            }
        }
        Assert-EcommerceHttpsUrl $profile.discoveryUrl 'discoveryUrl'
        Assert-EcommerceHttpsUrl $profile.issuer 'issuer'
        if (([Uri]$profile.issuer).Host -in @('sts.windows.net', 'login.microsoftonline.com') -or
            ([Uri]$profile.issuer).Host -eq ([Uri]$Config.mcpServerUrl).Host) {
            throw 'Configure only a customer identity authority, not a POS Commerce or workforce issuer.'
        }
        if (-not $profile.discoveryUrl.EndsWith('/.well-known/openid-configuration') -or
            $profile.audience -cnotmatch '\A[A-Za-z0-9._:/-]{1,256}\z' -or
            $profile.requiredScope -cnotmatch '\A[A-Za-z0-9._:/-]{1,256}\z') {
            throw 'Invalid shopper discovery URL, audience or required delegated scope.'
        }
        if ($profile.Contains('policyClaim') -ne $profile.Contains('policy') -or
            ($profile.Contains('policy') -and ($profile.policyClaim -isnot [string] -or $profile.policy -isnot [string] -or
            $profile.policyClaim -cnotin @('tfp', 'acr') -or
            $profile.policy -cnotmatch '\A[A-Za-z0-9_.-]{1,128}\z'))) {
            throw 'Supply both policyClaim (tfp/acr) and policy, or omit both for External ID.'
        }
        $route = "$($profile.issuer)|$($profile.audience)"
        if ($routes.ContainsKey($route)) { throw 'Use one unambiguous shopper profile per issuer/audience.' }
        $routes[$route] = $true
    }
}

function Get-EcommerceHash {
    param([byte[]]$Bytes)
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant()
}

function New-EcommerceCapabilityPlan {
    param([System.Collections.IDictionary]$Config, [string]$ConfigDirectory = $PSScriptRoot)
    Assert-EcommerceConfiguration $Config
    $origins = @()
    if ($Config.Contains('storefrontOrigins')) { $origins = @($Config.storefrontOrigins | Select-Object -Unique) }
    $apiId = if ($Config.Contains('apiId')) { $Config.apiId } else { 'commerce-assistant-ecommerce' }
    $businessMode = $Config.shopperMode -ceq 'business'
    if ($Config.discoverTools -eq $true) {
        if ($Config.Contains('authenticatedTools')) {
            Write-Warning 'discoverTools=true: authenticatedTools is ignored for authenticated shoppers. Native MCP discovery imports the full tool inventory; Commerce still authorizes each action.'
        }
        if (-not $businessMode -and $Config.Contains('allowedTools')) {
            Write-Warning 'discoverTools=true in consumer mode: allowedTools is ignored, including for guests when enabled. Native MCP discovery imports the full tool inventory; Commerce still authorizes each action.'
        }
    }
    $promptPath = Join-Path $PSScriptRoot $(if ($businessMode) { 'ecommerce-b2b-assistant-instructions.txt' } else { 'ecommerce-assistant-instructions.txt' })
    if ($Config.Contains('promptPath')) {
        $promptPath = if ([IO.Path]::IsPathFullyQualified($Config.promptPath)) { $Config.promptPath } else { Join-Path $ConfigDirectory $Config.promptPath }
    }
    $promptPath = [IO.Path]::GetFullPath($promptPath)
    if ($promptPath.StartsWith('\\')) { throw 'promptPath must resolve to a local file, not a network share.' }
    $promptBytes = [IO.File]::ReadAllBytes($promptPath)
    $promptText = [Text.UTF8Encoding]::new($false, $true).GetString($promptBytes).Trim([char]0xfeff)
    if ([string]::IsNullOrWhiteSpace($promptText) -or $promptBytes.Length -gt 65536) {
        throw 'E-commerce prompt must be nonempty valid UTF-8 and at most 64 KiB.'
    }
    $promptHash = Get-EcommerceHash $promptBytes
    $blobName = "ecommerce/$promptHash/assistant-instructions.txt"
    $blobUrl = "https://$($Config.storageAccountName).blob.core.windows.net/$($Config.assistantContainerName)/$blobName"
    $foundryUrl = "https://$($Config.foundryAccountName).services.ai.azure.com/api/projects/$($Config.foundryProjectName)"
    $guestTools = if ($Config.Contains('allowedTools')) { @($Config.allowedTools) } else { @('search_products', 'get_product_by_id') }
    $authenticatedTools = if ($Config.Contains('authenticatedTools')) { @($Config.authenticatedTools) } else { $guestTools }
    $capabilities = (@($guestTools) -join ',') + '|' + (@($authenticatedTools) -join ',')
    if ($Config.discoverTools -eq $true) { $capabilities += '|mcp-tool-discovery-v1' }
    $scopeSeed = "$($Config.subscriptionId.ToLowerInvariant())|$($Config.resourceGroup.ToLowerInvariant())|$($Config.apimServiceName.ToLowerInvariant())|$apiId|$foundryUrl|$($Config.mcpServerUrl)|shopper-context-v4-confirmation|business:$businessMode|$capabilities|$promptHash"
    $scope = (Get-EcommerceHash ([Text.Encoding]::UTF8.GetBytes($scopeSeed))).Substring(0, 32)
    $apiRateScope = "$($Config.subscriptionId)|$($Config.resourceGroup)|$($Config.apimServiceName)|$apiId".ToLowerInvariant()
    $modelRateScope = "$($Config.subscriptionId)|$($Config.resourceGroup)|$($Config.foundryAccountName)|$($Config.modelDeploymentName)".ToLowerInvariant()
    $xmlText = { param($value) [Security.SecurityElement]::Escape([string]$value) }
    $validators = foreach ($profile in $Config.identityProfiles) {
        $issuer = ConvertTo-Json -InputObject $profile.issuer -Compress
        $audience = ConvertTo-Json -InputObject $profile.audience -Compress
        $route = '@{ var jwt = ((string)context.Variables["routingToken"]).AsJwt(); return jwt != null && string.Equals(jwt.Issuer, ' +
            $issuer + ', StringComparison.Ordinal) && jwt.Audiences.Any(a => string.Equals(a, ' + $audience + ', StringComparison.Ordinal)); }'
        # APIM's expression parser needs literal C# quotes inside a single-quoted XML attribute.
        $route = ([Security.SecurityElement]::Escape($route)).Replace('&quot;', '"')
        $claims = '<claim name="scp" match="all" separator=" "><value>' + (& $xmlText $profile.requiredScope) + '</value></claim>'
        if ($profile.Contains('policy')) {
            $claims += '<claim name="' + (& $xmlText $profile.policyClaim) + '" match="all"><value>' + (& $xmlText $profile.policy) + '</value></claim>'
        }
        "<when condition='" + $route + "'>" +
            '<validate-jwt header-name="Authorization" require-scheme="Bearer" require-expiration-time="true" require-signed-tokens="true" failed-validation-httpcode="401" failed-validation-error-message="Invalid shopper token." output-token-variable-name="customerJwt">' +
            '<openid-config url="' + (& $xmlText $profile.discoveryUrl) + '" />' +
            '<audiences><audience>' + (& $xmlText $profile.audience) + '</audience></audiences>' +
            '<issuers><issuer>' + (& $xmlText $profile.issuer) + '</issuer></issuers>' +
            '<required-claims>' + $claims + '</required-claims></validate-jwt></when>'
    }
    $values = @{
        '__ORIGINS__' = (($origins | ForEach-Object { '<origin>' + (& $xmlText $_) + '</origin>' }) -join '')
        '__AUTH_PROFILES__' = $validators -join "`n"
        '__GUEST_ENABLED__' = $Config.enableGuestAccess.ToString().ToLowerInvariant()
        '__SCOPE__' = $scope
        '__CHANNEL__' = ([Uri]$Config.mcpServerUrl).Query.Substring('?channelId='.Length)
        '__FOUNDRY_URL__' = & $xmlText $foundryUrl
        '__BLOB_URL__' = & $xmlText $blobUrl
        '__MCP_URL__' = & $xmlText $Config.mcpServerUrl
        '__MODEL__' = & $xmlText $Config.modelDeploymentName
        '__PROMPT_HASH__' = $promptHash
        '__MAX_REQUEST_BYTES__' = $(if ($Config.Contains('maxRequestBytes')) { [string]$Config.maxRequestBytes } else { '65536' })
        '__MAX_TOKENS__' = $(if ($Config.Contains('maxOutputTokens')) { [string]$Config.maxOutputTokens } else { '4096' })
        '__RATE__' = $(if ($Config.Contains('rateLimitCalls')) { [string]$Config.rateLimitCalls } else { '100' })
        '__AUTH_RATE__' = $(if ($Config.Contains('authenticatedRateLimitCalls')) { [string]$Config.authenticatedRateLimitCalls } elseif ($Config.Contains('rateLimitCalls')) { [string]$Config.rateLimitCalls } else { '100' })
        '__API_RATE__' = $(if ($Config.Contains('apiRateLimitCalls')) { [string]$Config.apiRateLimitCalls } else { '100' })
        '__MODEL_RATE__' = $(if ($Config.Contains('modelRateLimitCalls')) { [string]$Config.modelRateLimitCalls } else { '100' })
        '__API_RATE_SCOPE__' = Get-EcommerceHash ([Text.Encoding]::UTF8.GetBytes($apiRateScope))
        '__MODEL_RATE_SCOPE__' = Get-EcommerceHash ([Text.Encoding]::UTF8.GetBytes($modelRateScope))
        '__TOOLS__' = ($guestTools | ForEach-Object { '"' + $_ + '"' }) -join ', '
        '__AUTHENTICATED_TOOLS__' = ($authenticatedTools | ForEach-Object { '"' + $_ + '"' }) -join ', '
        '__DISCOVER_TOOLS__' = ($Config.discoverTools -eq $true).ToString().ToLowerInvariant()
        '__BUSINESS_MODE__' = $businessMode.ToString().ToLowerInvariant()
    }
    $policy = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ecommerce-assistant-policy.xml') -Raw
    foreach ($key in $values.Keys) { $policy = $policy.Replace($key, $values[$key]) }
    if (-not $origins.Count) {
        $policy = [regex]::Replace($policy, '(?s)\s*<cors\b[^>]*>.*?</cors>', '')
    }
    # return-response bypasses outbound; give early failures the same safe response headers.
    $returnHeaders = '<set-header name="x-correlation-id" exists-action="override"><value>@((string)context.Variables["correlationId"])</value></set-header>' +
        '<set-header name="x-apim-request-id" exists-action="override"><value>@(context.RequestId.ToString())</value></set-header>' +
        '<set-header name="Cache-Control" exists-action="override"><value>no-store</value></set-header>' +
        '<set-header name="Content-Type" exists-action="override"><value>application/json</value></set-header>'
    $policy = [regex]::Replace($policy, '(<return-response>\s*<set-status[^>]*/>)', { param($match) $match.Value + $returnHeaders })
    if ($policy -match '__[A-Z_]+__|\{\{') { throw 'Unresolved policy placeholder.' }
    [void][xml]$policy
    $schema = @{
        type = 'object'; required = @('message'); additionalProperties = $false
        properties = @{
            message = @{ type = 'string'; minLength = 1; maxLength = 4000 }
            previous_response_id = @{ type = 'string'; maxLength = 200 }
            context = @{ type = 'object' }
        }
    }
    $api = "$($Config.apimServiceName)/$apiId"
    $apiResourceId = "[resourceId('Microsoft.ApiManagement/service/apis', '$($Config.apimServiceName)', '$apiId')]"
    $operationResourceId = "[resourceId('Microsoft.ApiManagement/service/apis/operations', '$($Config.apimServiceName)', '$apiId', 'chat')]"
    $schemaResourceId = "[resourceId('Microsoft.ApiManagement/service/apis/schemas', '$($Config.apimServiceName)', '$apiId', 'commerce-ecommerce-chat-request')]"
    $template = [ordered]@{
        '$schema' = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#'
        contentVersion = '1.0.0.0'
        resources = @(
            @{
                type = 'Microsoft.ApiManagement/service/apis'; apiVersion = '2024-05-01'; name = $api
                properties = @{
                    displayName = if ($businessMode) { 'Ecommerce Chat Assistant (B2B)' } else { 'Ecommerce Chat Assistant' }
                    description = 'FastTrack optional e-commerce capability v1'
                    path = $apiId; protocols = @('https')
                    serviceUrl = $foundryUrl; subscriptionRequired = $false
                }
            },
            @{
                type = 'Microsoft.ApiManagement/service/apis/schemas'; apiVersion = '2024-05-01'
                name = "$api/commerce-ecommerce-chat-request"; dependsOn = @($apiResourceId)
                properties = @{
                    contentType = 'application/vnd.oai.openapi.components+json'
                    document = @{ components = @{ schemas = @{ EcommerceChatRequest = $schema } } }
                }
            },
            @{
                type = 'Microsoft.ApiManagement/service/apis/operations'; apiVersion = '2024-05-01'
                name = "$api/chat"; dependsOn = @($apiResourceId, $schemaResourceId)
                properties = @{
                    displayName = 'E-commerce chat'; method = 'POST'; urlTemplate = '/chat'; templateParameters = @(); responses = @()
                    request = @{ representations = @(@{ contentType = 'application/json'; schemaId = 'commerce-ecommerce-chat-request'; typeName = 'EcommerceChatRequest' }) }
                }
            },
            @{
                type = 'Microsoft.ApiManagement/service/apis/operations/policies'; apiVersion = '2024-05-01'
                name = "$api/chat/policy"; dependsOn = @($operationResourceId, $schemaResourceId)
                properties = @{ format = 'rawxml'; value = $policy }
            }
        )
    }
    return [pscustomobject]@{
        Config = $Config; Template = $template; Policy = $policy; PromptPath = $promptPath
        PromptHash = $promptHash; BlobName = $blobName; BlobUrl = $blobUrl
        StorefrontOrigins = $origins
        ApiId = $apiId
        DeploymentName = if ($apiId.Length -le 64) { $apiId } else {
            $apiId.Substring(0, 47) + '-' + (Get-EcommerceHash ([Text.Encoding]::UTF8.GetBytes($apiId))).Substring(0, 16)
        }
        Endpoint = "https://$($Config.apimServiceName).azure-api.net/$apiId/chat"
    }
}

function Invoke-EcommerceAz {
    param([string[]]$Arguments)
    $output = & az @Arguments
    if ($LASTEXITCODE -ne 0) { throw "E-commerce Azure CLI failed: az $($Arguments[0]) $($Arguments[1]). No login or infrastructure repair will be attempted." }
    return $output
}

function Assert-EcommerceExistingResources {
    param($Plan)
    $config = $Plan.Config
    if ($config.Contains('tenantId')) {
        $account = (Invoke-EcommerceAz @('account', 'show', '--subscription', $config.subscriptionId, '--output', 'json') -join "`n") | ConvertFrom-Json
        if ($account.id -ine $config.subscriptionId -or $account.tenantId -ine $config.tenantId -or $account.state -ne 'Enabled') {
            throw 'The enabled subscription does not match the explicitly expected tenantId.'
        }
    }
    $baseId = "/subscriptions/$($config.subscriptionId)/resourceGroups/$($config.resourceGroup)/providers"
    $ids = @(
        "$baseId/Microsoft.ApiManagement/service/$($config.apimServiceName)",
        "$baseId/Microsoft.Storage/storageAccounts/$($config.storageAccountName)",
        "$baseId/Microsoft.Storage/storageAccounts/$($config.storageAccountName)/blobServices/default/containers/$($config.assistantContainerName)",
        "$baseId/Microsoft.CognitiveServices/accounts/$($config.foundryAccountName)",
        "$baseId/Microsoft.CognitiveServices/accounts/$($config.foundryAccountName)/projects/$($config.foundryProjectName)",
        "$baseId/Microsoft.CognitiveServices/accounts/$($config.foundryAccountName)/deployments/$($config.modelDeploymentName)"
    )
    foreach ($id in $ids) {
        $resource = (Invoke-EcommerceAz @('resource', 'show', '--ids', $id, '--subscription', $config.subscriptionId, '--output', 'json') -join "`n") | ConvertFrom-Json
        if ($id -like '*/containers/*' -and $resource.properties.publicAccess -ne 'None') {
            throw 'The existing assistant prompt container must be private.'
        }
        if ($id -like '*/Microsoft.ApiManagement/service/*' -and -not $resource.identity.principalId) {
            throw 'The shared APIM requires its existing system-assigned identity and existing Blob/Foundry roles.'
        }
    }
    $apis = (Invoke-EcommerceAz @('apim', 'api', 'list', '--resource-group', $config.resourceGroup,
        '--service-name', $config.apimServiceName, '--subscription', $config.subscriptionId, '--output', 'json') -join "`n") | ConvertFrom-Json
    foreach ($api in $apis) {
        if (($api.name -eq $Plan.ApiId -and $api.description -ne 'FastTrack optional e-commerce capability v1') -or
            ($api.path -eq $Plan.ApiId -and $api.name -ne $Plan.ApiId)) {
            throw 'E-commerce API ID/path is occupied by a different API. Nothing will be overwritten.'
        }
    }
    $apimId = $ids[0]
    $diagnosticScopes = @($apimId)
    if (@($apis | Where-Object name -eq $Plan.ApiId).Count) {
        $diagnosticScopes += "$apimId/apis/$($Plan.ApiId)"
    }
    foreach ($scope in $diagnosticScopes) {
        $diagnostics = (Invoke-EcommerceAz @('rest', '--method', 'get', '--url',
            "https://management.azure.com$scope/diagnostics?api-version=2024-05-01", '--subscription', $config.subscriptionId, '--output', 'json') -join "`n") | ConvertFrom-Json
        foreach ($diagnostic in $diagnostics.value) {
            foreach ($side in @('frontend', 'backend')) {
                foreach ($direction in @('request', 'response')) {
                    $logging = $diagnostic.properties.$side.$direction
                    if ($logging.body.bytes -gt 0 -or @($logging.headers).Where({ $_ }).Count -gt 0) {
                        throw 'Inherited/API diagnostics record bodies or headers. Have the shared owner disable payload/credential logging before enabling e-commerce; this script never changes shared diagnostics.'
                    }
                }
            }
        }
    }
}

function Get-EcommerceCapabilityPlan {
    param([string]$ConfigFile, [switch]$PlanOnly, [switch]$WhatIfDeployment,
        [AllowEmptyCollection()][string[]]$StorefrontOrigins, [hashtable]$Defaults)
    if ($PlanOnly -and $WhatIfDeployment) { throw 'Choose either offline PlanOnly or Azure EcommerceWhatIf, not both.' }
    $config = Get-Content -LiteralPath $ConfigFile -Raw | ConvertFrom-Json -AsHashtable
    if ($Defaults) {
        foreach ($key in $Defaults.Keys) {
            $current = if ($config.Contains($key)) { [string]$config[$key] } else { '' }
            if ($null -ne $Defaults[$key] -and ([string]::IsNullOrWhiteSpace($current) -or $current.StartsWith('<'))) {
                $config[$key] = $Defaults[$key]
            }
        }
    }
    if ($PSBoundParameters.ContainsKey('StorefrontOrigins')) {
        $config.storefrontOrigins = @($StorefrontOrigins)
    }
    return New-EcommerceCapabilityPlan $config -ConfigDirectory (Split-Path (Resolve-Path -LiteralPath $ConfigFile).Path -Parent)
}

function Invoke-EcommerceCapability {
    param([string]$ConfigFile, [switch]$PlanOnly, [switch]$WhatIfDeployment,
        [AllowEmptyCollection()][string[]]$StorefrontOrigins, [hashtable]$Defaults)
    $plan = Get-EcommerceCapabilityPlan @PSBoundParameters
    $config = $plan.Config
    if ($PlanOnly) { return $plan }
    if (-not $plan.StorefrontOrigins.Count) {
        Write-Warning 'No storefront origins supplied: this deployment adds no e-commerce CORS policy. Configure approved origins before browser use; inherited APIM policies are unchanged.'
    }
    Assert-EcommerceExistingResources $plan
    $runtimeDirectory = Join-Path $PSScriptRoot ".ecommerce-runtime-$([Guid]::NewGuid().ToString('N'))"
    try {
        [void](New-Item -ItemType Directory -Path $runtimeDirectory)
        $templatePath = Join-Path $runtimeDirectory 'api.json'
        $plan.Template | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $templatePath -Encoding utf8NoBOM
        $deploymentArguments = @('deployment', 'group', $(if ($WhatIfDeployment) { 'what-if' } else { 'create' }),
            '--subscription', $config.subscriptionId, '--resource-group', $config.resourceGroup,
            '--name', $plan.DeploymentName, '--mode', 'Incremental', '--template-file', $templatePath)
        if ($WhatIfDeployment) {
            $deploymentArguments += @('--no-pretty-print')
            Invoke-EcommerceAz $deploymentArguments
            return
        }
        $exists = Invoke-EcommerceAz @('storage', 'blob', 'exists', '--account-name', $config.storageAccountName,
            '--container-name', $config.assistantContainerName, '--name', $plan.BlobName,
            '--auth-mode', 'login', '--subscription', $config.subscriptionId, '--query', 'exists', '--output', 'tsv')
        if (($exists -join '').Trim() -eq 'true') {
            $downloadPath = Join-Path $runtimeDirectory 'published-prompt.txt'
            Invoke-EcommerceAz @('storage', 'blob', 'download', '--account-name', $config.storageAccountName,
                '--container-name', $config.assistantContainerName, '--name', $plan.BlobName,
                '--auth-mode', 'login', '--subscription', $config.subscriptionId, '--file', $downloadPath, '--no-progress', '--output', 'none') | Out-Null
            if ((Get-EcommerceHash ([IO.File]::ReadAllBytes($downloadPath))) -cne $plan.PromptHash) {
                throw 'Published content-addressed e-commerce prompt does not match its hash. Refusing to overwrite it.'
            }
        }
        elseif (($exists -join '').Trim() -eq 'false') {
            $promptBytes = [IO.File]::ReadAllBytes($plan.PromptPath)
            if ((Get-EcommerceHash $promptBytes) -cne $plan.PromptHash) {
                throw 'Prompt changed after planning. Rerun the command.'
            }
            $snapshotPath = Join-Path $runtimeDirectory 'prompt.txt'
            [IO.File]::WriteAllBytes($snapshotPath, $promptBytes)
            Invoke-EcommerceAz @('storage', 'blob', 'upload', '--account-name', $config.storageAccountName,
                '--container-name', $config.assistantContainerName, '--name', $plan.BlobName,
                '--file', $snapshotPath, '--auth-mode', 'login', '--subscription', $config.subscriptionId,
                '--overwrite', 'false', '--if-none-match', '*', '--no-progress', '--content-type', 'text/plain; charset=utf-8', '--output', 'none') | Out-Null
        }
        else { throw 'Could not establish whether the isolated prompt already exists.' }
        Invoke-EcommerceAz $deploymentArguments
        Write-Output "Optional e-commerce API: $($plan.Endpoint)"
    }
    finally {
        if (Test-Path -LiteralPath $runtimeDirectory) { Remove-Item -LiteralPath $runtimeDirectory -Recurse -Force }
    }
}
