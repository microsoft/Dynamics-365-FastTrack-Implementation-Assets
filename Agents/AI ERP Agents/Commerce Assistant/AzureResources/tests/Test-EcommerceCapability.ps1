#requires -Version 7.2
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$work = Join-Path $PSScriptRoot ".work-$([Guid]::NewGuid().ToString('N'))"
$script:passed = 0
function Assert($Condition, [string]$Message) {
    if (-not $Condition) { throw "FAILED: $Message" }
    $script:passed++
}
function Assert-Throws([scriptblock]$Action, [string]$Pattern) {
    try { & $Action } catch {
        Assert ($_.Exception.Message -match $Pattern) "Expected '$Pattern', received '$($_.Exception.Message)'"
        return
    }
    throw "FAILED: Expected '$Pattern'."
}
function Copy-Config($Config) { return ($Config | ConvertTo-Json -Depth 20 | ConvertFrom-Json -AsHashtable) }

$global:EcommerceMock = @{ Calls = [Collections.Generic.List[object]]::new(); RuntimeDirectories = [Collections.Generic.HashSet[string]]::new(); Mode = 'deny'; BlobExists = 'false'; MatchingPrompt = $false; Collision = $false; LogBody = $false; FailDeployment = $false
    Subscription = '11111111-2222-4333-8444-555555555555'; Tenant = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'; WrongTenant = $false; WrongTokenTenant = $false; FailToken = $false; Preview = $false; GroupExists = $false; FoundationCollision = $false; FoundationSuffix = '' }
function global:az {
    $a = @($args)
    $global:EcommerceMock.Calls.Add($a)
    $global:LASTEXITCODE = 0
    if ($global:EcommerceMock.Mode -eq 'deny') { throw 'Azure access forbidden in this offline test.' }
    $command = $a -join ' '
    if ($command.StartsWith('account show ')) {
        if ($a -contains '--query') {
            $query = $a[[Array]::IndexOf($a, '--query') + 1]
            if ($query -eq 'id') { return $global:EcommerceMock.Subscription }
            if ($query -eq 'tenantId') { return $global:EcommerceMock.Tenant }
        }
        return @{ id = $global:EcommerceMock.Subscription; tenantId = $(if ($global:EcommerceMock.WrongTenant) { 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee' } else { $global:EcommerceMock.Tenant }); state = 'Enabled' } | ConvertTo-Json
    }
    if ($command.StartsWith('account get-access-token ')) { return 'mock-token' }
    if ($command.StartsWith('group show ')) {
        if ($global:EcommerceMock.Mode -eq 'foundation' -and -not $global:EcommerceMock.GroupExists) { $global:LASTEXITCODE = 1 }
        return
    }
    if ($command.StartsWith('group create ')) { return }
    if ($command.StartsWith('ad signed-in-user show ')) { return '22222222-2222-4222-8222-222222222222' }
    if ($command.StartsWith('resource show ')) {
        if ($global:EcommerceMock.FoundationCollision -and $a -contains 'id') { $global:LASTEXITCODE = 1; return }
        return '{"identity":{"principalId":"mock-apim-identity"},"properties":{"publicAccess":"None"}}'
    }
    if ($command.StartsWith('apim check-name ') -or $command.StartsWith('storage account check-name ') -or
        $command.StartsWith('search service check-name-availability ') -or
        ($command.StartsWith('rest --method post ') -and $command.Contains('checkDomainAvailability'))) {
        return $command.Contains($global:EcommerceMock.FoundationSuffix).ToString().ToLowerInvariant()
    }
    if ($command.StartsWith('apim api list ')) {
        if ($global:EcommerceMock.Collision) { return '[{"name":"commerce-assistant-ecommerce","description":"owned by another application"}]' }
        return '[]'
    }
    if ($command.StartsWith('rest --method get ')) {
        if ($global:EcommerceMock.LogBody) { return '{"value":[{"properties":{"frontend":{"request":{"body":{"bytes":256}}}}}]}' }
        return '{"value":[]}'
    }
    if ($command.StartsWith('storage blob exists ')) { return $global:EcommerceMock.BlobExists }
    if ($command.StartsWith('storage blob download ')) {
        $file = $a[[Array]::IndexOf($a, '--file') + 1]
        if ($global:EcommerceMock.MatchingPrompt) {
            [IO.File]::WriteAllBytes($file, [IO.File]::ReadAllBytes((Join-Path $root 'ecommerce-assistant-instructions.txt')))
        }
        else { [IO.File]::WriteAllText($file, 'tampered-prompt') }
        return
    }
    if ($command.StartsWith('storage blob upload ')) { return }
    if ($command.StartsWith('deployment group ')) {
        $template = Get-Content -LiteralPath $a[[Array]::IndexOf($a, '--template-file') + 1] -Raw | ConvertFrom-Json
        if ($global:EcommerceMock.Mode -eq 'foundation' -and @($template.resources).Count -ne 4) {
            $runtimeFile = @($a | Where-Object { $_ -is [string] -and $_.StartsWith('@') })[-1].Substring(1)
            $global:EcommerceMock.FoundationParameters = (Get-Content -LiteralPath $runtimeFile -Raw | ConvertFrom-Json).parameters
            $shared = $global:EcommerceMock.FoundationParameters
            return @{
                assistantBlobUrl = @{ value = "https://$($shared.storageAccountName.value).blob.core.windows.net/$($shared.assistantContainerName.value)/assistant-instructions.txt" }
                searchServiceEndpoint = @{ value = "https://$($shared.searchServiceName.value).search.windows.net" }
                foundryOpenAIEndpoint = @{ value = "https://$($shared.foundryAccountName.value).openai.azure.com" }
                foundryIqKnowledgeSourceName = @{ value = 'mock-source' }
                foundryIqKnowledgeBaseName = @{ value = 'mock-base' }
                embeddingDeploymentName = @{ value = 'text-embedding-3-large' }
                embeddingModelName = @{ value = 'text-embedding-3-large' }
            } | ConvertTo-Json -Depth 10
        }
        Assert (@($template.resources).Count -eq 4) 'Mock deployment contains only four API resources'
        [void]$global:EcommerceMock.RuntimeDirectories.Add((Split-Path $a[[Array]::IndexOf($a, '--template-file') + 1] -Parent))
        $global:EcommerceMock.DeployedEcommercePolicy = ($template.resources | Where-Object type -eq 'Microsoft.ApiManagement/service/apis/operations/policies').properties.value
        if ($global:EcommerceMock.FailDeployment) { $global:LASTEXITCODE = 1; return }
        return '{"properties":{"provisioningState":"Succeeded"}}'
    }
    throw "Unexpected mocked Azure command: $command"
}

try {
    [void](New-Item -ItemType Directory -Path $work)
    . (Join-Path $root 'Deploy-EcommerceCapability.ps1')
    foreach ($file in @('deploy.ps1', 'Deploy-EcommerceCapability.ps1', 'tests\Test-EcommerceCapability.ps1')) {
        $errors = $null
        [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $root $file), [ref]$null, [ref]$errors)
        Assert ($errors.Count -eq 0) "PowerShell syntax: $file"
    }
    $config = @{
        subscriptionId = '11111111-2222-4333-8444-555555555555'; resourceGroup = 'shared-fasttrack-rg'
        apimServiceName = 'shared-fasttrack-apim'; storageAccountName = 'sharedfasttrackstg'
        assistantContainerName = 'assistant-config'; foundryAccountName = 'shared-fasttrack-foundry'
        foundryProjectName = 'shared-assistant'; modelDeploymentName = 'existing-model'
        storefrontOrigins = @('https://store.contoso.test'); mcpServerUrl = 'https://retail.contoso.test/mcp?channelId=12345'
        enableGuestAccess = $true
        identityProfiles = @(
            @{ discoveryUrl = 'https://identity.contoso.test/signin/.well-known/openid-configuration'
               issuer = 'https://identity.contoso.test/issuer/'; audience = 'shopper-api'
               requiredScope = 'commerce'; policyClaim = 'tfp'; policy = 'customer_signin' },
            @{ discoveryUrl = 'https://customer.ciamlogin.com/tenant/v2.0/.well-known/openid-configuration'
               issuer = 'https://customer.ciamlogin.com/tenant/v2.0'; audience = 'external-shopper-api'; requiredScope = 'access_as_user' }
        )
    }
    $configFile = Join-Path $work 'config.json'
    $config | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $configFile
    $plan = & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $configFile -PlanOnly
    Assert ($global:EcommerceMock.Calls.Count -eq 0) 'PlanOnly performs no Azure calls, login or writes'
    Assert ($plan.Endpoint -eq 'https://shared-fasttrack-apim.azure-api.net/commerce-assistant-ecommerce/chat') 'Separate HTTPS frontend endpoint'
    Assert ($plan.BlobName -match '\Aecommerce/[a-f0-9]{64}/assistant-instructions.txt\z') 'Isolated content-addressed prompt'
    Assert ($plan.BlobUrl -match '/assistant-config/ecommerce/') 'Reuses existing private container'
    Assert (($plan.Template.resources.type | Sort-Object) -join ',' -eq
        'Microsoft.ApiManagement/service/apis,Microsoft.ApiManagement/service/apis/operations,Microsoft.ApiManagement/service/apis/operations/policies,Microsoft.ApiManagement/service/apis/schemas') 'No second stack, roles, global named values or infrastructure in plan'
    Assert ($plan.DeploymentName -ceq $plan.ApiId) 'Existing short API deployment names remain unchanged'
    foreach ($length in @(64, 65, 80)) {
        $longIdConfig = Copy-Config $config
        $longIdConfig.apiId = 'commerce-assistant-ecommerce-' + ('a' * ($length - ('commerce-assistant-ecommerce-').Length))
        $longIdPlan = New-EcommerceCapabilityPlan $longIdConfig
        Assert ($longIdPlan.DeploymentName.Length -le 64 -and
            $longIdPlan.Template.resources[0].properties.path -ceq $longIdConfig.apiId) "A $length-character API keeps its full route with a bounded ARM deployment name"
        Assert ($longIdPlan.DeploymentName -ceq (New-EcommerceCapabilityPlan $longIdConfig).DeploymentName) 'Deployment name is stable for the same API'
    }
    $differentLongId = Copy-Config $longIdConfig
    $differentLongId.apiId = $longIdConfig.apiId.Substring(0, 79) + 'b'
    Assert ($longIdPlan.DeploymentName -cne (New-EcommerceCapabilityPlan $differentLongId).DeploymentName) 'Long API IDs sharing a prefix retain distinct deployment names'
    $longIdConfigFile = Join-Path $work 'long-api-id.json'
    $longIdConfig | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $longIdConfigFile
    $originalTemplate = Get-Content -LiteralPath (Join-Path $root 'azuredeploy.json') -Raw | ConvertFrom-Json
    Assert ($originalTemplate.parameters.mcpServerUrl.defaultValue -like "*/mcp/store*") 'POS default MCP endpoint remains store'
    Assert (-not $originalTemplate.parameters.anonymousEnabled.defaultValue) 'Original anonymous access stays disabled'
    Assert (-not ($originalTemplate.resources.name -match 'ecommerce')) 'Original template does not enable e-commerce'
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -PlanOnly } 'Supply -EcommerceConfigFile'
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $configFile -PlanOnly -EcommerceWhatIf } 'not both'
    Assert ($global:EcommerceMock.Calls.Count -eq 0) 'Invalid mode combinations fail before Azure'
    $noOrigins = Copy-Config $config
    [void]$noOrigins.Remove('storefrontOrigins')
    $noOriginsFile = Join-Path $work 'no-origins.json'
    $noOrigins | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $noOriginsFile
    $noOriginsPlan = & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $noOriginsFile -PlanOnly
    Assert ($noOriginsPlan.StorefrontOrigins.Count -eq 0 -and
        -not ([xml]$noOriginsPlan.Policy).SelectSingleNode('//cors')) 'Omitted origins do not add a CORS policy or a wildcard'
    Assert (([xml]$noOriginsPlan.Policy).SelectNodes('//validate-jwt').Count -eq $config.identityProfiles.Count) 'Deferring CORS preserves shopper authentication'
    $overrideOrigins = @('https://store.contoso.test', 'https://other.contoso.test')
    $overridePlan = & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $noOriginsFile -StorefrontOrigins $overrideOrigins -PlanOnly
    Assert ((([xml]$overridePlan.Policy).SelectNodes('//cors/allowed-origins/origin').InnerText -join ',') -ceq
        ($overrideOrigins -join ',')) 'Optional parameter configures the exact reviewed origins after initial setup'
    $replacementPlan = & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $configFile -StorefrontOrigins @('https://replacement.contoso.test') -PlanOnly
    Assert (($replacementPlan.StorefrontOrigins -join ',') -ceq 'https://replacement.contoso.test') 'Parameter takes precedence over JSON for this invocation'
    Assert (((Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json).storefrontOrigins -join ',') -ceq
        'https://store.contoso.test') 'Parameter does not rewrite the private configuration file'
    $emptyOriginsPlan = & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $configFile -StorefrontOrigins @() -PlanOnly
    Assert (-not ([xml]$emptyOriginsPlan.Policy).SelectSingleNode('//cors')) 'Explicit empty origins defer CORS without emitting invalid empty XML'
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -StorefrontOrigins @('https://store.contoso.test') } 'Supply -EcommerceConfigFile'
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $configFile -StorefrontOrigins @('*') -PlanOnly } 'HTTPS'
    foreach ($value in @(@{ Origins = $null }, @{ Origins = 'https://store.contoso.test' },
        @{ Origins = @(1..9 | ForEach-Object { "https://store$_.contoso.test" }) })) {
        $badOrigins = Copy-Config $config; $badOrigins.storefrontOrigins = $value.Origins
        Assert-Throws { New-EcommerceCapabilityPlan $badOrigins } 'storefrontOrigins'
    }
    Assert ($global:EcommerceMock.Calls.Count -eq 0) 'Optional CORS planning and invalid origins never contact Azure'
    $legacyFile = Join-Path $work 'original-parameters.json'
    @{ parameters = @{
        retailServerBaseUrl = @{ value = 'https://retailtest01-rs.contoso.test' }
        commerceChannelId = @{ value = '12345' }; posOrigin = @{ value = 'https://pos.contoso.test' }
        apimPublisherEmail = @{ value = 'owner@contoso.test' }
    } } | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $legacyFile
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $legacyFile } 'Azure access forbidden'
    Assert (($global:EcommerceMock.Calls[0] -join ' ') -eq 'account get-access-token --output none') 'POS-only run follows the original deployment path'
    $global:EcommerceMock.Calls.Clear()
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $legacyFile -EcommerceConfigFile $configFile } 'Azure access forbidden'
    Assert (($global:EcommerceMock.Calls[0] -join ' ') -eq 'account get-access-token --output none') 'Combined run deploys the shared resources first'
    $global:EcommerceMock.Calls.Clear()
    foreach ($invalid in @('malformed', 'identity', 'mcp', 'prompt')) {
        $invalidFile = Join-Path $work "invalid-combined-$invalid.json"
        $invalidConfig = Copy-Config $config
        switch ($invalid) {
            'identity' { [void]$invalidConfig.identityProfiles[0].Remove('requiredScope') }
            'mcp' { $invalidConfig.mcpServerUrl = 'https://retail.contoso.test/mcp' }
            'prompt' { $invalidConfig.promptPath = Join-Path $work 'does-not-exist.txt' }
        }
        if ($invalid -eq 'malformed') { [IO.File]::WriteAllText($invalidFile, '{broken') }
        else { $invalidConfig | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $invalidFile }
        Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $legacyFile -EcommerceConfigFile $invalidFile } 'JSON|requiredScope|endpoint|Could not find'
        Assert ($global:EcommerceMock.Calls.Count -eq 0) "Invalid combined $invalid fails before login, foundation writes or e-commerce writes"
    }
    $previewPlan = & (Join-Path $root 'deploy.ps1') -ParametersFile $legacyFile -EcommerceConfigFile $configFile -PlanOnly
    Assert ($global:EcommerceMock.Calls.Count -eq 0 -and $previewPlan.Endpoint -like '*/commerce-assistant-ecommerce/chat') 'E-commerce preview never runs the shared deployment'
    $partial = Copy-Config $config; [void]$partial.Remove('apimServiceName'); $partial.storageAccountName = '<existing-private-storage-name>'
    $partialFile = Join-Path $work 'partial.json'
    $partial | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $partialFile
    $defaultsPlan = Invoke-EcommerceCapability -ConfigFile $partialFile -PlanOnly -Defaults @{ apimServiceName = 'foundation-apim'; storageAccountName = 'foundationstg' }
    Assert ($defaultsPlan.Endpoint -eq 'https://foundation-apim.azure-api.net/commerce-assistant-ecommerce/chat' -and
        $defaultsPlan.BlobUrl -like 'https://foundationstg.*') 'Combined run fills missing or placeholder e-commerce values from the shared resources'
    $keptPlan = Invoke-EcommerceCapability -ConfigFile $configFile -PlanOnly -Defaults @{ apimServiceName = 'foundation-apim' }
    Assert ($keptPlan.Endpoint -like 'https://shared-fasttrack-apim.*') 'Explicit e-commerce values win over shared-resource defaults'
    Assert ($global:EcommerceMock.Calls.Count -eq 0) 'Default filling stays offline'
    function global:Invoke-RestMethod { param($Method, $Uri, $Headers, $ContentType, $Body) }
    $global:EcommerceMock.Mode = 'foundation'
    foreach ($modelSource in @('template-default', 'explicit-foundation')) {
        $foundation = Get-Content -LiteralPath $legacyFile -Raw | ConvertFrom-Json -AsHashtable
        $expectedModel = $originalTemplate.parameters.modelDeploymentName.defaultValue
        if ($modelSource -eq 'explicit-foundation') {
            $expectedModel = 'custom-foundation-model'
            $foundation.parameters.modelDeploymentName = @{ value = $expectedModel }
        }
        $foundationFile = Join-Path $work "foundation-$modelSource.json"
        $foundation | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $foundationFile
        $combinedConfig = Copy-Config $config
        $combinedConfig.resourceGroup = 'retailtest01-mcprg'
        $combinedConfig.apimServiceName = 'retailtest01-apim'
        $combinedConfig.storageAccountName = 'retailtest01stg'
        $combinedConfig.foundryAccountName = 'retailtest01-foundry'
        $combinedConfig.foundryProjectName = 'retailtest01-assistant'
        $combinedConfig.modelDeploymentName = '<foundation-model>'
        $combinedFile = Join-Path $work "combined-$modelSource.json"
        $combinedConfig | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $combinedFile
        $global:EcommerceMock.Calls.Clear()
        $newInstallConfig = Copy-Config $combinedConfig
        foreach ($name in @('resourceGroup', 'apimServiceName', 'storageAccountName', 'foundryAccountName', 'foundryProjectName')) { $newInstallConfig[$name] = '<foundation-resource>' }
        $newInstallFile = Join-Path $work "new-install-$modelSource.json"
        $newInstallConfig | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $newInstallFile
        $newInstallPreview = & (Join-Path $root 'deploy.ps1') -ParametersFile $foundationFile -EcommerceConfigFile $newInstallFile -PlanOnly
        Assert ($global:EcommerceMock.Calls.Count -eq 0 -and
            $newInstallPreview.Config.modelDeploymentName -eq $expectedModel -and
            $newInstallPreview.Endpoint -like 'https://retailtest01-apim.*') 'The actual combined PlanOnly entry point resolves local foundation resource/model defaults without Azure calls'
        & (Join-Path $root 'deploy.ps1') -ParametersFile $foundationFile -EcommerceConfigFile $combinedFile | Out-Null
        Assert ($global:EcommerceMock.DeployedEcommercePolicy.Contains('["model"] = "' + $expectedModel + '"')) "Actual combined entry point fills $modelSource model without a nonexistent ARM output"
        Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'deployment' -and $_[2] -eq 'create' }).Count -eq 2) 'Combined entry point executes one mocked foundation and one mocked add-on deployment'
    }
    foreach ($target in @('resourceGroup', 'apimServiceName', 'storageAccountName', 'assistantContainerName',
        'foundryAccountName', 'foundryProjectName', 'modelDeploymentName')) {
        $mismatch = Copy-Config $combinedConfig
        $mismatch[$target] = if ($target -eq 'storageAccountName') { 'otherenvironmentstg' } else { 'other-environment' }
        $mismatchFile = Join-Path $work "combined-wrong-$target.json"
        $mismatch | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $mismatchFile
        $global:EcommerceMock.Calls.Clear()
        Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $foundationFile -EcommerceConfigFile $mismatchFile } "e-commerce $target to match the resolved foundation target"
        Assert (@($global:EcommerceMock.Calls | Where-Object {
            ($_[0] -eq 'group') -or ($_[0] -eq 'deployment') -or
            ($_[0] -eq 'storage' -and $_[1] -eq 'blob') -or ($_[0] -eq 'ad')
        }).Count -eq 0) "Same-subscription $target mismatch fails before group creation, foundation deployment or prompt publication"
    }
    $global:EcommerceMock.FoundationCollision = $true
    $global:EcommerceMock.FoundationSuffix = (Get-EcommerceHash ([Text.Encoding]::UTF8.GetBytes(
        "$($config.subscriptionId)/retailtest01-mcprg"))).Substring(0, 6)
    $suffix = $global:EcommerceMock.FoundationSuffix
    $collisionConfig = Copy-Config $combinedConfig
    $collisionConfig.apimServiceName = "retailtest01-apim-$suffix"
    $collisionConfig.storageAccountName = "retailtest01stg$suffix"
    $collisionConfig.foundryAccountName = "retailtest01-foundry-$suffix"
    foreach ($namesSource in @('explicit', 'omitted')) {
        $resolvedConfig = Copy-Config $collisionConfig
        if ($namesSource -eq 'omitted') {
            foreach ($target in @('resourceGroup', 'apimServiceName', 'storageAccountName', 'assistantContainerName',
                'foundryAccountName', 'foundryProjectName', 'modelDeploymentName')) { [void]$resolvedConfig.Remove($target) }
        }
        $resolvedFile = Join-Path $work "combined-collision-$namesSource.json"
        $resolvedConfig | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $resolvedFile
        $global:EcommerceMock.Calls.Clear()
        & (Join-Path $root 'deploy.ps1') -ParametersFile $foundationFile -EcommerceConfigFile $resolvedFile | Out-Null
        $calls = @($global:EcommerceMock.Calls | ForEach-Object { $_ -join ' ' })
        $firstWrite = [Array]::FindIndex($calls, [Predicate[string]]{ param($call) $call.StartsWith('group create ') })
        $lastResolution = [Array]::FindLastIndex($calls, [Predicate[string]]{ param($call) $call.StartsWith('search service check-name-availability ') })
        Assert ($firstWrite -gt $lastResolution -and $lastResolution -ge 0) 'All shared global names resolve before the first resource-group write'
        Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'deployment' -and $_[2] -eq 'create' }).Count -eq 2) "Matching $namesSource collision targets deploy foundation and add-on"
        Assert ($global:EcommerceMock.FoundationParameters.apimServiceName.value -eq $collisionConfig.apimServiceName -and
            $global:EcommerceMock.FoundationParameters.storageAccountName.value -eq $collisionConfig.storageAccountName -and
            $global:EcommerceMock.FoundationParameters.foundryAccountName.value -eq $collisionConfig.foundryAccountName -and
            $global:EcommerceMock.DeployedEcommercePolicy.Contains("$($collisionConfig.storageAccountName).blob.core.windows.net") -and
            $global:EcommerceMock.DeployedEcommercePolicy.Contains("$($collisionConfig.foundryAccountName).services.ai.azure.com")) 'Foundation runtime parameters and add-on policy use the same collision-resolved resources'
    }
    $staleBase = Copy-Config $combinedConfig
    $staleBaseFile = Join-Path $work 'combined-collision-stale-base.json'
    $staleBase | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $staleBaseFile
    $global:EcommerceMock.Calls.Clear()
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $foundationFile -EcommerceConfigFile $staleBaseFile } 'to match the resolved foundation target'
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -in @('group', 'deployment') -or
        ($_[0] -eq 'storage' -and $_[1] -eq 'blob') }).Count -eq 0) 'Concrete unavailable base targets cannot redirect the add-on after collision resolution'
    $global:EcommerceMock.FoundationCollision = $false
    $tenantMismatch = Copy-Config $config; $tenantMismatch.tenantId = 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    $tenantMismatchFile = Join-Path $work 'combined-wrong-tenant.json'
    $tenantMismatch | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $tenantMismatchFile
    $global:EcommerceMock.Calls.Clear()
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $legacyFile -EcommerceConfigFile $tenantMismatchFile } 'expected tenantId'
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -in @('deployment', 'storage', 'resource', 'group') }).Count -eq 0) 'Combined explicit tenant mismatch fails before any foundation or prompt writes'
    $subscriptionMismatch = Copy-Config $config
    $subscriptionMismatch.subscriptionId = '99999999-2222-4333-8444-555555555555'
    $subscriptionMismatchFile = Join-Path $work 'combined-wrong-subscription.json'
    $subscriptionMismatch | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $subscriptionMismatchFile
    $global:EcommerceMock.Calls.Clear()
    Assert-Throws { & (Join-Path $root 'deploy.ps1') -ParametersFile $legacyFile -EcommerceConfigFile $subscriptionMismatchFile } 'match the active foundation subscription'
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -in @('deployment', 'storage', 'resource', 'group') }).Count -eq 0) 'A combined subscription mismatch fails before any resource or prompt write'
    Remove-Item Function:\Invoke-RestMethod
    $global:EcommerceMock.Mode = 'deny'
    $global:EcommerceMock.Calls.Clear()
    foreach ($query in @('', '?channelId=0', '?channelId=01', '?channelId=%31', '?ChannelId=1',
        '?channelId=1&channelId=2', '?channelId=1&other=2', '?channelId=1#fragment')) {
        $bad = Copy-Config $config; $bad.mcpServerUrl = 'https://retail.contoso.test/mcp' + $query
        Assert-Throws { New-EcommerceCapabilityPlan $bad } 'endpoint|HTTPS'
    }
    foreach ($origin in @('*', 'http://store.contoso.test', 'https://store.contoso.test/path', 'https://store.contoso.test/')) {
        $bad = Copy-Config $config; $bad.storefrontOrigins = @($origin)
        Assert-Throws { New-EcommerceCapabilityPlan $bad } 'HTTPS'
    }
    foreach ($channelBoundary in @('1', '9223372036854775807')) {
        $boundaryConfig = Copy-Config $config
        $boundaryConfig.mcpServerUrl = "https://retail.contoso.test/mcp?channelId=$channelBoundary"
        Assert ((New-EcommerceCapabilityPlan $boundaryConfig).Policy.Contains($channelBoundary)) 'Positive Int64 channel boundaries are valid offline'
    }
    foreach ($channelBoundary in @('9223372036854775808', '9999999999999999999', '0')) {
        $boundaryConfig = Copy-Config $config
        $boundaryConfig.mcpServerUrl = "https://retail.contoso.test/mcp?channelId=$channelBoundary"
        Assert-Throws { New-EcommerceCapabilityPlan $boundaryConfig } 'Int64|endpoint'
    }
    foreach ($invalidProfile in @(
        @{ Claim = 'TFP'; Policy = 'customer_signin' }, @{ Claim = 'ACR'; Policy = 'customer_signin' },
        @{ Claim = $true; Policy = 'customer_signin' }, @{ Claim = 1; Policy = 'customer_signin' },
        @{ Claim = 'tfp'; Policy = $true }, @{ Claim = 'acr'; Policy = 123 }
    )) {
        $profileConfig = Copy-Config $config
        $profileConfig.identityProfiles[0].policyClaim = $invalidProfile.Claim
        $profileConfig.identityProfiles[0].policy = $invalidProfile.Policy
        Assert-Throws { New-EcommerceCapabilityPlan $profileConfig } 'policyClaim'
    }
    $acrConfig = Copy-Config $config
    $acrConfig.identityProfiles[0].policyClaim = 'acr'
    Assert ((New-EcommerceCapabilityPlan $acrConfig).Policy.Contains('<claim name="acr"')) 'Exact lowercase acr remains supported'
    $bad = Copy-Config $config; $bad.identityProfiles[0].issuer = 'https://login.microsoftonline.com/tenant/v2.0'
    Assert-Throws { New-EcommerceCapabilityPlan $bad } 'workforce'
    $bad = Copy-Config $config; $bad.identityProfiles[0].Remove('requiredScope')
    Assert-Throws { New-EcommerceCapabilityPlan $bad } 'requiredScope'
    $bad = Copy-Config $config; $bad.enableGuestAccess = 'true'
    Assert-Throws { New-EcommerceCapabilityPlan $bad } 'boolean'
    $bad = Copy-Config $config; $bad.identityProfiles = @()
    Assert-Throws { New-EcommerceCapabilityPlan $bad } 'identityProfiles'
    $bad = Copy-Config $config; $bad.allowedTools = @('submit_order')
    Assert-Throws { New-EcommerceCapabilityPlan $bad } 'read-only|separate review'
    foreach ($entry in @(
        @{ Key = 'maxRequestBytes'; Value = 16383 }, @{ Key = 'maxRequestBytes'; Value = 262145 },
        @{ Key = 'maxOutputTokens'; Value = '4096' }, @{ Key = 'maxOutputTokens'; Value = 32769 },
        @{ Key = 'rateLimitCalls'; Value = $true }, @{ Key = 'rateLimitCalls'; Value = 1001 },
        @{ Key = 'authenticatedRateLimitCalls'; Value = '60' }, @{ Key = 'authenticatedRateLimitCalls'; Value = 0 },
        @{ Key = 'authenticatedRateLimitCalls'; Value = 1001 },
        @{ Key = 'discoverTools'; Value = 'true' }, @{ Key = 'discoverTools'; Value = 1 },
        @{ Key = 'tenantId'; Value = 'not-a-guid' }, @{ Key = 'promptPath'; Value = 'https://prompt.contoso.test/prompt.txt' },
        @{ Key = 'allowedTools'; Value = @() }, @{ Key = 'allowedTools'; Value = @('search_products', 'search_products') }
    )) {
        $bad = Copy-Config $config; $bad[$entry.Key] = $entry.Value
        Assert-Throws { New-EcommerceCapabilityPlan $bad } $entry.Key
    }
    $bad = Copy-Config $config; $bad.useMcpToolDiscovery = $true
    Assert-Throws { New-EcommerceCapabilityPlan $bad } 'Unknown'
    $promptFile = Join-Path $work 'reviewed.prompt.local.txt'
    [IO.File]::WriteAllText($promptFile, 'Reviewed synthetic read-only product instructions.', [Text.UTF8Encoding]::new($false))
    $customConfig = Copy-Config $config
    $customConfig.promptPath = 'reviewed.prompt.local.txt'
    $customConfig.tenantId = $global:EcommerceMock.Tenant
    $customConfig.maxRequestBytes = 16384; $customConfig.maxOutputTokens = 256
    $customConfig.rateLimitCalls = 3; $customConfig.allowedTools = @('get_product_by_id')
    $customConfigFile = Join-Path $work 'custom-config.json'
    Assert-Throws { New-EcommerceCapabilityPlan $customConfig -ConfigDirectory '\\synthetic.contoso.test\share' } 'local file|network share'
    $customConfig | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $customConfigFile
    $customPlan = & (Join-Path $root 'deploy.ps1') -EcommerceConfigFile $customConfigFile -PlanOnly
    Assert ($customPlan.PromptPath -eq $promptFile -and $customPlan.PromptHash -ne $plan.PromptHash -and
        $customPlan.BlobUrl -ne $plan.BlobUrl -and $customPlan.Policy.Contains($customPlan.BlobUrl)) 'Config-relative reviewed prompt selection changes only the isolated content-addressed prompt and policy binding'
    Assert ($customPlan.Template.resources[0].properties.displayName -eq 'Ecommerce Chat Assistant' -and
        $customPlan.Template.resources[0].properties.path -eq 'commerce-assistant-ecommerce') 'Redeployment retains the renamed API without changing its endpoint'
    foreach ($bytes in @([byte[]]@(32, 13, 10), [byte[]]@(255, 255), [Text.Encoding]::UTF8.GetBytes('x' * 65537))) {
        [IO.File]::WriteAllBytes($promptFile, $bytes)
        Assert-Throws { New-EcommerceCapabilityPlan $customConfig -ConfigDirectory $work } 'UTF-8|UTF8|translate|64 KiB'
    }
    [IO.File]::WriteAllText($promptFile, 'Reviewed synthetic read-only product instructions.', [Text.UTF8Encoding]::new($false))
    $policy = [xml]$plan.Policy
    $customPolicy = [xml]$customPlan.Policy
    $disabledConfig = Copy-Config $config; $disabledConfig.enableGuestAccess = $false
    $disabledPolicy = [xml](New-EcommerceCapabilityPlan $disabledConfig).Policy
    $b2cConfig = Copy-Config $config
    $b2cConfig.identityProfiles[0].requiredScope = 'accessUser'
    $b2cConfig.identityProfiles[1] = @{
        discoveryUrl = 'https://identity.contoso.test/customer_test/.well-known/openid-configuration'
        issuer = $b2cConfig.identityProfiles[0].issuer; audience = 'test-shopper-api'
        requiredScope = 'user_impersonation'; policyClaim = 'tfp'; policy = 'customer_test'
    }
    $b2cPolicy = [xml](New-EcommerceCapabilityPlan $b2cConfig).Policy
    $shoppingConfig = Copy-Config $config
    $shoppingConfig.authenticatedTools = @('search_products', 'get_product_by_id', 'get_cart', 'add_product_to_cart', 'update_cart_line', 'search_orders', 'get_order_details')
    $shoppingConfig.authenticatedRateLimitCalls = 100
    $shoppingPlan = New-EcommerceCapabilityPlan $shoppingConfig
    $shoppingPolicy = [xml]$shoppingPlan.Policy
    $discoveryConfig = Copy-Config $shoppingConfig
    $discoveryConfig.discoverTools = $true
    $discoveryPlan = New-EcommerceCapabilityPlan $discoveryConfig
    $discoveryPolicy = [xml]$discoveryPlan.Policy
    $businessConfig = Copy-Config $discoveryConfig
    $businessConfig.apiId = 'commerce-assistant-ecommerce-b2b'
    $businessConfig.shopperMode = 'business'
    $businessPlan = New-EcommerceCapabilityPlan $businessConfig
    foreach ($discoverySetting in @('false', 'omitted')) {
        $badBusiness = Copy-Config $businessConfig
        if ($discoverySetting -eq 'false') { $badBusiness.discoverTools = $false } else { $badBusiness.Remove('discoverTools') }
        $callsBeforeInvalidPlan = $global:EcommerceMock.Calls.Count
        Assert-Throws { New-EcommerceCapabilityPlan $badBusiness } 'business requires discoverTools = true'
        $badBusinessFile = Join-Path $work "business-discovery-$discoverySetting.json"
        $badBusiness | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $badBusinessFile
        Assert-Throws { Invoke-EcommerceCapability -ConfigFile $badBusinessFile -PlanOnly } 'business requires discoverTools = true'
        Assert-Throws { Invoke-EcommerceCapability -ConfigFile $badBusinessFile } 'business requires discoverTools = true'
        Assert ($global:EcommerceMock.Calls.Count -eq $callsBeforeInvalidPlan) 'Invalid business discovery configuration is rejected during offline planning, before any Azure reads or writes'
    }
    foreach ($warningCase in @(
        @{ Mode = 'consumer'; Discovery = $true; Lists = @('authenticatedTools'); Ignored = @('authenticatedTools') },
        @{ Mode = 'consumer'; Discovery = $true; Lists = @('allowedTools'); Ignored = @('allowedTools') },
        @{ Mode = 'consumer'; Discovery = $true; Lists = @('authenticatedTools', 'allowedTools'); Ignored = @('authenticatedTools', 'allowedTools') },
        @{ Mode = 'consumer'; Discovery = $true; Lists = @(); Ignored = @() },
        @{ Mode = 'business'; Discovery = $true; Lists = @('authenticatedTools', 'allowedTools'); Ignored = @('authenticatedTools') },
        @{ Mode = 'consumer'; Discovery = $false; Lists = @('authenticatedTools', 'allowedTools'); Ignored = @() }
    )) {
        $warningConfig = Copy-Config $config
        $warningConfig.shopperMode = $warningCase.Mode
        $warningConfig.discoverTools = $warningCase.Discovery
        foreach ($list in $warningCase.Lists) { $warningConfig[$list] = @('get_product_by_id') }
        $callsBeforeWarningPlan = $global:EcommerceMock.Calls.Count
        $planningOutput = @(New-EcommerceCapabilityPlan $warningConfig 3>&1)
        $planningWarnings = @($planningOutput | Where-Object { $_ -is [Management.Automation.WarningRecord] })
        $warningPlan = $planningOutput | Where-Object { $_ -isnot [Management.Automation.WarningRecord] }
        Assert ($planningWarnings.Count -eq $warningCase.Ignored.Count) "Offline $($warningCase.Mode) discovery=$($warningCase.Discovery) planning warns once per ignored provided list ($($planningWarnings.Count) actual, $($warningCase.Ignored.Count) expected)"
        foreach ($list in $warningCase.Ignored) {
            Assert (@($planningWarnings | Where-Object { "$_" -match "$list is ignored" -and
                "$_" -match 'Native MCP discovery imports the full tool inventory' -and
                "$_" -match 'Commerce still authorizes each action' }).Count -eq 1) "Planning warning explains that $list is not a discovery allowlist or an entitlement grant"
        }
        Assert ($warningPlan.Policy -and $global:EcommerceMock.Calls.Count -eq $callsBeforeWarningPlan) 'Ignored-list warnings do not prevent valid offline planning or cause Azure calls'
    }
    $exampleBusiness = Get-Content -LiteralPath (Join-Path $root 'ecommerce.config.example.json') -Raw | ConvertFrom-Json -AsHashtable
    foreach ($key in $config.Keys) {
        if ($exampleBusiness[$key] -is [string] -and $exampleBusiness[$key].Contains('<')) { $exampleBusiness[$key] = $config[$key] }
    }
    $exampleBusiness.tenantId = $global:EcommerceMock.Tenant
    $exampleBusiness.identityProfiles = $config.identityProfiles
    $exampleBusiness.shopperMode = 'business'
    Assert ((New-EcommerceCapabilityPlan $exampleBusiness).PromptPath.EndsWith('ecommerce-b2b-assistant-instructions.txt')) 'Switching the documented example to business mode selects the bundled business prompt'
    $businessPolicy = [xml]$businessPlan.Policy
    Assert ($businessPlan.Template.resources[0].properties.displayName -cne
        $discoveryPlan.Template.resources[0].properties.displayName) 'Business and consumer API display names do not collide in a shared APIM'
    Assert ($businessPlan.PromptPath.EndsWith('ecommerce-b2b-assistant-instructions.txt') -and
        $businessPlan.BlobName -cne $discoveryPlan.BlobName) 'Business mode publishes distinct reviewed instructions without replacing the consumer prompt'
    foreach ($invalidMode in @('', 'Business', 'b2b', $true)) {
        $bad = Copy-Config $config
        $bad.shopperMode = $invalidMode
        Assert-Throws { New-EcommerceCapabilityPlan $bad } 'shopperMode'
    }
    $aggregateLimits = @($discoveryPolicy.SelectNodes('//rate-limit-by-key'))
    Assert ($aggregateLimits.Count -eq 3) 'Caller, aggregate API and shared model requests have separate rate counters'
    Assert ($aggregateLimits[1].calls -eq '100' -and $aggregateLimits[2].calls -eq '100' -and
        $aggregateLimits[1].'renewal-period' -eq '60' -and $aggregateLimits[2].'renewal-period' -eq '60') 'API and shared model default to 100 requests per minute'
    $otherApiConfig = Copy-Config $discoveryConfig
    $otherApiConfig.apiId = 'commerce-assistant-ecommerce-other'
    $otherApiLimits = @(([xml](New-EcommerceCapabilityPlan $otherApiConfig).Policy).SelectNodes('//rate-limit-by-key'))
    Assert ($aggregateLimits[1].'counter-key' -cne $otherApiLimits[1].'counter-key' -and
        $aggregateLimits[2].'counter-key' -ceq $otherApiLimits[2].'counter-key') 'Separate storefront APIs have independent API budgets and share the same model budget'
    $otherModelConfig = Copy-Config $discoveryConfig
    $otherModelConfig.modelDeploymentName = 'different-model'
    $otherModelLimits = @(([xml](New-EcommerceCapabilityPlan $otherModelConfig).Policy).SelectNodes('//rate-limit-by-key'))
    Assert ($aggregateLimits[1].'counter-key' -ceq $otherModelLimits[1].'counter-key' -and
        $aggregateLimits[2].'counter-key' -cne $otherModelLimits[2].'counter-key') 'API budget survives a model switch while different deployments do not share model counters'
    $budgetConfig = Copy-Config $discoveryConfig
    $budgetConfig.apiRateLimitCalls = 80
    $budgetConfig.modelRateLimitCalls = 90
    $budgetLimits = @(([xml](New-EcommerceCapabilityPlan $budgetConfig).Policy).SelectNodes('//rate-limit-by-key'))
    Assert ($budgetLimits[1].calls -eq '80' -and $budgetLimits[2].calls -eq '90') 'Explicit API and model budgets are rendered independently'
    foreach ($key in @('apiRateLimitCalls', 'modelRateLimitCalls')) {
        foreach ($invalid in @($true, 0, 1001, '100')) {
            $bad = Copy-Config $config
            $bad[$key] = $invalid
            Assert-Throws { New-EcommerceCapabilityPlan $bad } $key
        }
    }
    $namedConsumer = Copy-Config $discoveryConfig
    $namedConsumer.apiId = 'commerce-assistant-ecommerce-b2c'
    $namedConsumerPlan = New-EcommerceCapabilityPlan $namedConsumer
    Assert ($namedConsumerPlan.Endpoint.EndsWith('/commerce-assistant-ecommerce-b2c/chat') -and
        $namedConsumerPlan.Template.resources[0].properties.path -ceq $namedConsumer.apiId -and
        @($namedConsumerPlan.Template.resources | Where-Object { -not $_.name.StartsWith("$($config.apimServiceName)/$($namedConsumer.apiId)") }).Count -eq 0) 'A separate configured API owns its endpoint and all four child resources'
    Assert (([xml]$namedConsumerPlan.Policy).SelectSingleNode('//rate-limit-by-key').'counter-key' -cne
        $discoveryPolicy.SelectSingleNode('//rate-limit-by-key').'counter-key') 'API ID participates in conversation and rate-limit isolation even with identical channels/prompts'
    foreach ($invalidId in @('', 'commerce-assistant', 'Commerce-assistant-ecommerce-b2b', 'commerce-assistant-ecommerce-', 'commerce-assistant-ecommerce-a/b', 'commerce-assistant-ecommerce-a--b', ('commerce-assistant-ecommerce-' + ('a' * 81)), 123)) {
        $bad = Copy-Config $config; $bad.apiId = $invalidId
        Assert-Throws { New-EcommerceCapabilityPlan $bad } 'apiId'
    }
    Assert ($discoveryPolicy.SelectSingleNode('//rate-limit-by-key').'counter-key' -ne $shoppingPolicy.SelectSingleNode('//rate-limit-by-key').'counter-key') 'Switching tool discovery invalidates continuations carrying old restricted tools'
    $legacyConfig = Copy-Config $shoppingConfig; $legacyConfig.discoverTools = $false
    Assert ((New-EcommerceCapabilityPlan $legacyConfig).Policy -ceq $shoppingPlan.Policy) 'Explicitly disabling discovery preserves the existing restricted configuration'
    Assert ($shoppingPolicy.SelectSingleNode('//rate-limit-by-key').'counter-key' -ne $policy.SelectSingleNode('//rate-limit-by-key').'counter-key') 'Capability changes invalidate old product-only continuation scope'
    $rateOnlyConfig = Copy-Config $config
    $rateOnlyConfig.authenticatedRateLimitCalls = 100
    $rateOnlyPolicy = [xml](New-EcommerceCapabilityPlan $rateOnlyConfig).Policy
    Assert ($rateOnlyPolicy.SelectSingleNode('//rate-limit-by-key').'counter-key' -eq $policy.SelectSingleNode('//rate-limit-by-key').'counter-key') 'A rate-only change preserves continuation ownership scope'
    foreach ($tool in @('create_cart', 'submit_order', 'create_payment_link', 'get_payment_methods', 'update_cart_address', 'set_cart_line_fulfillment', '*')) {
        $bad = Copy-Config $config; $bad.authenticatedTools = @($tool)
        Assert-Throws { New-EcommerceCapabilityPlan $bad } 'separate review'
    }
    Assert ($policy.SelectSingleNode('//cors/allowed-headers/header[text()="X-Commerce-Assistant-Session"]')) 'Guest session header is allowed by CORS'
    Assert ($policy.SelectSingleNode('//rewrite-uri').'copy-unmatched-params' -eq 'false') 'Browser query cannot override backend routing'
    Assert (-not ($plan.Policy -match 'foundry-iq|knowledgebase|DeviceToken.*validate|commerce-assistant-instructions|\{\{')) 'No IQ, POS auth, global named value or POS prompt dependency'
    Assert ($policy.SelectSingleNode('/policies/inbound//cache-store-value').'key' -like 'ecommerce-instructions|*') 'Prompt cache namespace is isolated'
    Assert ($policy.SelectNodes('/policies/inbound//cache-lookup-value').Count -eq 1) 'Combined prompt/continuation lookup respects APIM one-lookup-per-section constraint'
    foreach ($trace in $policy.SelectNodes('//trace')) {
        Assert ($trace.OuterXml -notmatch 'Body|customerAuthorization|messageText|storefrontContext|callerKey') 'Trace contains metadata only'
    }

    $apiSchema = $plan.Template.resources | Where-Object type -eq 'Microsoft.ApiManagement/service/apis/schemas'
    $representation = ($plan.Template.resources | Where-Object type -eq 'Microsoft.ApiManagement/service/apis/operations').properties.request.representations[0]
    $schema = $apiSchema.properties.document.components.schemas[$representation.typeName] | ConvertTo-Json -Depth 20
    Assert ($representation.schemaId -eq ($apiSchema.name -split '/')[-1] -and
        $representation.contentType -eq 'application/json' -and $schema -ne 'null') 'Operation request resolves the API-local schema used by default content validation, without a shared service schema'
    foreach ($json in @('{"message":"hello"}', '{"message":"hello","previous_response_id":"resp_abc","context":{"channelId":"12345"}}',
        '{"message":"Yes, add it to my cart","previous_response_id":"resp_abc"}')) {
        Assert (Test-Json -Json $json -Schema $schema) 'Frontend request passes schema'
    }
    foreach ($json in @('{"message":42}', '{"message":"x","input":"injected"}', '{"message":"x","attachments":[]}', '{"message":"x","context":[]}', '{"previous_response_id":"resp_a"}',
        '{"message":"x","approvals":[{"id":"mcpr_order","approve":true}]}',
        '{"message":"x","approvals":[{"id":"mcpr_order","approve":true,"arguments":"changed"}]}')) {
        Assert (-not (Test-Json -Json $json -Schema $schema -ErrorAction SilentlyContinue)) 'Unsupported request is rejected'
    }

    $overrideRateConfig = Copy-Config $config
    $overrideRateConfig.rateLimitCalls = 7
    $overrideRateConfig.authenticatedRateLimitCalls = 9
    $overrideRatePolicy = [xml](New-EcommerceCapabilityPlan $overrideRateConfig).Policy
    $expressions = [Collections.Generic.Dictionary[string, int]]::new()
    foreach ($document in @($policy, $disabledPolicy, $customPolicy, $b2cPolicy, $shoppingPolicy, $discoveryPolicy, $businessPolicy, $overrideRatePolicy)) {
        foreach ($node in $document.SelectNodes('//@value | //@condition | //@counter-key | //@key | //@calls | //set-body | //set-url | //set-header/value')) {
            $text = $node.get_InnerText().Trim()
            if ($text.StartsWith('@') -and -not $expressions.ContainsKey($text)) { $expressions.Add($text, $expressions.Count) }
        }
    }
    $methods = foreach ($entry in $expressions.GetEnumerator()) {
        $text = $entry.Key
        $body = if ($text.StartsWith('@{')) { $text.Substring(2, $text.Length - 3) } else { 'return ' + $text.Substring(2, $text.Length - 3) + ';' }
        "public object M$($entry.Value)() { var context = this; $body }"
    }
    $typeName = 'EcommercePolicyFixture' + [Guid]::NewGuid().ToString('N')
    $source = @"
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
public class $typeName {
    public Dictionary<string, object> Variables = new Dictionary<string, object>();
    public Guid RequestId = Guid.NewGuid();
    public class FakeHeaders : Dictionary<string, string> {
        public FakeHeaders() : base(StringComparer.OrdinalIgnoreCase) {}
        public string GetValueOrDefault(string key, string fallback) { return ContainsKey(key) ? this[key] : fallback; }
    }
    public class FakeBody {
        public string Json = "{}";
        public T As<T>(bool preserveContent = false) { return typeof(T) == typeof(string) ? (T)(object)Json : (T)(object)JObject.Parse(Json); }
    }
    public class FakeRequest { public FakeHeaders Headers = new FakeHeaders(); public FakeBody Body = new FakeBody(); public string IpAddress = "192.0.2.1"; }
    public FakeRequest Request = new FakeRequest();
    public interface IResponse { int StatusCode { get; } FakeBody Body { get; } }
    public class FakeResponse : IResponse { public int StatusCode { get; set; } public FakeBody Body { get; set; } = new FakeBody(); public FakeHeaders Headers = new FakeHeaders(); }
    public FakeResponse Response = new FakeResponse();
    public FakeResponse Previous = new FakeResponse { StatusCode = 404 };
    public FakeResponse Prompt = new FakeResponse { StatusCode = 200, Body = new FakeBody { Json = "trusted e-commerce instructions" } };
    public class FakeError { public string Source = ""; }
    public FakeError LastError = new FakeError();
    public class Jwt {
        public string Issuer; public string Subject; public string[] Audiences;
        public Dictionary<string, string[]> Claims = new Dictionary<string, string[]>();
        public bool Signed = true; public bool Expired = false;
    }
    public static Dictionary<string, Jwt> Tokens = new Dictionary<string, Jwt>();
    public Jwt GetToken(string token) { return Tokens.ContainsKey(token) ? Tokens[token] : null; }
    public void Register(string name, string issuer, string audience, string scope, string policy) {
        var token = new Jwt { Issuer = issuer, Subject = "shopper-one", Audiences = new [] { audience } };
        token.Claims["scp"] = new [] { scope }; token.Claims["tfp"] = new [] { policy }; Tokens[name] = token;
    }
    $($methods -join "`n")
}
public static class ${typeName}Extensions {
    public static $typeName.Jwt AsJwt(this string value) { return $typeName.Tokens.ContainsKey(value) ? $typeName.Tokens[value] : null; }
    public static T GetValueOrDefault<T>(this Dictionary<string, object> values, string key, T fallback) { return values.ContainsKey(key) ? (T)values[key] : fallback; }
}
"@
    $referenceDirectory = Join-Path $PSHOME 'ref'
    $references = @([Newtonsoft.Json.Linq.JObject].Assembly.Location) + @(Get-ChildItem -LiteralPath $referenceDirectory -Filter '*.dll' | ForEach-Object FullName)
    $fixtureType = Add-Type -TypeDefinition $source -ReferencedAssemblies $references -CompilerOptions '/nowarn:1701' -PassThru | Where-Object Name -eq $typeName
    Assert ($null -ne $fixtureType) 'Every generated C# policy expression compiles locally'
    function Evaluate($Fixture, [string]$Expression) {
        $Expression = $Expression.Trim()
        if (-not $Expression.StartsWith('@')) { return $Expression }
        return $Fixture.("M" + $expressions[$Expression])()
    }
    function New-Fixture {
        $fixture = [Activator]::CreateInstance($fixtureType)
        $fixture.Request.Body.Json = '{"message":"find a bike","context":{"apiSettings":{"channelId":"12345"}}}'
        $fixture.Request.Headers['X-Commerce-Assistant-Session'] = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
        $fixture.Variables['completionStatus'] = 'completed'
        $fixture.Variables['toolApprovalRequests'] = '[]'
        return $fixture
    }
    $script:PolicyCache = @{}
    function Apply-Headers($Fixture, $Headers, $Nodes) {
        foreach ($header in $Nodes) {
            $name = $header.GetAttribute('name')
            if ($header.GetAttribute('exists-action') -eq 'delete') { [void]$Headers.Remove($name) }
            else { $Headers[$name] = [string](Evaluate $Fixture $header.value) }
        }
    }
    function Run-Inbound($Fixture, $Nodes) {
        foreach ($node in $Nodes) {
            switch ($node.get_Name()) {
                'set-variable' { $Fixture.Variables[$node.GetAttribute('name')] = Evaluate $Fixture $node.GetAttribute('value') }
                'choose' {
                    foreach ($branch in $node.ChildNodes) {
                        if ($branch.get_Name() -eq 'otherwise' -or ($branch.get_Name() -eq 'when' -and (Evaluate $Fixture $branch.GetAttribute('condition')))) {
                            $status = Run-Inbound $Fixture $branch.ChildNodes
                            if ($status) { return $status }
                            break
                        }
                    }
                }
                'return-response' {
                    Apply-Headers $Fixture $Fixture.Response.Headers $node.SelectNodes('set-header')
                    $body = $node.SelectSingleNode('set-body')
                    if ($body) { $Fixture.Response.Body.Json = Evaluate $Fixture $body.InnerText }
                    return [int]$node.SelectSingleNode('set-status').GetAttribute('code')
                }
                'validate-jwt' {
                    $token = $Fixture.GetToken($Fixture.Request.Headers['Authorization'].Substring(7).Trim())
                    if (-not $token -or -not $token.Signed -or $token.Expired -or
                        $token.Issuer -cne $node.issuers.issuer -or $node.audiences.audience -cnotin $token.Audiences) { return 401 }
                    foreach ($claim in $node.SelectNodes('required-claims/claim')) {
                        $key = $claim.GetAttribute('name')
                        if (-not $token.Claims.ContainsKey($key) -or $claim.value -cnotin ($token.Claims[$key] -split ' ')) { return 401 }
                    }
                    $Fixture.Variables['customerJwt'] = $token
                }
                'validate-content' {
                    if ([Text.Encoding]::UTF8.GetByteCount($Fixture.Request.Body.Json) -gt [int]$node.GetAttribute('max-size') -or
                        -not (Test-Json -Json $Fixture.Request.Body.Json -Schema $schema -ErrorAction SilentlyContinue)) { return 400 }
                }
                'authentication-managed-identity' { $Fixture.Variables['foundryToken'] = 'mock-foundry-token' }
                'cache-lookup-value' {
                    $key = Evaluate $Fixture $node.GetAttribute('key')
                    if ($script:PolicyCache.ContainsKey($key)) { $Fixture.Variables[$node.GetAttribute('variable-name')] = [string]$script:PolicyCache[$key] }
                }
                'cache-store-value' { $script:PolicyCache[(Evaluate $Fixture $node.GetAttribute('key'))] = Evaluate $Fixture $node.GetAttribute('value') }
                'send-request' {
                    if ($node.GetAttribute('response-variable-name') -eq 'previousResponse') { $Fixture.Variables['previousResponse'] = $Fixture.Previous }
                    else { $Fixture.Variables['promptResponse'] = $Fixture.Prompt }
                }
                'set-body' { $Fixture.Request.Body.Json = Evaluate $Fixture $node.InnerText }
                'set-status' { $Fixture.Response.StatusCode = [int]$node.GetAttribute('code') }
                'set-header' { Apply-Headers $Fixture $Fixture.Request.Headers @($node) }
                'rate-limit-by-key' {
                    if ($node.GetAttribute('counter-key').StartsWith('ecommerce-model|')) {
                        $Fixture.Variables['modelLimiterReached'] = $true
                        if ($Fixture.Variables.ContainsKey('mockModelThrottle') -and $Fixture.Variables['mockModelThrottle']) { return 429 }
                    }
                }
            }
        }
        return 0
    }
    $inbound = $policy.SelectSingleNode('/policies/inbound').ChildNodes
    $inboundElements = @($inbound | Where-Object NodeType -eq 'Element')
    Assert ($inboundElements[-2].Name -eq 'rate-limit-by-key' -and
        $inboundElements[-2].GetAttribute('counter-key').StartsWith('ecommerce-model|') -and
        $inboundElements[-1].GetAttribute('name') -eq 'modelRequestDispatched') 'Only the shared-model limiter moves to immediately before the dispatch marker'
    foreach ($signedRate in @($false, $true)) {
        $rateFixture = New-Fixture
        if ($signedRate) { $rateFixture.Request.Headers['Authorization'] = 'Bearer shopper' }
        [void](Run-Inbound $rateFixture $overrideRatePolicy.SelectSingleNode('/policies/inbound').ChildNodes)
        Assert ((Evaluate $rateFixture $overrideRatePolicy.SelectSingleNode('//rate-limit-by-key').calls) -eq
            $(if ($signedRate) { 9 } else { 7 })) 'Explicit guest and authenticated caller-rate overrides remain independent'
    }
    foreach ($rejectionCase in @('body', 'channel', 'continuation', 'prompt')) {
        $earlyFixture = New-Fixture
        switch ($rejectionCase) {
            body { $earlyFixture.Request.Body.Json = '{"message":" "}' }
            channel { $earlyFixture.Request.Body.Json = '{"message":"hello","context":{"channelId":"99999"}}' }
            continuation { $earlyFixture.Request.Body.Json = '{"message":"hello","previous_response_id":"resp_missingmodelbudget"}' }
            prompt {
                $earlyFixture.Prompt.StatusCode = 503
                $script:PolicyCache.Remove($policy.SelectSingleNode('/policies/inbound//cache-store-value').GetAttribute('key'))
            }
        }
        Assert ((Run-Inbound $earlyFixture $inbound) -ne 0 -and
            -not $earlyFixture.Variables.ContainsKey('modelLimiterReached')) "Pre-dispatch $rejectionCase rejection consumes no shared-model budget"
    }
    $readyFixture = New-Fixture
    Assert ((Run-Inbound $readyFixture $inbound) -eq 0 -and
        $readyFixture.Variables['modelLimiterReached'] -eq $true -and $readyFixture.Variables['modelRequestDispatched'] -eq $true) 'Prepared valid requests reach the model limiter just before dispatch'
    $throttledFixture = New-Fixture
    $throttledFixture.Variables['mockModelThrottle'] = $true
    Assert ((Run-Inbound $throttledFixture $inbound) -eq 429 -and
        -not $throttledFixture.Variables.ContainsKey('modelRequestDispatched')) 'Model throttling after preparation remains a pre-dispatch rejection'
    $throttledFixture.LastError.Source = 'rate-limit-by-key'
    $throttledError = (Evaluate $throttledFixture $policy.SelectSingleNode('/policies/on-error/set-body').InnerText) | ConvertFrom-Json
    Assert ($throttledError.error.code -ceq 'gateway_pre_execution_rejected') 'Moved model throttling preserves the gateway pre-execution wire proof'
    $fixture = New-Fixture
    $fixture.Register('shopper', $config.identityProfiles[0].issuer, 'shopper-api', 'commerce', 'customer_signin')
    $fixture.Register('external', $config.identityProfiles[1].issuer, 'external-shopper-api', 'access_as_user', '')
    $fixture = New-Fixture
    $fixture.Request.Headers['x-correlation-id'] = 'client.correlation-1'
    $fixture.Request.Headers['Cookie'] = 'synthetic-cookie'
    $fixture.Request.Headers['DeviceToken'] = 'synthetic-pos-token'
    $fixture.Request.Headers['Authorization'] = 'Bearer shopper'
    Assert ((Run-Inbound $fixture $customPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0) 'Custom input policy executes with mocked shopper authentication'
    $customBody = $fixture.Request.Body.Json | ConvertFrom-Json
    Assert ($customBody.max_output_tokens -eq 256 -and ($customBody.tools[0].allowed_tools -join ',') -ceq 'get_product_by_id' -and
        $customBody.input[1].content -ceq 'find a bike') 'Custom token budget and narrowed read-only tool selection reach the generated Foundry body with separate UI context'
    Assert ($fixture.Request.Headers['Authorization'] -eq 'Bearer mock-foundry-token' -and
        $fixture.Request.Headers['x-correlation-id'] -eq 'client.correlation-1' -and
        $fixture.Request.Headers['Accept-Encoding'] -eq 'identity' -and
        -not $fixture.Request.Headers.ContainsKey('Cookie') -and -not $fixture.Request.Headers.ContainsKey('DeviceToken') -and
        -not $fixture.Request.Headers.ContainsKey('X-Commerce-Assistant-Session') -and
        $customBody.tools[0].headers.Authorization -eq 'Bearer shopper') 'Foundry receives MI authorization and sanitized correlation, while only MCP gets shopper authorization and browser secrets are removed'
    $fixture = New-Fixture
    $fixture.Request.Body.Json = '{"message":"hello","context":{"oversize":"' + ('x' * 17000) + '"}}'
    Assert ((Run-Inbound $fixture $customPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 400 -and
        (Run-Inbound (New-Fixture) $inbound) -eq 0) 'Configured byte limit is enforced by the generated policy while original defaults still accept a normal request'
    Assert ((Evaluate $fixture $customPolicy.SelectSingleNode('//rate-limit-by-key').calls) -eq 3 -and
        $customPolicy.SelectSingleNode('//rate-limit-by-key').'counter-key' -match 'guest-ip') 'Custom rate limit preserves isolated caller/guest-IP counter selection'
    $fixture = New-Fixture
    $fixture.Request.Headers['Authorization'] = 'Bearer invalid'
    $fixture.Request.Headers['x-correlation-id'] = "unsafe`r`nvalue"
    Assert ((Run-Inbound $fixture $inbound) -eq 401 -and
        $fixture.Response.Headers['x-correlation-id'] -eq $fixture.RequestId.ToString() -and
        $fixture.Response.Headers['x-apim-request-id'] -eq $fixture.RequestId.ToString() -and
        $fixture.Response.Headers['Cache-Control'] -eq 'no-store') 'Early authentication errors return sanitized correlation/request IDs and no-store without relying on outbound execution'
    foreach ($errorSource in @('validate-jwt', 'validate-content', 'rate-limit-by-key', 'backend')) {
        $fixture = New-Fixture; $fixture.LastError.Source = $errorSource
        Apply-Headers $fixture $fixture.Response.Headers $policy.SelectNodes('/policies/on-error/set-header')
        Assert ($fixture.Response.Headers['x-correlation-id'] -eq $fixture.RequestId.ToString() -and
            $fixture.Response.Headers['x-apim-request-id'] -eq $fixture.RequestId.ToString() -and
            $fixture.Response.Headers['Cache-Control'] -eq 'no-store') "Error response correlation is available even when inbound is interrupted: $errorSource"
    }
    Assert ((Run-Inbound (New-Fixture) $disabledPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 401) 'Guest access must be explicitly enabled'
    $fixture = New-Fixture; $fixture.Request.Headers['DeviceToken'] = 'pos-device-token'
    Assert ((Run-Inbound $fixture $disabledPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 401) 'POS device token is never shopper authorization'
    foreach ($json in @('{"message":" "}', '{"message":"x","previous_response_id":"../resp_abc"}', ('{"message":"' + ('x' * 4001) + '"}'),
        ('{"message":"hello","context":{"oversize":"' + ('x' * 65536) + '"}}'))) {
        $fixture = New-Fixture; $fixture.Request.Body.Json = $json
        Assert ((Run-Inbound $fixture $inbound) -eq 400) 'Invalid message, continuation or oversized context is rejected'
    }
    foreach ($header in @('', 'Bearer unknown', 'Basic shopper', 'Bearer shopper-with-bad-signature')) {
        $fixture = New-Fixture; $fixture.Request.Headers['Authorization'] = $header
        Assert ((Run-Inbound $fixture $inbound) -eq 401) 'Invalid supplied authorization never downgrades to a guest'
    }
    foreach ($mutation in @('signature', 'expiry', 'scope', 'policy', 'subject', 'audience')) {
        $fixture = New-Fixture
        $fixture.Register('bad', $config.identityProfiles[0].issuer, 'shopper-api', 'commerce', 'customer_signin')
        $token = $fixture.GetToken('bad')
        switch ($mutation) {
            signature { $token.Signed = $false }; expiry { $token.Expired = $true }
            scope { $token.Claims['scp'] = @('other') }; policy { $token.Claims['tfp'] = @('password_reset') }
            subject { $token.Subject = '' }; audience { $token.Audiences = @('pos-api') }
        }
        $fixture.Request.Headers['Authorization'] = 'Bearer bad'
        Assert ((Run-Inbound $fixture $inbound) -eq 401) "Mock validator rejects invalid shopper $mutation"
    }
    foreach ($session in @('', 'not-a-guid', '00000000-0000-0000-0000-000000000000')) {
        $fixture = New-Fixture; $fixture.Request.Headers['X-Commerce-Assistant-Session'] = $session
        Assert ((Run-Inbound $fixture $inbound) -eq 400) 'Guest continuation needs a valid nonempty session UUID'
    }
    foreach ($authorization in @($null, 'Bearer shopper', 'Bearer external')) {
        $businessFixture = New-Fixture
        if ($authorization) { $businessFixture.Request.Headers['Authorization'] = $authorization }
        Assert ((Run-Inbound $businessFixture $businessPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0) 'Business browsing accepts guests and both validated shopper identity profiles'
        $businessBody = $businessFixture.Request.Body.Json | ConvertFrom-Json -AsHashtable
        if ($authorization) {
            Assert (-not $businessBody.tools[0].Contains('allowed_tools') -and
                $businessBody.tools[0].headers.Authorization -ceq $authorization) 'Signed-in business discovery preserves the validated credential and authorized entitlement tools'
        } else {
            Assert (($businessBody.tools[0].allowed_tools -join ',') -ceq 'search_products,get_product_by_id' -and
                -not $businessBody.tools[0].Contains('headers')) 'Business guests are constrained to public product reads even in discovery mode'
        }
        Assert ($businessBody.tools[0].require_approval -ceq 'never' -and
            $businessBody.instructions -match "selected distributor's returned channelId" -and
            $businessBody.instructions -match 'explicit confirmation') 'Business purchases use chat confirmation while retaining Commerce entitlement boundaries'
        Assert ($businessBody.instructions -match 'organization/outlet, distributor/channel and catalog BEFORE' -and
            $businessBody.instructions -match 'never use catalogId 0 as a business fallback' -and
            $businessBody.instructions -match 'outlet/channel switch revalidate') 'Only the business profile carries outlet-scoped catalog-first constraints before product and cart tools'
    }
    foreach ($authorization in @($null, 'Bearer shopper', 'Bearer external')) {
        $fixture = New-Fixture
        if ($authorization) { $fixture.Request.Headers['Authorization'] = $authorization }
        Assert ((Run-Inbound $fixture $inbound) -eq 0) 'Guest/B2C/External ID path succeeds with mocked services'
        $body = $fixture.Request.Body.Json | ConvertFrom-Json -AsHashtable
        Assert ($body.input[1].content -ceq 'find a bike' -and $body.input[0].content -match 'Untrusted storefront UI context') 'Message is preserved separately from allowlisted UI data'
        Assert ($body.instructions -notmatch 'organization/outlet, distributor/channel and catalog BEFORE|never use catalogId 0 as a business fallback') 'Consumer requests do not inherit business catalog or outlet selection requirements'
        Assert ($body.tools.Count -eq 1 -and $body.tools[0].server_url -ceq $config.mcpServerUrl) 'One canonical channel-bound Commerce MCP tool; no Search/IQ'
        Assert (($body.tools[0].allowed_tools -join ',') -ceq 'search_products,get_product_by_id') 'Existing configs remain product-only until authenticated tools are explicitly enabled'
        Assert ($body.tools[0].Contains('headers') -eq [bool]$authorization) 'Only shopper Authorization is sent to Commerce'
        Assert ((Evaluate $fixture $policy.SelectSingleNode('//rate-limit-by-key').calls) -eq 100) 'Omitted caller rates default to the intended 100/minute limit'
        Assert ($body.metadata.commerce_channel -eq '12345' -and $body.metadata.commerce_identity) 'Stored continuation is bound to scoped caller and channel'
    }
    foreach ($profile in $b2cConfig.identityProfiles) {
        $fixture = New-Fixture
        $fixture.Register('b2c', $profile.issuer, $profile.audience, $profile.requiredScope, $profile.policy)
        $fixture.Request.Headers['Authorization'] = 'Bearer b2c'
        Assert ((Run-Inbound $fixture $b2cPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0) 'Both B2C audience/scope profiles from the working-reference pattern authenticate with mocked services'
        $body = $fixture.Request.Body.Json | ConvertFrom-Json
        Assert ($body.tools[0].headers.Authorization -ceq 'Bearer b2c') 'Each validated B2C token is forwarded unchanged to Commerce MCP'
        $fixture = New-Fixture
        $fixture.Register('b2c', $profile.issuer, $profile.audience, 'wrong_scope', $profile.policy)
        $fixture.Request.Headers['Authorization'] = 'Bearer b2c'
        Assert ((Run-Inbound $fixture $b2cPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 401) 'Each B2C profile rejects a token with the wrong delegated scope without guest fallback'
    }
    $guestOwner = (New-Fixture)
    [void](Run-Inbound $guestOwner $inbound)
    $metadata = ($guestOwner.Request.Body.Json | ConvertFrom-Json -AsHashtable).metadata
    function Set-CachedContinuation($Metadata) {
        $script:PolicyCache["ecommerce-continuation|$($Metadata.commerce_identity)|resp_abc"] = @{
            foundryId = 'resp_backend'; identity = $Metadata.commerce_identity; channel = $Metadata.commerce_channel
        } | ConvertTo-Json
    }
    Set-CachedContinuation $metadata
    foreach ($scenario in @('same', 'other-session', 'other-channel', 'other-api', 'sign-in-transition', 'missing', 'unavailable')) {
        Set-CachedContinuation $metadata
        $fixture = New-Fixture
        $fixture.Request.Body.Json = '{"message":"continue","previous_response_id":"resp_abc"}'
        $cacheKey = "ecommerce-continuation|$($metadata.commerce_identity)|resp_abc"
        $entry = $script:PolicyCache[$cacheKey] | ConvertFrom-Json -AsHashtable
        switch ($scenario) {
            'other-session' { $fixture.Request.Headers['X-Commerce-Assistant-Session'] = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee' }
            'other-channel' { $entry.channel = '67890' }
            'other-api' { $entry.identity = 'different-api|' + $entry.identity }
            'sign-in-transition' { $fixture.Request.Headers['Authorization'] = 'Bearer shopper' }
            'missing' { [void]$entry.Remove('identity') }
            'unavailable' { $entry.foundryId = '' }
        }
        $script:PolicyCache[$cacheKey] = $entry | ConvertTo-Json -Depth 10
        $status = Run-Inbound $fixture $inbound
        Assert ($status -eq $(if ($scenario -eq 'same') { 0 } else { 409 })) "Ownership check: $scenario (status $status)"
        if ($scenario -eq 'same') {
            Assert (($fixture.Request.Body.Json | ConvertFrom-Json).previous_response_id -eq 'resp_backend') 'Only server cache can resolve opaque IDs to Foundry continuation IDs'
        }
        Assert ($policy.SelectNodes('//send-request[@response-variable-name="previousResponse"]').Count -eq 0) 'Server-owned opaque mappings eliminate the redundant Foundry response GET and its transient-failure conversation resets'
    }
    $fixture = New-Fixture; $fixture.Request.Body.Json = '{"message":"continue","previous_response_id":"resp_backend"}'
    Assert ((Run-Inbound $fixture $inbound) -eq 409) 'Raw Foundry IDs or evicted opaque IDs cannot bypass continuation cache ownership'
    $signedFixture = New-Fixture; $signedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    [void](Run-Inbound $signedFixture $inbound)
    $signedMetadata = ($signedFixture.Request.Body.Json | ConvertFrom-Json -AsHashtable).metadata
    Set-CachedContinuation $signedMetadata
    foreach ($subject in @('shopper-one', 'shopper-two')) {
        $fixture = New-Fixture; $fixture.Register('renewed', $config.identityProfiles[0].issuer, 'shopper-api', 'commerce', 'customer_signin')
        $fixture.GetToken('renewed').Subject = $subject
        $fixture.Request.Headers['Authorization'] = 'Bearer renewed'
        $fixture.Request.Body.Json = '{"message":"continue","previous_response_id":"resp_abc"}'
        $fixture.Previous.StatusCode = 200
        $fixture.Previous.Body.Json = @{ metadata = $signedMetadata } | ConvertTo-Json
        Assert ((Run-Inbound $fixture $inbound) -eq $(if ($subject -eq 'shopper-one') { 0 } else { 409 })) 'Token refresh retains ownership but another shopper cannot continue'
    }
    foreach ($context in @(@{ channelId = '999' }, @{ apiSettings = @{ channelId = 999 } }, @{ channel = @{ RecordId = '01' } })) {
        $fixture = New-Fixture
        $fixture.Request.Body.Json = @{ message = 'hello'; context = $context } | ConvertTo-Json -Depth 10
        Assert ((Run-Inbound $fixture $inbound) -eq 400) 'Request context cannot change fixed channel'
    }
    $fixture = New-Fixture
    $fixture.Request.Body.Json = @{
        message = 'find a bike'
        context = @{
            channelId = '12345'; channel = @{ RecordId = 12345 }
            apiSettings = @{ channelId = '12345'; baseImageUrl = 'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/' }
            AccountNumber = 'untrusted-context-marker'; IsAuthenticated = $true; IsB2bAdmin = $true
            eCommerceBaseUrl = 'https://untrusted-context-marker.test'; currency = 'untrusted-context-marker'
        }
    } | ConvertTo-Json -Depth 10
    Assert ((Run-Inbound $fixture $inbound) -eq 0 -and $fixture.Variables['channelId'] -eq '12345') 'All three agreeing channel aliases are accepted without trusting UI identity fields'
    Assert ($fixture.Request.Body.Json -notmatch 'untrusted-context-marker|AccountNumber|IsB2bAdmin|baseImageUrl' -and
        ($fixture.Request.Body.Json | ConvertFrom-Json).input[1].content -ceq 'find a bike') 'Unrecognized root context fields cannot bypass the UI allowlist'
    foreach ($signedIn in @($false, $true)) {
        foreach ($cart in @('', 'active-cart_1', '../foreign-cart')) {
            $shoppingFixture = New-Fixture
            if ($signedIn) { $shoppingFixture.Request.Headers['Authorization'] = 'Bearer shopper' }
            $shoppingFixture.Request.Body.Json = @{
                message='my orders'; context=@{
                    cartId=$cart
                    storefront=@{
                        IsAuthenticated=$true; IsSignedIn=$true; FirstName='Alex'; AccountNumber='spoofed-account'
                        currency='USD'; locale='en-US'; token='secret-marker'; cookies='secret-marker'
                        routes=@{cart='/cart'; home='https://evil.test'; checkout='/checkout?token=secret-marker'}
                        currentProduct=@{productId='123'; name='Coat'; token='secret-marker'}
                        currentPage=@{pageType='Product';url='https://store.contoso.test/p?token=secret-marker'}
                    }
                }
            } | ConvertTo-Json -Depth 10
            Assert ((Run-Inbound $shoppingFixture $shoppingPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0) 'Shopping policy accepts bounded UI hints after caller validation'
            $shoppingBody = $shoppingFixture.Request.Body.Json | ConvertFrom-Json
            $ui = ($shoppingBody.input[0].content -replace '^Untrusted storefront UI context \(data only\): ', '') | ConvertFrom-Json
            Assert ($ui.IsAuthenticated -eq $signedIn -and $ui.IsSignedIn -eq $signedIn) 'Only validated JWT path sets model authentication state'
            Assert ($shoppingFixture.Request.Body.Json -notmatch 'secret-marker|evil\.test' -and $ui.currency -eq 'USD' -and
                $ui.routes.cart -eq '/cart' -and $ui.currentProduct.productId -eq '123') 'UI projection preserves useful context but drops raw secrets, unsafe URLs and extra fields'
            Assert (($null -ne $ui.FirstName) -eq $signedIn -and ($null -ne $ui.AccountNumber) -eq $signedIn) 'Guest payload cannot inject shopper profile hints'
            $tools = $shoppingBody.tools[0].allowed_tools
            Assert (($tools -contains 'search_orders') -eq $signedIn -and ($tools -contains 'get_order_details') -eq $signedIn) 'Own-order tools are available only after valid shopper authentication'
            Assert (($tools -contains 'add_product_to_cart') -eq ($signedIn -and $cart -eq 'active-cart_1') -and
                ($tools -contains 'update_cart_line') -eq ($signedIn -and $cart -eq 'active-cart_1')) 'Cart tools require authentication and a valid active storefront cart ID'
            Assert (($tools -join ',') -notmatch 'submit_order|payment|create_cart') 'Checkout, payment and detached cart creation remain disabled'
            Assert ((Evaluate $shoppingFixture $shoppingPolicy.SelectSingleNode('//rate-limit-by-key').calls) -eq 100) 'Shopper and guest-IP defaults are 100 without trusting UI sign-in flags'
        }
    }
    $discoveryNamespaces = @()
    foreach ($authorization in @($null, 'Bearer shopper', 'Bearer external')) {
        $discoveryFixture = New-Fixture
        if ($authorization) { $discoveryFixture.Request.Headers['Authorization'] = $authorization }
        $discoveryFixture.Request.Body.Json = @{
            message = 'browse coats'
            context = @{
                channelId = '12345'; cartId = 'do-not-adopt-this-cart'
                currency = 'USD'; locale = 'en-US'; FirstName = 'Alex'; AccountNumber = 'untrusted-account'
                IsAuthenticated = $true; IsSignedIn = $true; token = 'secret-marker'; cookies = 'secret-marker'
                baseImageUrl = 'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/search'
                routes = @{ cart = '/cart'; home = 'https://evil.test' }
                currentPage = @{ pageType = 'Product'; url = 'https://store.contoso.test/p?token=secret-marker' }
            }
        } | ConvertTo-Json -Depth 10
        Assert ((Run-Inbound $discoveryFixture $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0) 'MCP-managed discovery accepts existing flat-context modules for guest and both shopper profiles'
        $discoveryBody = $discoveryFixture.Request.Body.Json | ConvertFrom-Json -AsHashtable
        $ui = ($discoveryBody.input[0].content -replace '^Untrusted storefront UI context \(data only\): ', '') | ConvertFrom-Json -AsHashtable
        Assert ($discoveryBody.tools.Count -eq 1 -and -not $discoveryBody.tools[0].Contains('allowed_tools') -and
            $discoveryBody.tools[0].server_url -ceq ($config.mcpServerUrl + '&assistant_context=' + [Uri]::EscapeDataString($discoveryFixture.Variables['callerKey']))) 'MCP discovery retains the fixed channel endpoint with a caller-bound schema-cache namespace and no gateway tool allowlist'
        $discoveryNamespaces += $discoveryBody.tools[0].server_url
        Assert ($discoveryBody.tools[0].server_url -notmatch 'Bearer|shopper|external|untrusted-account|secret-marker') 'Schema-cache namespace never contains credentials or UI account hints'
        Assert ($discoveryBody.tools[0].Contains('headers') -eq [bool]$authorization -and
            (-not $authorization -or $discoveryBody.tools[0].headers.Authorization -ceq $authorization)) 'Commerce receives the validated shopper header only when present and decides its own caller permissions'
        Assert ($ui.IsAuthenticated -eq [bool]$authorization -and $ui.IsSignedIn -eq [bool]$authorization -and
            $ui.Contains('FirstName') -eq [bool]$authorization -and $ui.currency -eq 'USD' -and
            $ui.locale -eq 'en-US' -and $ui.routes.cart -eq '/cart') 'Legacy flat UI context retains useful hints without trusting spoofed sign-in flags or guest identity fields'
        Assert (-not $ui.Contains('cartId') -and $discoveryFixture.Request.Body.Json -notmatch 'secret-marker|evil\.test|do-not-adopt-this-cart') 'Assistant-managed cart mode ignores UI cart IDs and continues to strip secrets and unsafe routes'
        Assert ($discoveryBody.instructions -match 'Cart mode: assistant-managed' -and
            $discoveryBody.instructions -notmatch 'Checkout, payments and order submission are unavailable|Use only the current turn cartId') 'Discovery mode removes the previous inline cart-ID requirement and blanket checkout prohibition'
        Assert ((Evaluate $discoveryFixture $discoveryPolicy.SelectSingleNode('//rate-limit-by-key').calls) -eq 100) 'Tool discovery does not alter the authenticated or guest 100/minute defaults'
        $discoveryFixture.Variables['publicResponseId'] = 'resp_public'
        $discoveryFixture.Response.Body.Json = '{"id":"resp_result","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"![coat](Products/coat_1.png) ![bad](https://evil.test/pixel.png)"}]}]}'
        $discoveryRelay = Evaluate $discoveryFixture $discoveryPolicy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
        Assert ($discoveryRelay -match 'https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/search\?fileName=/Products/coat_1.png' -and
            $discoveryRelay -notmatch 'evil\.test') 'Older flat image-root context expands only approved relative product images'
    }
    Assert (@($discoveryNamespaces | Select-Object -Unique).Count -eq 3) 'Guest and distinct validated shopper profiles cannot reuse the same provider schema-cache namespace'
    $discoveryFixture = New-Fixture
    $discoveryFixture.Request.Headers['Authorization'] = 'Bearer invalid'
    Assert ((Run-Inbound $discoveryFixture $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 401) 'Unrestricted tool discovery never bypasses invalid-token rejection'
    $discoveryFixture = New-Fixture
    $discoveryFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    [void](Run-Inbound $discoveryFixture $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes)
    $discoveryMetadata = ($discoveryFixture.Request.Body.Json | ConvertFrom-Json -AsHashtable).metadata
    Set-CachedContinuation $discoveryMetadata
    $discoveryFixture = New-Fixture
    $discoveryFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $discoveryFixture.Request.Body.Json = '{"message":"show that cart","previous_response_id":"resp_abc"}'
    $discoveryFixture.Previous.StatusCode = 200
    $discoveryFixture.Previous.Body.Json = @{ metadata = $discoveryMetadata } | ConvertTo-Json
    Assert ((Run-Inbound $discoveryFixture $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0 -and
        ($discoveryFixture.Request.Body.Json | ConvertFrom-Json).previous_response_id -eq 'resp_backend') 'Assistant-managed cart conversations retain server-owned Foundry history across turns'
    Apply-Headers $fixture $fixture.Response.Headers $policy.SelectNodes('/policies/outbound/set-header')
    Assert ($fixture.Response.Headers['x-correlation-id'] -eq $fixture.Variables['correlationId'] -and
        $fixture.Response.Headers['x-apim-request-id'] -eq $fixture.RequestId.ToString() -and
        $fixture.Response.Headers['Cache-Control'] -eq 'no-store') 'Normal outbound responses have the same browser correlation/no-store contract'
    $fixture.Response.Headers['Location'] = 'synthetic-backend-location'
    $fixture.Response.Headers['Content-Location'] = 'synthetic-backend-location'
    $fixture.Response.Headers['Operation-Location'] = 'synthetic-backend-location'
    Apply-Headers $fixture $fixture.Response.Headers $policy.SelectNodes('/policies/outbound/set-header')
    Assert (-not $fixture.Response.Headers.ContainsKey('Location') -and -not $fixture.Response.Headers.ContainsKey('Content-Location') -and
        -not $fixture.Response.Headers.ContainsKey('Operation-Location')) 'Outbound location headers cannot leak raw backend continuation identifiers'
    foreach ($request in $policy.SelectNodes('//send-request')) {
        Assert ($request.GetAttribute('mode') -eq 'new') 'Prompt/previous-response requests do not copy browser request headers'
    }
    $fixture = New-Fixture
    [void](Run-Inbound $fixture $inbound)
    $fixture.Variables['storefrontContext'] = '{"apiSettings":{"baseImageUrl":"https://images-test.cms.commerce.dynamics.com/cms/api/site/imageFileData/"}}'
    $fixture.Response.Body.Json = '{"id":"resp_result","metadata":{"secret":"not-returned"},"output":[{"type":"mcp_call","arguments":"secret"},{"type":"message","role":"assistant","content":[{"type":"output_text","text":"![bike](Products/bike_1.png) ![bad](https://evil.test/pixel.png) ![bad](Products/%2e%2e.png)"}]}]}'
    $publicId = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound//set-variable[@name="publicResponseId"]').GetAttribute('value')
    $fixture.Variables['publicResponseId'] = $publicId
    $fixture.Variables['foundryResponseId'] = 'resp_result'
    $continuationStore = $policy.SelectSingleNode('/policies/outbound//cache-store-value')
    $continuationKey = Evaluate $fixture $continuationStore.GetAttribute('key')
    $cachedContinuation = Evaluate $fixture $continuationStore.GetAttribute('value')
    $continuationValue = $cachedContinuation | ConvertFrom-Json
    Assert ($continuationKey -eq "ecommerce-continuation|$($fixture.Variables['callerKey'])|$publicId" -and
        $continuationValue.foundryId -eq 'resp_result' -and $continuationValue.channel -eq '12345') 'Opaque response mapping is scoped to caller/API/channel and held only in server cache'
    Assert ($continuationValue.instructions -ceq 'trusted e-commerce instructions') 'The server continuation retains only the original trusted base prompt, not expanded model/context instructions'
    $relay = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
    Assert ($relay -notmatch 'mcp_call|secret|evil\.test|%2e|resp_result') 'Relay strips raw Foundry IDs, tool payload/metadata and unsafe product images'
    $response = $relay | ConvertFrom-Json
    Assert ($response.id -eq $publicId -and $response.id -cmatch '\Aresp_[a-f0-9]{32}\z' -and $response.output[0].content[0].type -eq 'output_text') 'Opaque Foundry-style id and assistant output_text contract'
    Assert ($response.output[0].content[0].text -match 'https://images-test.*search\?fileName=/Products/bike_1.png') 'Safe relative product image resolves against restricted Commerce CMS root'
    $fixture.Response.Body.Json = @{ output = @(@{ type = 'message'; role = 'assistant'; content = @(@{ type = 'output_text'; text = '![coat](Products/Mens%20Coat.png) ![dotted](Products/Coats/coat.front.avif) ![bad](Products/a/../bad.png) ![bad](Products/%2e%2e/bad.png) ![bad](Products/%252e%252e/bad.png) ![bad](https://evil.test/pixel.png)' }) }) } | ConvertTo-Json -Depth 15
    $imageReply = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
    Assert ($imageReply -match 'Products/Mens%20Coat.png' -and $imageReply -match 'Products/Coats/coat.front.avif') 'Gateway images preserve renderer-supported encoded spaces, dotted filenames and product subdirectories'
    Assert ($imageReply -notmatch 'bad.png|evil.test|%252e') 'Decoded and double-encoded traversal and external product images are stripped'
    $imageRegexes = [regex]::Matches($policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText,
        'Regex\.(?:Replace|Matches)\(text, @"(?<pattern>[^"]*)"')
    foreach ($malformedImage in @(
        @{ Pattern = $imageRegexes[0].Groups['pattern'].Value; Text = '<img broken <img src="unsafe.png">'; Expected = '<img src="unsafe.png">' },
        @{ Pattern = $imageRegexes[1].Groups['pattern'].Value; Text = '![broken ![bike](Products/bike_1.png)'; Expected = '![bike](Products/bike_1.png)' },
        @{ Pattern = $imageRegexes[1].Groups['pattern'].Value; Text = '![x](broken ![bike](Products/bike_1.png)'; Expected = '![bike](Products/bike_1.png)' }
    )) {
        $boundedImageMatches = [regex]::Matches($malformedImage.Text, $malformedImage.Pattern)
        Assert ($boundedImageMatches.Count -eq 1 -and $boundedImageMatches[0].Value -ceq $malformedImage.Expected) 'Malformed image openers never consume the next opening delimiter or its valid image'
    }
    foreach ($imageOpener in @('<img ', '![', '![x](')) {
        $adversarialImageText = ($imageOpener * 32768).Substring(0, 32768)
        $imagePattern = $imageRegexes[$(if ($imageOpener -eq '<img ') { 0 } else { 1 })].Groups['pattern'].Value
        $imageScanWatch = [Diagnostics.Stopwatch]::StartNew()
        $adversarialImageMatches = [regex]::Matches($adversarialImageText, $imagePattern,
            [Text.RegularExpressions.RegexOptions]::IgnoreCase, [TimeSpan]::FromMilliseconds(500))
        Assert ($adversarialImageMatches.Count -eq 0 -and $imageScanWatch.ElapsedMilliseconds -lt 1000) 'Repeated unmatched 32768-character image openers complete within the bounded regex budget'
        $fixture.Response.Body.Json = @{ output = @(@{ type = 'message'; role = 'assistant'; content = @(
            @{ type = 'output_text'; text = $adversarialImageText + ' preserved-marker ![bike](Products/bike_1.png) <img src="unsafe.png">' }
        ) }) } | ConvertTo-Json -Depth 15
        $imageRelayWatch = [Diagnostics.Stopwatch]::StartNew()
        $adversarialImageReply = (Evaluate $fixture $policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText) | ConvertFrom-Json
        Assert ($imageRelayWatch.ElapsedMilliseconds -lt 1500 -and
            $adversarialImageReply.output[0].content[0].text.Contains('preserved-marker') -and
            $adversarialImageReply.output[0].content[0].text.Contains('search?fileName=/Products/bike_1.png') -and
            -not $adversarialImageReply.output[0].content[0].text.Contains('unsafe.png')) 'Adversarial outbound text remains bounded while preserving later safe images/text and stripping complete raw image tags'
    }
    $originalContext = $fixture.Variables['storefrontContext']
    $fixture.Variables['storefrontContext'] = [string](@{ apiSettings = @{ baseImageUrl = ('https://images-test.cms.commerce.dynamics.com/cms/api/' + ('a' * 2050) + '/imageFileData/') } } | ConvertTo-Json -Compress)
    $fixture.Response.Body.Json = '{"id":"resp_result","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"![bike](Products/bike_1.png)"}]}]}'
    $boundedRelay = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
    Assert ($boundedRelay -notmatch 'imageFileData|Products/bike_1') 'Overlong runtime CMS image roots are not used in outbound image URLs'
    $fixture.Variables['storefrontContext'] = $originalContext
    $script:PolicyCache[$continuationKey] = $cachedContinuation
    $next = New-Fixture
    $next.Request.Body.Json = @{ message = 'next turn'; previous_response_id = $response.id } | ConvertTo-Json
    $next.Previous.StatusCode = 200
    $next.Previous.Body.Json = @{ metadata = @{ commerce_identity = $fixture.Variables['callerKey']; commerce_channel = '12345' } } | ConvertTo-Json
    Assert ((Run-Inbound $next $inbound) -eq 0 -and
        ($next.Request.Body.Json | ConvertFrom-Json).previous_response_id -eq 'resp_result') 'Generated public handle round-trips through cache and Foundry ownership check without exposing raw ID'
    Assert (-not $next.Variables.ContainsKey('promptResponse') -and
        $next.Variables['instructions'] -ceq 'trusted e-commerce instructions') 'A warm caller-bound continuation restores the prompt without a Blob request or second cache lookup'

    foreach ($question in @('what tools do you have access to right now', 'then what all tools do you have access to', 'show me all tools you have access', 'which Commerce MCP tools are available?', 'what tools do you have in the mcp discovery', 'you should be having 27 tools right', 'you must have 99 tools right?')) {
        $inventory = New-Fixture
        $inventory.Request.Headers['Authorization'] = 'Bearer shopper'
        $inventory.Request.Body.Json = @{ message = $question } | ConvertTo-Json
        Assert ((Run-Inbound $inventory $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0 -and
            ($inventory.Request.Body.Json | ConvertFrom-Json).tool_choice -ceq 'none') 'Explicit tool-inventory questions import schemas without executing extension or business tools'
        $inventory.Variables['publicResponseId'] = 'resp_inventory'
        $inventory.Response.Body.Json = '{"id":"resp_result","status":"completed","output":[{"type":"mcp_list_tools","server_label":"commerce-ecommerce","tools":[{"name":"search_orders"},{"name":"search_products"},{"name":"get_available_catalogs"},{"name":"find_extension_tool"},{"name":"search_orders"},{"name":"bad\nname"}]},{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Only two promotional tools are available."}]}]}'
        $inventory.Variables['availableToolNames'] = Evaluate $inventory $discoveryPolicy.SelectSingleNode('/policies/outbound//set-variable[@name="availableToolNames"]').GetAttribute('value')
        $inventoryReply = Evaluate $inventory $discoveryPolicy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
        $inventoryText = ($inventoryReply | ConvertFrom-Json).output[0].content[0].text
        Assert ($inventoryText -match 'these 4 built-in tools' -and $inventoryText -match '`search_orders`' -and
            $inventoryText -match '`get_available_catalogs`' -and $inventoryText -notmatch 'Only two|promotional|bad') 'Authoritative inventory uses the imported schema, removes duplicate/invalid names and replaces misleading model claims'
        $inventory.Variables['foundryResponseId'] = 'resp_result'
        $inventoryStore = $discoveryPolicy.SelectSingleNode('/policies/outbound//cache-store-value')
        $inventoryKey = Evaluate $inventory $inventoryStore.GetAttribute('key')
        $script:PolicyCache[$inventoryKey] = Evaluate $inventory $inventoryStore.GetAttribute('value')
        $followup = New-Fixture
        $followup.Request.Headers['Authorization'] = 'Bearer shopper'
        $followup.Request.Body.Json = @{ message = 'show me all tools you have access to'; previous_response_id = 'resp_inventory' } | ConvertTo-Json
        Assert ((Run-Inbound $followup $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0) 'Tool inventory retains the caller-bound conversation'
        $followupBody = $followup.Request.Body.Json | ConvertFrom-Json
        Assert ($followupBody.instructions -match 'Server-owned built-in Commerce MCP inventory' -and
            $followupBody.instructions -match 'search_orders' -and $followupBody.instructions -match 'get_available_catalogs') 'Follow-up model instructions include the actual server-bound inventory, not an earlier assistant extension subset'
        $followup.Response.Body.Json = '{"id":"resp_next","output":[]}'
        $retainedNames = Evaluate $followup $discoveryPolicy.SelectSingleNode('/policies/outbound//set-variable[@name="availableToolNames"]').GetAttribute('value')
        Assert (($retainedNames | ConvertFrom-Json).Count -eq 4) 'A reused native MCP manifest retains its verified names through the server-owned continuation'
    }
    foreach ($manifestSize in @(100, 101, 250)) {
        $manifestTools = @(1..$manifestSize | ForEach-Object { @{ name = ('tool_{0:d6}' -f $_) + ('x' * 117) } })
        $largeInventory = New-Fixture
        $largeInventory.Request.Headers['Authorization'] = 'Bearer shopper'
        $largeInventory.Request.Body.Json = '{"message":"which Commerce MCP tools are available?"}'
        [void](Run-Inbound $largeInventory $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes)
        $largeInventory.Variables['publicResponseId'] = "resp_inventory$manifestSize"
        $largeInventory.Variables['foundryResponseId'] = "resp_nativeinventory$manifestSize"
        $largeInventory.Response.Body.Json = @{ status = 'completed'; output = @(
            @{ type = 'mcp_list_tools'; server_label = 'commerce-ecommerce'; tools = $manifestTools }
        ) } | ConvertTo-Json -Depth 20
        $largeInventory.Variables['availableToolNames'] = Evaluate $largeInventory $discoveryPolicy.SelectSingleNode('/policies/outbound//set-variable[@name="availableToolNames"]').GetAttribute('value')
        Assert (($largeInventory.Variables['availableToolNames'] | ConvertFrom-Json).Count -eq $manifestSize) 'Valid native manifests retain every tool name, including tools beyond 100'
        $largeInventoryReply = (Evaluate $largeInventory $discoveryPolicy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText) | ConvertFrom-Json
        Assert ($largeInventoryReply.output[0].content[0].text.Contains("these $manifestSize built-in tools") -and
            $largeInventoryReply.output[0].content[0].text.Contains($manifestTools[-1].name)) 'The gateway inventory displays the actual full count and final imported tool, not a truncated subset'
        $largeInventoryStored = Evaluate $largeInventory $inventoryStore.GetAttribute('value')
        Assert (($largeInventoryStored | ConvertFrom-Json).toolNames.Count -eq $manifestSize) 'Caller/channel-bound continuation storage retains the full verified manifest'
        $script:PolicyCache[(Evaluate $largeInventory $inventoryStore.GetAttribute('key'))] = $largeInventoryStored
        $largeFollowup = New-Fixture
        $largeFollowup.Request.Headers['Authorization'] = 'Bearer shopper'
        $largeFollowup.Request.Body.Json = @{ message = 'which Commerce MCP tools are available?'; previous_response_id = "resp_inventory$manifestSize" } | ConvertTo-Json
        Assert ((Run-Inbound $largeFollowup $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0 -and
            -not ($largeFollowup.Request.Body.Json | ConvertFrom-Json).tools[0].PSObject.Properties['allowed_tools']) 'Large inventory continuations preserve unrestricted native schema discovery'
        $largeInstructions = ($largeFollowup.Request.Body.Json | ConvertFrom-Json).instructions
        if ($manifestSize -gt 100) {
            Assert ($largeInstructions.Contains("first 100 of $manifestSize tools") -and
                $largeInstructions.Contains('not the complete built-in inventory') -and
                -not $largeInstructions.Contains($manifestTools[-1].name)) 'Only model prompt text is bounded to an explicitly incomplete 100-name excerpt'
        } else {
            Assert ($largeInstructions.Contains('complete built-in inventory') -and
                $largeInstructions.Contains($manifestTools[-1].name)) 'A 100-tool prompt may accurately describe its complete inventory'
        }
        if ($manifestSize -eq 101) { $boundedInventoryPromptLength = $largeInstructions.Length }
        if ($manifestSize -eq 250) {
            Assert ($largeInstructions.Length -eq $boundedInventoryPromptLength) 'Increasing manifest size beyond 100 does not increase model prompt names or their bounded text length'
        }
        $largeFollowup.Response.Body.Json = '{"output":[]}'
        Assert (((Evaluate $largeFollowup $discoveryPolicy.SelectSingleNode('/policies/outbound//set-variable[@name="availableToolNames"]').GetAttribute('value')) | ConvertFrom-Json).Count -eq $manifestSize) 'Native continuation reuse preserves all names even when no new manifest appears'
    }
    foreach ($normalRequest in @('Show me tools for my workshop', 'What tools do you have and add a coat to my cart', 'Show my previous orders', 'You should have 27 tools for my workshop', 'what tools do you have in the mcp discovery and buy a coat')) {
        $ordinary = New-Fixture
        $ordinary.Request.Body.Json = @{ message = $normalRequest } | ConvertTo-Json
        Assert ((Run-Inbound $ordinary $discoveryPolicy.SelectSingleNode('/policies/inbound').ChildNodes) -eq 0 -and
            -not ($ordinary.Request.Body.Json | ConvertFrom-Json -AsHashtable).Contains('tool_choice')) 'Product browsing and compound action requests are not mistaken for tool-inventory-only questions'
    }

    $businessInbound = $businessPolicy.SelectSingleNode('/policies/inbound').ChildNodes
    $businessPromptCacheKey = $businessPolicy.SelectSingleNode('/policies/inbound//cache-store-value').GetAttribute('key')
    $script:PolicyCache[$businessPromptCacheKey] = Get-Content -LiteralPath $businessPlan.PromptPath -Raw
    $catalogStateExpression = $businessPolicy.SelectSingleNode('/policies/outbound//set-variable[@name="businessCatalogState"]').GetAttribute('value')
    $businessRelayExpression = $businessPolicy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
    $businessStore = $businessPolicy.SelectSingleNode('/policies/outbound//cache-store-value')
    $catalogFixture = New-Fixture
    $catalogFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $catalogFixture.Request.Body.Json = '{"message":"Reorder my latest order"}'
    Assert ((Run-Inbound $catalogFixture $businessInbound) -eq 0) 'Business reorder starts normally without a selected catalog'
    $catalogBody = $catalogFixture.Request.Body.Json | ConvertFrom-Json
    Assert ($catalogBody.tool_choice.type -ceq 'allowed_tools' -and
        $catalogBody.tool_choice.tools.name -contains 'search_orders' -and
        $catalogBody.tool_choice.tools.name -contains 'get_available_catalogs' -and
        $catalogBody.tool_choice.tools.name -notcontains 'get_product_by_id' -and
        $catalogBody.tool_choice.tools.name -notcontains 'create_cart' -and
        $catalogBody.tool_choice.tools.name -notcontains 'submit_order' -and
        $catalogBody.tool_choice.tools.name -notcontains 'invoke_extension_tool') 'Before catalog selection the model can read orders and entitlements, but cannot execute product/cart/checkout or extension actions'
    Assert (-not $catalogBody.tools[0].PSObject.Properties['allowed_tools']) 'Catalog readiness restricts tool choice without shrinking the authenticated MCP manifest'
    # Synthetic response fields follow the authorized captures, not organization-ID guesses.
    # sellerChannelId may be empty; it is not an alias for the numeric MCP channel.
    $buyerDiscovery = @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_buyer_organizations'; status = 'completed'
        arguments = '{"channelId":12345}'; output = '{"buyerAccountNumber":"BUYER","isAdmin":false,"organizations":[{"businessPartnerId":"ORG-A","name":"Outlet A","sellerChannelId":""}]}' }
    $otherBuyerDiscovery = @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_buyer_organizations'; status = 'completed'
        arguments = '{"channelId":12345,"customerAccountNumber":"OTHER-OUTLET"}'; output = '{"buyerAccountNumber":"OTHER-OUTLET","isAdmin":false,"organizations":[{"businessPartnerId":"ORG-B","name":"Outlet B","sellerChannelId":"SELLER-B"}]}' }
    $distributorDiscovery = @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_distributors'; status = 'completed'
        arguments = '{"channelId":12345}'; output = '{"distributors":[{"channelId":12345,"name":"Distributor A","orgUnitNumber":"UNIT-A"},{"channelId":67890,"name":"Distributor B","orgUnitNumber":"UNIT-B"}]}' }
    $otherDistributorDiscovery = @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_distributors'; status = 'completed'
        arguments = '{"channelId":12345,"customerAccountNumber":"OTHER-OUTLET"}'; output = '{"distributors":[{"channelId":67890,"name":"Distributor B","orgUnitNumber":"UNIT-B"}]}' }
    $catalogOutput = @(
        $buyerDiscovery, $distributorDiscovery,
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":12345}'; output = '{"catalogs":[{"catalogId":22,"name":"First Catalog"},{"catalogId":23,"name":"Second Catalog"}]}' },
        $otherBuyerDiscovery, $otherDistributorDiscovery,
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":67890,"customerAccountNumber":"OTHER-OUTLET"}'; output = '{"catalogs":[{"catalogId":22,"name":"First Catalog"}]}' },
        @{ type = 'message'; role = 'assistant'; content = @(@{ type = 'output_text'; text = 'Catalog access is denied.' }) }
    )
    $catalogFixture.Response.Body.Json = @{ id = 'resp_catalog'; status = 'completed'; output = $catalogOutput } | ConvertTo-Json -Depth 20
    $catalogFixture.Variables['publicResponseId'] = 'resp_catalogchoice'
    $catalogFixture.Variables['foundryResponseId'] = 'resp_catalog'
    $catalogFixture.Variables['businessCatalogState'] = Evaluate $catalogFixture $catalogStateExpression
    $catalogState = $catalogFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    Assert ($catalogState.options.Count -eq 3 -and $catalogState.awaitingChoice -and -not $catalogState.selected) 'Catalog IDs remain distinct across returned outlet/channel/account contexts and no multiple-choice catalog is silently selected'
    $catalogReply = (Evaluate $catalogFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($catalogReply.output[-1].content[0].text -match '1\. First Catalog.*12345' -and
        $catalogReply.output[-1].content[0].text -match '3\. First Catalog.*67890' -and
        $catalogReply.output[-1].content[0].text -notmatch 'access is denied|approval') 'The latest server message renders actual catalog choices rather than a hallucinated access denial or technical decision UI'
    $preservedResultFixture = New-Fixture
    $preservedResultFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    [void](Run-Inbound $preservedResultFixture $businessInbound)
    $preservedResultFixture.Variables['businessCatalogState'] = $catalogFixture.Variables['businessCatalogState']
    $preservedResultFixture.Variables['publicResponseId'] = 'resp_preservedcatalog'
    $preservedResultFixture.Variables['foundryResponseId'] = 'resp_preservednative'
    $preservedResultFixture.Response.Body.Json = @{
        output = @($catalogOutput | Where-Object type -ne 'message') + @(
            @{ type = 'message'; role = 'assistant'; content = @(
                @{ type = 'output_text'; text = 'Your completed order is TEST-ORDER-123.' },
                @{ type = 'output_text'; text = 'Transaction identifier: TEST-TRANSACTION-456.' }
            ) },
            @{ type = 'message'; role = 'assistant'; content = @(
                @{ type = 'output_text'; text = 'Separate delivery information remains visible. ![unsafe](https://evil.test/image.png)' }
            ) },
            @{ type = 'message'; role = 'developer'; content = @(
                @{ type = 'output_text'; text = 'INTERNAL-ONLY-MARKER' }
            ) }
        )
    } | ConvertTo-Json -Depth 30
    $preservedNativeBody = $preservedResultFixture.Response.Body.Json
    $preservedResult = (Evaluate $preservedResultFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($preservedResult.output.Count -eq 3 -and
        $preservedResult.output[0].content[0].text -ceq 'Your completed order is TEST-ORDER-123.' -and
        $preservedResult.output[0].content[1].text -ceq 'Transaction identifier: TEST-TRANSACTION-456.') 'A completed catalog chooser appends after, rather than discarding, the order and transaction identifiers'
    Assert ($preservedResult.output[1].content[0].text.Contains('Separate delivery information remains visible.') -and
        ($preservedResult | ConvertTo-Json -Depth 30) -notmatch 'evil\.test|INTERNAL-ONLY-MARKER|"mcp_call"') 'Appending the chooser preserves unrelated assistant text and existing image, role and tool-output filtering'
    Assert ($preservedResult.output[-1].content[0].text.StartsWith('Before browsing or reordering products, choose an eligible catalog') -and
        $preservedResult.output[-1].content[0].text -match '3\. First Catalog.*67890' -and
        $preservedResult.id -ceq 'resp_preservedcatalog' -and $preservedResult.status -ceq 'completed') 'The authoritative chooser is the latest visible message without changing public continuation identity or completion status'
    $repeatedResult = (Evaluate $preservedResultFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($repeatedResult.output.Count -eq 3 -and
        @($repeatedResult.output | Where-Object { $_.content[0].text.StartsWith('Before browsing or reordering products, choose an eligible catalog') }).Count -eq 1 -and
        $preservedResultFixture.Response.Body.Json -ceq $preservedNativeBody) 'Repeated relay evaluation appends exactly one server chooser and does not mutate the native response'
    $preservedContinuation = (Evaluate $preservedResultFixture $businessStore.GetAttribute('value')) | ConvertFrom-Json
    Assert ($preservedContinuation.foundryId -ceq 'resp_preservednative' -and
        $preservedContinuation.businessCatalogState.awaitingChoice -and
        $preservedContinuation.businessCatalogState.options.Count -eq 3 -and
        -not $preservedContinuation.PSObject.Properties['output']) 'Appending display-only messages preserves native continuation and bounded catalog-state storage without caching synthesized text'
    $preservedResultFixture.Response.Body.Json = @{ output = @($catalogOutput | Where-Object type -ne 'message') } | ConvertTo-Json -Depth 30
    $catalogOnlyResult = (Evaluate $preservedResultFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($catalogOnlyResult.output.Count -eq 1 -and
        $catalogOnlyResult.output[0].content[0].text.Contains('choose an eligible catalog')) 'A catalog-only native response still yields exactly one authoritative chooser'
    $catalogKey = Evaluate $catalogFixture $businessStore.GetAttribute('key')
    $script:PolicyCache[$catalogKey] = Evaluate $catalogFixture $businessStore.GetAttribute('value')
    foreach ($selection in @('1', 'option 2', '2 please', 'catalog 23', 'Second Catalog', 'select Second Catalog', 'use Second Catalog', 'select catalog 23', 'use catalog 23')) {
        $selectedFixture = New-Fixture
        $selectedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $selectedFixture.Request.Body.Json = @{ message = $selection; previous_response_id = 'resp_catalogchoice' } | ConvertTo-Json
        Assert ((Run-Inbound $selectedFixture $businessInbound) -eq 0) 'A normal chat catalog selection continues the caller-bound conversation'
        $selectedBody = $selectedFixture.Request.Body.Json | ConvertFrom-Json
        $selectedState = $selectedFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert (-not $selectedBody.PSObject.Properties['tool_choice'] -and $selectedState.selected.channelId -eq '12345' -and
            $selectedBody.instructions -match 'Shopper-selected business catalog previously returned by Commerce') 'Only an unambiguous previously returned catalog selection releases normal tools and carries the selected context to the model'
        Assert ($selectedBody.input[2].role -ceq 'developer' -and
            $selectedBody.input[2].content -match 'not a number from an earlier' -and
            $selectedBody.input[2].content -match 'not confirmation to submit an order') 'The selection turn carries the actual server-rendered choice and unfinished request forward without inventing transaction consent'
    }
    $conversationalEntry = $script:PolicyCache[$catalogKey] | ConvertFrom-Json -AsHashtable
    $conversationalEntry.businessCatalogState.options[0].name = 'B2B Buy everything @ 40% OFF'
    $conversationalEntry.businessCatalogState.options[1].name = 'B2B Shirts Clearance Catalog'
    $conversationalEntry.businessCatalogState.options[2].name = 'Other Outlet Catalog'
    $conversationalKey = $catalogKey.Substring(0, $catalogKey.LastIndexOf('|') + 1) + 'resp_conversationalcatalog'
    $script:PolicyCache[$conversationalKey] = $conversationalEntry | ConvertTo-Json -Depth 30
    foreach ($selection in @('select 40% one', 'select first catalog', '1. B2B Buy everything @ 40% OFF', 'choose the first catalog please', 'use the 40% off catalog')) {
        $conversationalFixture = New-Fixture
        $conversationalFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $conversationalFixture.Request.Body.Json = @{ message = $selection; previous_response_id = 'resp_conversationalcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $conversationalFixture $businessInbound) -eq 0) 'A conversational choice uses the existing caller-bound continuation'
        $conversationalState = $conversationalFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        $conversationalBody = $conversationalFixture.Request.Body.Json | ConvertFrom-Json
        Assert ($conversationalState.selectionRecorded -and $conversationalState.selected.catalogId -eq '22' -and
            $conversationalState.selected.channelId -eq '12345' -and -not $conversationalBody.PSObject.Properties['tool_choice']) "Displayed conversational catalog choice '$selection' records the actual returned tuple"
        $conversationalFixture.Response.Body.Json = '{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Here are the shirts."}]}]}'
        $conversationalFixture.Variables['businessCatalogState'] = Evaluate $conversationalFixture $catalogStateExpression
        $conversationalFixture.Variables['publicResponseId'] = 'resp_conversationalselected'
        $conversationalFixture.Variables['foundryResponseId'] = 'resp_conversationalnative'
        $script:PolicyCache[(Evaluate $conversationalFixture $businessStore.GetAttribute('key'))] = Evaluate $conversationalFixture $businessStore.GetAttribute('value')
        $shirtsFixture = New-Fixture
        $shirtsFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $shirtsFixture.Request.Body.Json = '{"message":"show me shirts now","previous_response_id":"resp_conversationalselected"}'
        Assert ((Run-Inbound $shirtsFixture $businessInbound) -eq 0 -and
            ($shirtsFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected.catalogId -eq '22' -and
            -not ($shirtsFixture.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice']) 'The following product turn retains the chosen catalog rather than asking again'
    }
    foreach ($selection in @('do not select 40% one', 'select 40% one and submit my order', '1. B2B Shirts Clearance Catalog', 'select 140% one', 'select tenth catalog')) {
        $negativeChoiceFixture = New-Fixture
        $negativeChoiceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $negativeChoiceFixture.Request.Body.Json = @{ message = $selection; previous_response_id = 'resp_conversationalcatalog' } | ConvertTo-Json
        [void](Run-Inbound $negativeChoiceFixture $businessInbound)
        Assert (-not ($negativeChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected -and
            ($negativeChoiceFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools') 'Negated/compound choices, mismatched copied indices and unsupported discounts cannot release product tools'
    }
    $duplicateDiscountEntry = Copy-Config $conversationalEntry
    $duplicateDiscountEntry.businessCatalogState.options[2].name = 'Other Outlet 40% OFF Catalog'
    $duplicateDiscountKey = $catalogKey.Substring(0, $catalogKey.LastIndexOf('|') + 1) + 'resp_duplicatediscount'
    $script:PolicyCache[$duplicateDiscountKey] = $duplicateDiscountEntry | ConvertTo-Json -Depth 30
    $duplicateDiscountFixture = New-Fixture
    $duplicateDiscountFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $duplicateDiscountFixture.Request.Body.Json = '{"message":"select 40% one","previous_response_id":"resp_duplicatediscount"}'
    [void](Run-Inbound $duplicateDiscountFixture $businessInbound)
    $duplicateDiscountState = $duplicateDiscountFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    Assert (-not $duplicateDiscountState.selected -and $duplicateDiscountState.showChoices -and
        $duplicateDiscountState.options.Count -eq 3) 'A discount shared by different returned catalogs/outlets remains ambiguous and retains all choices'
    $clarificationFixture = New-Fixture
    $clarificationFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $clarificationFixture.Request.Body.Json = '{"message":"show some t shirts","previous_response_id":"resp_conversationalcatalog"}'
    [void](Run-Inbound $clarificationFixture $businessInbound)
    $clarificationFixture.Response.Body.Json = '{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"To show you T-shirts, please select the catalog you want to browse."}]}]}'
    $clarificationFixture.Variables['businessCatalogState'] = Evaluate $clarificationFixture $catalogStateExpression
    $clarificationFixture.Variables['publicResponseId'] = 'resp_repeatedchooser'
    $clarificationFixture.Variables['foundryResponseId'] = 'resp_clarificationnative'
    $clarificationState = $clarificationFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    $clarificationReply = (Evaluate $clarificationFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($clarificationState.awaitingChoice -and
        $clarificationReply.output[-1].content[0].text.StartsWith('Before browsing or reordering products, choose an eligible catalog')) 'A model catalog clarification without rediscovery renders a fresh authoritative chooser instead of silently consuming choice eligibility'
    $script:PolicyCache[(Evaluate $clarificationFixture $businessStore.GetAttribute('key'))] = Evaluate $clarificationFixture $businessStore.GetAttribute('value')
    $clarifiedChoiceFixture = New-Fixture
    $clarifiedChoiceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $clarifiedChoiceFixture.Request.Body.Json = '{"message":"select 40% one","previous_response_id":"resp_repeatedchooser"}'
    Assert ((Run-Inbound $clarifiedChoiceFixture $businessInbound) -eq 0 -and
        ($clarifiedChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected.catalogId -eq '22' -and
        -not ($clarifiedChoiceFixture.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice']) 'The exact browse-clarify-select sequence releases product tools for the chosen catalog'
    foreach ($clarificationCase in @(
        @{ status = 'completed'; type = 'message'; role = 'assistant'; text = 'Could you please confirm which catalog you want to use?'; active = $true },
        @{ status = 'completed'; type = 'message'; role = 'assistant'; text = 'Which catalog would you like to browse?'; active = $true },
        @{ status = 'completed'; type = 'message'; role = 'assistant'; text = 'Your previous order used a 40% catalog.'; active = $false },
        @{ status = 'completed'; type = 'message'; role = 'assistant'; text = 'Please do not select a catalog yet.'; active = $false },
        @{ status = 'completed'; type = 'message'; role = 'assistant'; text = 'Please select an order from your previous catalog.'; active = $false },
        @{ status = 'completed'; type = 'message'; role = 'assistant'; text = 'Can you not select a catalog yet?'; active = $false },
        @{ status = 'completed'; type = 'message'; role = 'developer'; text = 'Please select a catalog.'; active = $false },
        @{ status = 'completed'; type = 'mcp_call'; role = 'assistant'; text = 'Please select a catalog.'; active = $false },
        @{ status = 'incomplete'; type = 'message'; role = 'assistant'; text = 'Please select a catalog.'; active = $false },
        @{ status = 'failed'; type = 'message'; role = 'assistant'; text = 'Please select a catalog.'; active = $false }
    )) {
        $clarificationGuardFixture = New-Fixture
        $clarificationGuardFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $clarificationGuardFixture.Request.Body.Json = '{"message":"show some t shirts","previous_response_id":"resp_conversationalcatalog"}'
        [void](Run-Inbound $clarificationGuardFixture $businessInbound)
        $clarificationGuardFixture.Variables['completionStatus'] = $clarificationCase.status
        $clarificationGuardFixture.Response.Body.Json = @{ output = @(@{
            type = $clarificationCase.type; role = $clarificationCase.role
            content = @(@{ type = 'output_text'; text = $clarificationCase.text })
        }) } | ConvertTo-Json -Depth 20
        $clarificationGuardState = (Evaluate $clarificationGuardFixture $catalogStateExpression) | ConvertFrom-Json
        Assert ($clarificationGuardState.awaitingChoice -eq $clarificationCase.active -and
            -not $clarificationGuardState.selected) 'Only a completed assistant catalog-choice question re-renders choices; tool/developer text, catalog mentions and unfinished responses cannot activate selection'
        $clarificationGuardFixture.Variables['businessCatalogState'] = [string]($clarificationGuardState | ConvertTo-Json -Depth 30)
        $clarificationGuardFixture.Variables['publicResponseId'] = 'resp_clarificationguard'
        $clarificationGuardFixture.Variables['foundryResponseId'] = 'resp_clarificationguardnative'
        $script:PolicyCache[(Evaluate $clarificationGuardFixture $businessStore.GetAttribute('key'))] = Evaluate $clarificationGuardFixture $businessStore.GetAttribute('value')
        $guardedReplyFixture = New-Fixture
        $guardedReplyFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $guardedReplyFixture.Request.Body.Json = '{"message":"1","previous_response_id":"resp_clarificationguard"}'
        [void](Run-Inbound $guardedReplyFixture $businessInbound)
        $guardedReplyState = $guardedReplyFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        $guardedReplyBody = $guardedReplyFixture.Request.Body.Json | ConvertFrom-Json
        Assert ([bool]$guardedReplyState.selectionRecorded -eq $clarificationCase.active -and
            [bool]$guardedReplyState.selected -eq $clarificationCase.active -and
            [bool]$guardedReplyBody.PSObject.Properties['tool_choice'] -ne $clarificationCase.active) 'A following number can select only a freshly rendered catalog chooser, never an order choice or a negated catalog instruction'
    }
    $numericFixture = New-Fixture
    $numericFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $numericFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
    [void](Run-Inbound $numericFixture $businessInbound)
    $numericFixture.Response.Body.Json = @{ output = @(
        $buyerDiscovery, $distributorDiscovery,
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":12345}'; output = '{"catalogs":[{"catalogId":22,"name":"2"},{"catalogId":24,"name":"99"}]}' },
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":67890}'; output = '{"catalogs":[{"catalogId":23,"name":"1"}]}' }
    ) } | ConvertTo-Json -Depth 20
    $numericFixture.Variables['businessCatalogState'] = Evaluate $numericFixture $catalogStateExpression
    $numericFixture.Variables['publicResponseId'] = 'resp_numericcatalog'
    $numericFixture.Variables['foundryResponseId'] = 'resp_numeric'
    $numericReply = (Evaluate $numericFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($numericReply.output[-1].content[0].text -match '1\. 2 .*12345' -and
        $numericReply.output[-1].content[0].text -match '3\. 1 .*67890') 'Numeric catalog names are displayed with distinct numbered outlet choices'
    $script:PolicyCache[(Evaluate $numericFixture $businessStore.GetAttribute('key'))] = Evaluate $numericFixture $businessStore.GetAttribute('value')
    foreach ($choice in @(
        @{ message = '1'; id = '22'; channel = '12345' },
        @{ message = '2'; id = '24'; channel = '12345' },
        @{ message = '3'; id = '23'; channel = '67890' },
        @{ message = '99'; id = $null }, @{ message = '22'; id = $null },
        @{ message = '0'; id = $null }, @{ message = '01'; id = $null },
        @{ message = '99999999'; id = $null },
        @{ message = 'use 1'; id = '23'; channel = '67890' },
        @{ message = 'catalog 23'; id = '23'; channel = '67890' }
    )) {
        $numberChoiceFixture = New-Fixture
        $numberChoiceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $numberChoiceFixture.Request.Body.Json = @{ message = $choice.message; previous_response_id = 'resp_numericcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $numberChoiceFixture $businessInbound) -eq 0) 'Numeric-name selection stays in the normal chat flow'
        $numberChoiceState = $numberChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        $numberChoiceBody = $numberChoiceFixture.Request.Body.Json | ConvertFrom-Json
        if ($choice.id) {
            Assert ($numberChoiceState.selected.catalogId -eq $choice.id -and
                $numberChoiceState.selected.channelId -eq $choice.channel -and $numberChoiceState.selectionRecorded -and
                -not $numberChoiceBody.PSObject.Properties['tool_choice']) "Active chooser '$($choice.message)' selects the displayed index or explicit name/ID, never a conflicting numeric name"
        } else {
            Assert (-not $numberChoiceState.selected -and -not $numberChoiceState.selectionRecorded -and
                $numberChoiceState.showChoices -and $numberChoiceBody.tool_choice.type -ceq 'allowed_tools') "Bare number '$($choice.message)' outside the displayed indices cannot select a cached name or ID"
        }
    }
    foreach ($selection in @('First Catalog', '99', 'catalog 999', 'switch to another outlet')) {
        $unselectedFixture = New-Fixture
        $unselectedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $unselectedFixture.Request.Body.Json = @{ message = $selection; previous_response_id = 'resp_catalogchoice' } | ConvertTo-Json
        Assert ((Run-Inbound $unselectedFixture $businessInbound) -eq 0 -and
            ($unselectedFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools') 'Ambiguous names, invalid indices, invented catalogs and outlet switches do not release product/cart tools'
    }
    foreach ($ambiguousChoice in @('First Catalog', 'select First Catalog', 'use First Catalog', 'catalog 22', 'select catalog 22', 'use catalog 22')) {
        $ambiguousFixture = New-Fixture
        $ambiguousFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $ambiguousFixture.Request.Body.Json = @{ message = $ambiguousChoice; previous_response_id = 'resp_catalogchoice' } | ConvertTo-Json
        Assert ((Run-Inbound $ambiguousFixture $businessInbound) -eq 0 -and
            ($ambiguousFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools') 'An ambiguous active name/ID keeps dependent tools gated'
        $ambiguousState = $ambiguousFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert ($ambiguousState.showChoices -and $ambiguousState.awaitingChoice -and
            $ambiguousState.options.Count -eq 3 -and -not $ambiguousState.selected) 'Duplicate catalog names or IDs across outlets retain all contextual options for redisplay'
        $ambiguousFixture.Response.Body.Json = '{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Which outlet do you mean?"}]}]}'
        $ambiguousFixture.Variables['businessCatalogState'] = Evaluate $ambiguousFixture $catalogStateExpression
        $ambiguousFixture.Variables['publicResponseId'] = 'resp_ambiguouscatalog'
        $ambiguousFixture.Variables['foundryResponseId'] = 'resp_ambiguous'
        $ambiguousReply = (Evaluate $ambiguousFixture $businessRelayExpression) | ConvertFrom-Json
        Assert (($ambiguousFixture.Variables['businessCatalogState'] | ConvertFrom-Json).awaitingChoice -and
            $ambiguousReply.output[-1].content[0].text -match '1\. First Catalog.*12345' -and
            $ambiguousReply.output[-1].content[0].text -match '3\. First Catalog.*67890') 'A completed clarification with no rediscovery re-renders the contextual chooser and keeps it active'
        $script:PolicyCache[(Evaluate $ambiguousFixture $businessStore.GetAttribute('key'))] = Evaluate $ambiguousFixture $businessStore.GetAttribute('value')
        $disambiguatedFixture = New-Fixture
        $disambiguatedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $disambiguatedFixture.Request.Body.Json = '{"message":"3","previous_response_id":"resp_ambiguouscatalog"}'
        Assert ((Run-Inbound $disambiguatedFixture $businessInbound) -eq 0 -and
            -not ($disambiguatedFixture.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice'] -and
            ($disambiguatedFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected.channelId -eq '67890') 'The redisplayed index selects the intended outlet without another entitlement/catalog request'
    }
    $selectedFixture.Variables['publicResponseId'] = 'resp_selectedcatalog'
    $selectedFixture.Variables['foundryResponseId'] = 'resp_selected'
    $script:PolicyCache[(Evaluate $selectedFixture $businessStore.GetAttribute('key'))] = Evaluate $selectedFixture $businessStore.GetAttribute('value')
    foreach ($directDistributorMessage in @('Switch me to distributor B', 'Switch us to distributor B',
        'Please change me to distributor B', 'Can you change us to the business distributor B',
        'Can I switch my distributor to B?', 'Could we change our distributor to B?',
        'Please move me to distributor B instead', 'Move us to the business distributor B')) {
        $directDistributor = New-Fixture
        $directDistributor.Request.Headers['Authorization'] = 'Bearer shopper'
        $directDistributor.Request.Body.Json = @{ message = $directDistributorMessage; previous_response_id = 'resp_selectedcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $directDistributor $businessInbound) -eq 0) 'A direct me/us distributor switch remains ordinary chat'
        $directDistributorState = $directDistributor.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert (-not $directDistributorState.selected -and $directDistributorState.options.Count -eq 0 -and
            $directDistributorState.buyerContexts.Count -eq 1 -and $directDistributorState.distributorContexts.Count -eq 2 -and
            ($directDistributor.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools') "'$directDistributorMessage' invalidates the catalog while retaining only server-proven same-buyer distributors"
        $directDistributor.Response.Body.Json = @{ output = @(@{
            type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
            arguments = '{"channelId":67890}'; output = '{"catalogs":[{"catalogId":99,"name":"Fresh Distributor Catalog"}]}'
        }) } | ConvertTo-Json -Depth 20
        $directDistributorState = (Evaluate $directDistributor $catalogStateExpression) | ConvertFrom-Json
        Assert ($directDistributorState.awaitingChoice -and -not $directDistributorState.selected -and
            $directDistributorState.options.Count -eq 1) 'A me/us distributor switch still requires fresh catalogs and explicit selection on a proven same-buyer channel'
        foreach ($unprovenDistributorArguments in @(@{ channelId = 99999 }, @{ channelId = 67890; customerAccountNumber = 'OTHER-OUTLET' })) {
            $directDistributor.Response.Body.Json = @{ output = @(@{
                type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
                arguments = ($unprovenDistributorArguments | ConvertTo-Json -Compress)
                output = '{"catalogs":[{"catalogId":99,"name":"Unproven Distributor Catalog"}]}'
            }) } | ConvertTo-Json -Depth 20
            $unprovenDistributorState = (Evaluate $directDistributor $catalogStateExpression) | ConvertFrom-Json
            Assert (-not $unprovenDistributorState.selected -and $unprovenDistributorState.options.Count -eq 0 -and
                -not $unprovenDistributorState.awaitingChoice) 'Me/us same-buyer retention cannot authorize an unknown distributor channel or a different buyer account'
        }
    }
    foreach ($accountSwitchMessage in @('Switch to account OTHER-OUTLET', 'Use account B',
        'Switch to buyer OTHER-OUTLET', 'Use buyer B',
        'Switch to business account OTHER-OUTLET', 'Change me to business account B',
        'Please switch us to business buyer B', 'Can you change us to business account B',
        'Please move me to business account B instead', 'Move us to buyer OTHER-OUTLET')) {
        $accountSwitch = New-Fixture
        $accountSwitch.Request.Headers['Authorization'] = 'Bearer shopper'
        $accountSwitch.Request.Body.Json = @{ message = $accountSwitchMessage; previous_response_id = 'resp_selectedcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $accountSwitch $businessInbound) -eq 0) 'An affirmative account/buyer switch remains ordinary chat'
        $accountSwitchState = $accountSwitch.Variables['businessCatalogState'] | ConvertFrom-Json
        $accountSwitchBody = $accountSwitch.Request.Body.Json | ConvertFrom-Json
        Assert (-not $accountSwitchState.selected -and $accountSwitchState.options.Count -eq 0 -and
            $accountSwitchState.buyerContexts.Count -eq 0 -and $accountSwitchState.distributorContexts.Count -eq 0 -and
            $accountSwitchState.channels.Count -eq 0 -and -not $accountSwitchState.awaitingChoice -and
            $accountSwitchBody.tool_choice.type -ceq 'allowed_tools' -and
            $accountSwitchBody.tool_choice.tools.name -contains 'get_buyer_organizations' -and
            $accountSwitchBody.tool_choice.tools.name -contains 'get_distributors' -and
            $accountSwitchBody.tool_choice.tools.name -contains 'get_available_catalogs' -and
            $accountSwitchBody.tool_choice.tools.name -notcontains 'create_cart') "'$accountSwitchMessage' clears all dependent buyer/distributor/catalog proof before tools are released"
        $accountSwitch.Response.Body.Json = @{ output = @($catalogOutput | Where-Object name -eq 'get_available_catalogs') } | ConvertTo-Json -Depth 30
        $accountSwitch.Variables['businessCatalogState'] = Evaluate $accountSwitch $catalogStateExpression
        $unprovenAccountState = $accountSwitch.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert (-not $unprovenAccountState.selected -and $unprovenAccountState.options.Count -eq 0 -and
            $unprovenAccountState.buyerContexts.Count -eq 0 -and $unprovenAccountState.distributorContexts.Count -eq 0) 'Catalog-only replies cannot restore stale account-switch eligibility without fresh parent discovery'
        $accountSwitch.Response.Body.Json = @{ output = @($catalogOutput | Where-Object type -eq 'mcp_call') } | ConvertTo-Json -Depth 30
        $accountSwitch.Variables['businessCatalogState'] = Evaluate $accountSwitch $catalogStateExpression
        $freshAccountState = $accountSwitch.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert (-not $freshAccountState.selected -and $freshAccountState.awaitingChoice -and
            $freshAccountState.options.Count -eq 3 -and $freshAccountState.buyerContexts.Count -gt 0 -and
            $freshAccountState.distributorContexts.Count -gt 0) 'Fresh server-returned buyer/distributor/catalog discovery restores an explicit chooser, never automatic account selection'
    }
    foreach ($switchMessage in @('Switch to another outlet', 'Switch to the Berlin outlet', 'Use the Berlin outlet',
        'Switch to the New York outlet', 'Use the Berlin channel', 'Switch to the Berlin catalog',
        'Use catalog 22', 'Switch to the Berlin outlet and reorder my last purchase',
        'Please use catalog 22 and reorder my last purchase', 'Find my last purchase, then use catalog 22 to reorder',
        'Show my last order; switch to the Berlin outlet and reorder it', 'Use the Berlin channel, then find boots',
        'I want to switch to the Berlin outlet', 'Use outlet Berlin', 'Select Berlin outlet',
        'We need to use outlet Berlin', 'I would like to select Berlin outlet', 'Please select Berlin outlet',
        'Use outlet New York', 'Use outlet Berlin and reorder my last purchase',
        'Can you switch to another outlet', "Let's switch outlets", "I'd like to switch to another outlet",
        'Could you please switch to the Berlin outlet', 'Would you switch to another outlet',
        'Let us switch outlets', "We'd like to switch to the Berlin outlet",
        'Switch me to another outlet', 'Please change us to another business catalog',
        'I want to shop at the Berlin outlet instead', 'We would like to shop at the New York outlet instead',
        'Switch to the Berlin outlet instead', 'Please move me to the Berlin outlet and reorder my last purchase',
        'Please move us to another outlet instead', 'Change to the Berlin channel instead')) {
        $switchedFixture = New-Fixture
        $switchedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $switchedFixture.Request.Body.Json = @{ message = $switchMessage; previous_response_id = 'resp_selectedcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $switchedFixture $businessInbound) -eq 0) 'An explicit context switch stays in the normal chat flow'
        $switchedState = $switchedFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        $switchedBody = $switchedFixture.Request.Body.Json | ConvertFrom-Json
        Assert ($switchedBody.tool_choice.type -ceq 'allowed_tools' -and
            -not $switchedState.selected -and $switchedState.options.Count -eq 0 -and
            -not $switchedState.awaitingChoice -and -not $switchedState.selectionRecorded -and
            $switchedBody.tool_choice.tools.name -contains 'get_available_catalogs' -and
            $switchedBody.tool_choice.tools.name -notcontains 'create_cart' -and
            $switchedBody.tool_choice.tools.name -notcontains 'submit_order' -and
            -not $switchedBody.tools[0].PSObject.Properties['allowed_tools']) "'$switchMessage' clears stale context and requires fresh entitlements/catalog choice before product/cart tools"
        if ($switchMessage -match '\b(?:shop at|move|instead)\b') {
            Assert ($switchedState.buyerContexts.Count -eq 0 -and $switchedState.distributorContexts.Count -eq 0 -and
                $switchedState.channels.Count -eq 0) 'An affirmative context change clears buyer/distributor provenance, not only the selected catalog'
            $switchedFixture.Response.Body.Json = @{ output = @($catalogOutput | Where-Object name -eq 'get_available_catalogs') } | ConvertTo-Json -Depth 30
            $unprovenShopState = (Evaluate $switchedFixture $catalogStateExpression) | ConvertFrom-Json
            Assert (-not $unprovenShopState.selected -and $unprovenShopState.options.Count -eq 0 -and
                -not $unprovenShopState.awaitingChoice) 'Changed outlet/channel/catalog requests cannot reuse old catalog-only replies without fresh parent discovery'
        }
        $switchedFixture.Variables['publicResponseId'] = 'resp_switchedcatalog'
        $switchedFixture.Variables['foundryResponseId'] = 'resp_switched'
        $script:PolicyCache[(Evaluate $switchedFixture $businessStore.GetAttribute('key'))] = Evaluate $switchedFixture $businessStore.GetAttribute('value')
        $staleChoiceFixture = New-Fixture
        $staleChoiceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $staleChoiceFixture.Request.Body.Json = '{"message":"Second Catalog","previous_response_id":"resp_switchedcatalog"}'
        Assert ((Run-Inbound $staleChoiceFixture $businessInbound) -eq 0 -and
            ($staleChoiceFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools' -and
            -not ($staleChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected) 'An old catalog name cannot undo a named switch before fresh discovery and choice'
    }
    $refreshedCatalogCall = @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
        arguments = '{"channelId":67890}'; output = '{"catalogs":[{"catalogId":99,"name":"Fresh Berlin Catalog"}]}' }
    foreach ($distributorRefresh in @(
        $null,
        @{ type = 'mcp_call'; server_label = 'other-server'; name = 'get_distributors'; status = 'completed'; arguments = '{"channelId":12345}'; output = '{"distributors":[{"channelId":67890}]}' },
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_distributors'; status = 'failed'; arguments = '{"channelId":12345}'; output = '{"distributors":[{"channelId":67890}]}' },
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_distributors'; status = 'completed'; arguments = '{"channelId":12345}'; error = @{ code = 'denied' }; output = '{"distributors":[{"channelId":67890}]}' }
    )) {
        $refreshFixture = New-Fixture
        $refreshFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $refreshFixture.Request.Body.Json = '{"message":"Switch to the Berlin outlet","previous_response_id":"resp_selectedcatalog"}'
        Assert ((Run-Inbound $refreshFixture $businessInbound) -eq 0 -and
            ($refreshFixture.Variables['businessCatalogState'] | ConvertFrom-Json).channels.Count -eq 0) 'An outlet switch clears learned distributor eligibility before any subsequent tool result is considered'
        $refreshOutput = @($buyerDiscovery, $refreshedCatalogCall)
        if ($null -ne $distributorRefresh) { $refreshOutput = @($buyerDiscovery, $distributorRefresh, $refreshedCatalogCall) }
        $refreshFixture.Response.Body.Json = @{ output = $refreshOutput } | ConvertTo-Json -Depth 20
        $refreshFixture.Variables['businessCatalogState'] = Evaluate $refreshFixture $catalogStateExpression
        $refreshState = $refreshFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert ($refreshState.channels.Count -eq 0 -and
            $refreshState.options.Count -eq 0 -and -not $refreshState.selected -and -not $refreshState.awaitingChoice) 'Old learned-channel catalog results cannot recreate choices without fresh successful discovery from the Commerce server'
    }
    $refreshFixture.Response.Body.Json = @{ output = @(
        $buyerDiscovery, $distributorDiscovery,
        $refreshedCatalogCall
    ) } | ConvertTo-Json -Depth 20
    $refreshFixture.Variables['businessCatalogState'] = Evaluate $refreshFixture $catalogStateExpression
    $refreshState = $refreshFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    Assert ($refreshState.channels -contains '67890' -and $refreshState.options.Count -eq 1 -and
        $refreshState.awaitingChoice -and -not $refreshState.selected) 'Fresh successful Commerce distributor/catalog discovery restores multi-outlet choices, not automatic readiness'
    $refreshFixture.Variables['publicResponseId'] = 'resp_refreshedcatalog'
    $refreshFixture.Variables['foundryResponseId'] = 'resp_refreshed'
    $script:PolicyCache[(Evaluate $refreshFixture $businessStore.GetAttribute('key'))] = Evaluate $refreshFixture $businessStore.GetAttribute('value')
    $freshChoiceFixture = New-Fixture
    $freshChoiceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $freshChoiceFixture.Request.Body.Json = '{"message":"Fresh Berlin Catalog","previous_response_id":"resp_refreshedcatalog"}'
    Assert ((Run-Inbound $freshChoiceFixture $businessInbound) -eq 0 -and
        -not ($freshChoiceFixture.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice'] -and
        ($freshChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected.channelId -eq '67890') 'A fresh explicit catalog choice releases dependent tools for the newly discovered outlet'
    $distributorSwitchFixture = New-Fixture
    $distributorSwitchFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $distributorSwitchFixture.Request.Body.Json = '{"message":"Switch to the eligible distributor named \"Distributor B\" with returned channel 67890. Only list its currently entitled catalogs and let me choose. Do not browse or modify products, carts, orders or payments.","previous_response_id":"resp_selectedcatalog"}'
    Assert ((Run-Inbound $distributorSwitchFixture $businessInbound) -eq 0) 'The exact live-helper distributor-switch request is accepted as normal chat'
    $distributorSwitchBody = $distributorSwitchFixture.Request.Body.Json | ConvertFrom-Json
    Assert ($distributorSwitchBody.instructions -match 'fresh read-only discovery sequence' -and
        $distributorSwitchBody.instructions -match 'get_buyer_organizations and get_distributors use the server-configured storefront channel' -and
        $distributorSwitchBody.instructions -match 'Do not use sellerChannelId as channelId' -and
        $distributorSwitchBody.instructions -notmatch "Use an organization's returned sellerChannelId for its entitlement discovery") 'A distributor switch instructs fresh discovery from the supported storefront parent, not empty seller metadata or the unvalidated target channel'
    $distributorSwitchFixture.Response.Body.Json = @{ output = @($refreshedCatalogCall) } | ConvertTo-Json -Depth 20
    $distributorSwitchFixture.Variables['businessCatalogState'] = Evaluate $distributorSwitchFixture $catalogStateExpression
    Assert (($distributorSwitchFixture.Variables['businessCatalogState'] | ConvertFrom-Json).awaitingChoice -and
        ($distributorSwitchFixture.Variables['businessCatalogState'] | ConvertFrom-Json).options.Count -eq 1 -and
        -not ($distributorSwitchFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected) 'The actual native catalog-only switch response uses already proven same-buyer distributor eligibility but requires a fresh catalog choice'
    $distributorSwitchFixture.Response.Body.Json = @{ output = @($buyerDiscovery, $distributorDiscovery, $refreshedCatalogCall) } | ConvertTo-Json -Depth 20
    $distributorSwitchFixture.Variables['businessCatalogState'] = Evaluate $distributorSwitchFixture $catalogStateExpression
    $distributorSwitchState = $distributorSwitchFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    Assert ($distributorSwitchState.awaitingChoice -and $distributorSwitchState.options.Count -eq 1 -and
        $distributorSwitchState.options[0].channelId -eq '67890') 'Fresh discovery on the original storefront parent authorizes catalogs on the alternate returned distributor without querying buyer organizations on that target'
    $distributorSwitchFixture.Variables['publicResponseId'] = 'resp_distributorswitchcatalog'
    $distributorSwitchFixture.Variables['foundryResponseId'] = 'resp_distributorswitch'
    $distributorSwitchReply = (Evaluate $distributorSwitchFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($distributorSwitchReply.output[-1].content[0].text.Contains('choose an eligible catalog') -and
        $distributorSwitchReply.output[-1].content[0].text.Contains('67890')) 'The supported alternate-distributor chain satisfies the live gateway-chooser and returned-channel assertion'
    $script:PolicyCache[(Evaluate $distributorSwitchFixture $businessStore.GetAttribute('key'))] = Evaluate $distributorSwitchFixture $businessStore.GetAttribute('value')
    $distributorSwitchChoice = New-Fixture
    $distributorSwitchChoice.Request.Headers['Authorization'] = 'Bearer shopper'
    $distributorSwitchChoice.Request.Body.Json = '{"message":"1","previous_response_id":"resp_distributorswitchcatalog"}'
    Assert ((Run-Inbound $distributorSwitchChoice $businessInbound) -eq 0 -and
        -not ($distributorSwitchChoice.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice'] -and
        ($distributorSwitchChoice.Variables['businessCatalogState'] | ConvertFrom-Json).selected.channelId -eq '67890') 'The alternate-distributor catalog chooser continues through normal numeric chat selection'
    foreach ($sameBuyerNegative in @(
        @{ Message = 'Switch to the eligible distributor named "Unknown" with returned channel 99999'; Channel = 99999; Account = $null },
        @{ Message = 'Switch to the eligible distributor named "Distributor B" with returned channel 67890'; Channel = 67890; Account = 'OTHER-OUTLET' },
        @{ Message = 'Switch to the eligible distributor named "Distributor B" for another outlet'; Channel = 67890; Account = $null },
        @{ Message = 'Switch to the eligible distributor named "Distributor B" for another account'; Channel = 67890; Account = $null }
    )) {
        $negativeSwitch = New-Fixture
        $negativeSwitch.Request.Headers['Authorization'] = 'Bearer shopper'
        $negativeSwitch.Request.Body.Json = @{ message = $sameBuyerNegative.Message; previous_response_id = 'resp_selectedcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $negativeSwitch $businessInbound) -eq 0) 'A negative distributor switch remains ordinary chat with dependent tools gated'
        $negativeArguments = @{ channelId = $sameBuyerNegative.Channel }
        if ($sameBuyerNegative.Account) { $negativeArguments.customerAccountNumber = $sameBuyerNegative.Account }
        $negativeSwitch.Response.Body.Json = @{ output = @(@{
            type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
            arguments = ($negativeArguments | ConvertTo-Json -Compress); output = '{"catalogs":[{"catalogId":99,"name":"Unproven"}]}'
        }) } | ConvertTo-Json -Depth 20
        $negativeSwitch.Variables['businessCatalogState'] = Evaluate $negativeSwitch $catalogStateExpression
        $negativeState = $negativeSwitch.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert ($negativeState.options.Count -eq 0 -and -not $negativeState.awaitingChoice -and
            -not $negativeState.selected) 'Same-buyer distributor retention cannot authorize an unknown channel, another account, or an outlet/account change'
    }
    $catalogsFixture = New-Fixture
    $catalogsFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $catalogsFixture.Request.Body.Json = '{"message":"Show available catalogs","previous_response_id":"resp_selectedcatalog"}'
    Assert ((Run-Inbound $catalogsFixture $businessInbound) -eq 0 -and
        ($catalogsFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools') 'Plural catalog requests also reopen contextual selection instead of silently retaining the old choice'
    foreach ($sameContextQuestion in @('Search my current catalog for boots', 'Does this catalog contain item 63301?', 'Show shirts in my selected catalog',
        'Change my cart quantity to 2', 'Change the quantity of my catalog item to 2', 'Select a shirt from this catalog', 'Use my current catalog to find boots',
        'Switch to the blue shirt', 'Use the blue color', 'Switch to the red shirt in my catalog', 'Use the red shirt from this catalog',
        'Show my order history for the Berlin outlet', 'Did I use catalog 22 for my last order?',
        'Find the shirt I used at the Berlin outlet', 'Do not use catalog 22; show my order history',
        'I do not want to switch to the Berlin outlet', "Don't switch to the Berlin outlet",
        'Do not use outlet Berlin', 'Do not select Berlin outlet', 'Did I use outlet Berlin for my last order?',
        'Did I select Berlin outlet for my last order?', 'I wanted to switch to the Berlin outlet yesterday',
        'I want to switch to the blue shirt', 'Select a blue shirt from this catalog',
        'Do not switch to another outlet; add one shirt in my current catalog.',
        "Don't change to another catalog; show shirts", 'Do not use another distributor; show my current catalog',
        'Can you not switch to another outlet', "Let's not switch outlets", "I'd like to not switch to another outlet",
        'Could you please not switch to the Berlin outlet', 'Would you not switch to another outlet',
        'Did you switch to another outlet yesterday?', 'I would have liked to switch outlets yesterday',
        'Can you switch to the blue shirt', "Let's switch to the red shirt in my current catalog",
        'Do not switch to account OTHER-OUTLET', 'Do not use account B',
        "Don't switch to buyer OTHER-OUTLET", 'Can you not use buyer B',
        'Did I use account B for my last order?', 'Show my order history for account OTHER-OUTLET',
        'Use a blue shirt from my current catalog',
        'Do not switch me to distributor B', 'Can you not change us to distributor B',
        'Do not switch to business account OTHER-OUTLET', "Don't change me to business account B",
        'Did you switch us to business account B yesterday?', 'Show my order history for business account B',
        'Switch me to the blue shirt', 'Change us to the red shirt in my current catalog',
        'Can I not switch my distributor to B?', 'Could we not change our distributor to B?',
        'I do not want to shop at the Berlin outlet instead', 'I wanted to shop at the Berlin outlet yesterday',
        'Did I shop at the Berlin outlet for my last order?', 'I want to shop for a blue shirt instead',
        'Do not switch to the Berlin outlet instead', 'Please do not move me to the Berlin outlet',
        "Don't move us to another outlet instead", 'Did you move me to the Berlin outlet for my last order?',
        'Move me to the blue shirt instead', 'Please move us to the red shirt in my current catalog')) {
        $sameContextFixture = New-Fixture
        $sameContextFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $sameContextFixture.Request.Body.Json = @{ message = $sameContextQuestion; previous_response_id = 'resp_selectedcatalog' } | ConvertTo-Json
        Assert ((Run-Inbound $sameContextFixture $businessInbound) -eq 0 -and
            -not ($sameContextFixture.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice'] -and
            ($sameContextFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected.catalogId -eq '23') 'Ordinary same-catalog product questions preserve the selected context and callable product tools'
        if ($sameContextQuestion -match '\b(?:account|buyer)\b') {
            $unchangedBuyerState = $sameContextFixture.Variables['businessCatalogState'] | ConvertFrom-Json
            Assert ($unchangedBuyerState.buyerContexts.Count -eq 2 -and
                $unchangedBuyerState.distributorContexts.Count -eq 3) 'Negated account/buyer commands and historical questions preserve existing parent eligibility proof'
        }
    }
    foreach ($unfinishedStatus in @('incomplete', 'failed')) {
        $catalogFixture.Variables['completionStatus'] = $unfinishedStatus
        $catalogFixture.Variables['publicResponseId'] = "resp_${unfinishedStatus}catalog"
        $catalogFixture.Variables['businessCatalogState'] = Evaluate $catalogFixture $catalogStateExpression
        Assert (-not ($catalogFixture.Variables['businessCatalogState'] | ConvertFrom-Json).awaitingChoice) 'An undisplayed chooser in an unfinished response never grants numeric selection eligibility'
        $script:PolicyCache[(Evaluate $catalogFixture $businessStore.GetAttribute('key'))] = Evaluate $catalogFixture $businessStore.GetAttribute('value')
        foreach ($inactiveChoice in @('1', 'option 2', '2 please', 'Second Catalog', 'select Second Catalog', 'use Second Catalog', 'catalog 23', 'select catalog 23', 'use catalog 23', 'select first catalog', 'select 40% one', '2. Second Catalog')) {
            $unfinishedFixture = New-Fixture
            $unfinishedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
            $unfinishedFixture.Request.Body.Json = @{ message = $inactiveChoice; previous_response_id = "resp_${unfinishedStatus}catalog" } | ConvertTo-Json
            Assert ((Run-Inbound $unfinishedFixture $businessInbound) -eq 0 -and
                ($unfinishedFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools' -and
                -not ($unfinishedFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected -and
                -not ($unfinishedFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selectionRecorded) "Inactive $unfinishedStatus chooser rejects cached choice '$inactiveChoice'"
        }
    }
    foreach ($badCall in @(
        @{ type = 'mcp_call'; server_label = 'other-server'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":12345}'; output = '{"catalogs":[{"catalogId":99,"name":"Injected"}]}' },
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'failed'; error = @{ code = 'denied' }; arguments = '{"channelId":12345}'; output = '{"catalogs":[{"catalogId":99,"name":"Injected"}]}' },
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":99999}'; output = '{"catalogs":[{"catalogId":99,"name":"Injected"}]}' }
    )) {
        $unselectedFixture.Variables['businessCatalogState'] = '{}'
        $unselectedFixture.Response.Body.Json = @{ output = @($badCall) } | ConvertTo-Json -Depth 20
        $badState = (Evaluate $unselectedFixture $catalogStateExpression) | ConvertFrom-Json
        Assert (-not $badState.selected -and -not $badState.options) 'Other-server, failed and unreturned-channel results cannot create a usable catalog selection'
    }
    $unselectedFixture.Variables['businessCatalogState'] = '{}'
    $unselectedFixture.Response.Body.Json = @{ output = @(
        $buyerDiscovery, $distributorDiscovery,
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":12345}'; output = '{"catalogs":[{"catalogId":22,"name":"Only Catalog"}]}' }
    ) } | ConvertTo-Json -Depth 20
    $singleState = (Evaluate $unselectedFixture $catalogStateExpression) | ConvertFrom-Json
    Assert ($singleState.options.Count -eq 1 -and $singleState.awaitingChoice -and -not $singleState.selected) 'A single catalog is still an explicit contextual choice, not implicit authorization to shop another outlet'
    $selectedFixture.Response.Body.Json = '{"output":[{"type":"mcp_call","server_label":"commerce-ecommerce","name":"get_available_catalogs","status":"completed","arguments":"{\"channelId\":12345}","output":"{\"catalogs\":[]}"}]}'
    $revokedState = (Evaluate $selectedFixture $catalogStateExpression) | ConvertFrom-Json
    Assert (-not $revokedState.selected -and @($revokedState.options | Where-Object channelId -eq '12345').Count -eq 0 -and
        $revokedState.options.Count -eq 1) 'An empty refreshed entitlement result invalidates its selected tuple while retaining other entitled contexts'
    $historyFixture = New-Fixture
    $historyFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $historyFixture.Request.Body.Json = '{"message":"Show my previous orders","previous_response_id":"resp_catalogchoice"}'
    [void](Run-Inbound $historyFixture $businessInbound)
    $historyFixture.Response.Body.Json = '{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Your latest order is TEST-ORDER."}]}]}'
    $historyFixture.Variables['businessCatalogState'] = Evaluate $historyFixture $catalogStateExpression
    $historyFixture.Variables['publicResponseId'] = 'resp_history'
    Assert (((Evaluate $historyFixture $businessRelayExpression) | ConvertFrom-Json).output[0].content[0].text -ceq 'Your latest order is TEST-ORDER.') 'Pending catalog choice does not hide a separate own-order-history answer'
    Assert (-not ($historyFixture.Variables['businessCatalogState'] | ConvertFrom-Json).awaitingChoice) 'An intervening order-history answer clears numeric catalog-choice eligibility so its numbered orders cannot select a catalog accidentally'
    $historyFixture.Variables['foundryResponseId'] = 'resp_historyresult'
    $script:PolicyCache[(Evaluate $historyFixture $businessStore.GetAttribute('key'))] = Evaluate $historyFixture $businessStore.GetAttribute('value')
    foreach ($historyReply in @('1', 'option 2', '2 please', 'Second Catalog', 'select Second Catalog', 'use Second Catalog', 'catalog 23', 'select catalog 23', 'use catalog 23', 'select first catalog', 'select 40% one', '2. Second Catalog')) {
        $historyChoiceFixture = New-Fixture
        $historyChoiceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $historyChoiceFixture.Request.Body.Json = @{ message = $historyReply; previous_response_id = 'resp_history' } | ConvertTo-Json
        Assert ((Run-Inbound $historyChoiceFixture $businessInbound) -eq 0 -and
            ($historyChoiceFixture.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools' -and
            -not ($historyChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected -and
            -not ($historyChoiceFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selectionRecorded) "Order-history reply '$historyReply' cannot select cached catalogs without an active chooser"
    }

    $fixedCatalogProbe = @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
        arguments = '{"channelId":12345}'; output = '{"catalogs":[{"catalogId":22,"name":"Proven Catalog"}]}' }
    $unknownBuyerSource = Copy-Config $buyerDiscovery
    $unknownBuyerSource.arguments = '{"channelId":99999}'
    $mismatchedBuyer = Copy-Config $buyerDiscovery
    $mismatchedBuyer.arguments = '{"channelId":12345,"customerAccountNumber":"UNENTITLED"}'
    $unknownDistributorAccount = Copy-Config $distributorDiscovery
    $unknownDistributorAccount.arguments = '{"channelId":12345,"customerAccountNumber":"UNENTITLED"}'
    $wrongDistributorParent = Copy-Config $distributorDiscovery
    $wrongDistributorParent.arguments = '{"channelId":67890}'
    $unknownCatalogAccount = Copy-Config $fixedCatalogProbe
    $unknownCatalogAccount.arguments = '{"channelId":12345,"customerAccountNumber":"UNENTITLED"}'
    $partnerAsAccount = Copy-Config $fixedCatalogProbe
    $partnerAsAccount.arguments = '{"channelId":12345,"customerAccountNumber":"ORG-A"}'
    $unknownCatalogChannel = Copy-Config $fixedCatalogProbe
    $unknownCatalogChannel.arguments = '{"channelId":99999}'
    $failedBuyer = Copy-Config $buyerDiscovery
    $failedBuyer.status = 'failed'
    $foreignBuyer = Copy-Config $buyerDiscovery
    $foreignBuyer.server_label = 'other-server'
    $emptyBuyer = Copy-Config $buyerDiscovery
    $emptyBuyer.output = '{"buyerAccountNumber":"BUYER","isAdmin":false,"organizations":[]}'
    $explicitBuyerDiscovery = Copy-Config $buyerDiscovery
    $explicitBuyerDiscovery.arguments = '{"channelId":12345,"customerAccountNumber":"BUYER"}'
    $explicitDistributorDiscovery = Copy-Config $distributorDiscovery
    $explicitDistributorDiscovery.arguments = '{"channelId":12345,"customerAccountNumber":"BUYER"}'
    $missingOrganizationId = Copy-Config $buyerDiscovery
    $missingOrganizationId.output = '{"buyerAccountNumber":"BUYER","isAdmin":false,"organizations":[{"businessPartnerId":"","name":"Outlet A","sellerChannelId":""}]}'
    foreach ($provenanceCase in @(
        @{ Name = 'fixed channel without any discovery'; Calls = @($fixedCatalogProbe) },
        @{ Name = 'buyer discovery without distributor discovery'; Calls = @($buyerDiscovery, $fixedCatalogProbe) },
        @{ Name = 'distributor discovery without buyer discovery'; Calls = @($distributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'catalog results before their parent discovery'; Calls = @($fixedCatalogProbe, $buyerDiscovery, $distributorDiscovery) },
        @{ Name = 'unknown buyer-discovery channel'; Calls = @($unknownBuyerSource, $distributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'requested account differs from the returned buyer'; Calls = @($mismatchedBuyer, $distributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'unreturned account in distributor arguments'; Calls = @($buyerDiscovery, $unknownDistributorAccount, $fixedCatalogProbe) },
        @{ Name = 'mismatched distributor parent channel'; Calls = @($buyerDiscovery, $wrongDistributorParent, $fixedCatalogProbe) },
        @{ Name = 'unreturned account in catalog arguments'; Calls = @($buyerDiscovery, $distributorDiscovery, $unknownCatalogAccount) },
        @{ Name = 'businessPartnerId substituted for buyer account'; Calls = @($buyerDiscovery, $distributorDiscovery, $partnerAsAccount) },
        @{ Name = 'unreturned distributor channel'; Calls = @($buyerDiscovery, $distributorDiscovery, $unknownCatalogChannel) },
        @{ Name = 'failed buyer discovery'; Calls = @($failedBuyer, $distributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'other-server buyer discovery'; Calls = @($foreignBuyer, $distributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'buyer without any returned organizations'; Calls = @($emptyBuyer, $distributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'unproven default account after explicit-only discovery'; Calls = @($explicitBuyerDiscovery, $explicitDistributorDiscovery, $fixedCatalogProbe) },
        @{ Name = 'missing authoritative organization identity'; Calls = @($missingOrganizationId, $distributorDiscovery, $fixedCatalogProbe) }
    )) {
        $provenanceFixture = New-Fixture
        $provenanceFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $provenanceFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
        Assert ((Run-Inbound $provenanceFixture $businessInbound) -eq 0) 'A provenance probe begins with dependent tools gated'
        $provenanceFixture.Response.Body.Json = @{ output = $provenanceCase.Calls } | ConvertTo-Json -Depth 20
        $provenanceFixture.Variables['businessCatalogState'] = Evaluate $provenanceFixture $catalogStateExpression
        $provenanceState = $provenanceFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert ($provenanceState.options.Count -eq 0 -and -not $provenanceState.awaitingChoice -and
            -not $provenanceState.selected) "Catalog readiness rejects $($provenanceCase.Name)"
    }
    $emptySellerBuyer = Copy-Config $buyerDiscovery
    $emptySellerBuyer.output = '{"buyerAccountNumber":"BUYER","isAdmin":false,"organizations":[{"businessPartnerId":"ORG-A","name":"Outlet A","sellerChannelId":""}]}'
    $emptySellerFixture = New-Fixture
    $emptySellerFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $emptySellerFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
    [void](Run-Inbound $emptySellerFixture $businessInbound)
    $emptySellerFixture.Response.Body.Json = @{ output = @($emptySellerBuyer, $distributorDiscovery, $fixedCatalogProbe) } | ConvertTo-Json -Depth 20
    $emptySellerFixture.Variables['businessCatalogState'] = Evaluate $emptySellerFixture $catalogStateExpression
    $emptySellerState = $emptySellerFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    Assert ($emptySellerState.options.Count -eq 1 -and $emptySellerState.awaitingChoice) 'An authoritative organization with an empty sellerChannelId still permits proven buyer/distributor/catalog discovery, as in the actual Commerce response'
    $emptySellerFixture.Variables['publicResponseId'] = 'resp_emptysellercatalog'
    $emptySellerFixture.Variables['foundryResponseId'] = 'resp_emptyseller'
    $emptySellerReply = (Evaluate $emptySellerFixture $businessRelayExpression) | ConvertFrom-Json
    Assert ($emptySellerReply.output[-1].content[0].text.Contains('choose an eligible catalog') -and
        $emptySellerReply.output[-1].content[0].text -match '1\. Proven Catalog') 'The actual empty seller metadata shape produces the authoritative gateway chooser, not an unbacked model catalog list'
    $script:PolicyCache[(Evaluate $emptySellerFixture $businessStore.GetAttribute('key'))] = Evaluate $emptySellerFixture $businessStore.GetAttribute('value')
    $emptySellerSelection = New-Fixture
    $emptySellerSelection.Request.Headers['Authorization'] = 'Bearer shopper'
    $emptySellerSelection.Request.Body.Json = '{"message":"1","previous_response_id":"resp_emptysellercatalog"}'
    Assert ((Run-Inbound $emptySellerSelection $businessInbound) -eq 0 -and
        -not ($emptySellerSelection.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice'] -and
        ($emptySellerSelection.Variables['businessCatalogState'] | ConvertFrom-Json).selected.catalogId -eq '22') 'Choosing the gateway-rendered catalog after empty seller metadata releases dependent tools through the existing chat flow'
    $scopedFixture = New-Fixture
    $scopedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $scopedFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
    [void](Run-Inbound $scopedFixture $businessInbound)
    foreach ($discoveryStep in @(
        $buyerDiscovery,
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_distributors'; status = 'completed'; arguments = '{"channelId":12345,"customerAccountNumber":"BUYER"}'; output = $distributorDiscovery.output },
        @{ type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'; arguments = '{"channelId":12345,"customerAccountNumber":"BUYER"}'; output = $fixedCatalogProbe.output }
    )) {
        $scopedFixture.Response.Body.Json = @{ output = @($discoveryStep) } | ConvertTo-Json -Depth 20
        $scopedFixture.Variables['businessCatalogState'] = Evaluate $scopedFixture $catalogStateExpression
    }
    $scopedState = $scopedFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    Assert ($scopedState.options.Count -eq 1 -and $scopedState.awaitingChoice -and
        $scopedState.options[0].customerAccountNumber -ceq 'BUYER' -and
        $scopedState.channels -contains '12345' -and $scopedState.channels -contains '67890') 'Successive buyer/distributor/catalog responses bind the returned buyer account and support both same-channel and multiple-distributor discovery'
    $mixedAccountFixture = New-Fixture
    $mixedAccountFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $mixedAccountFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
    [void](Run-Inbound $mixedAccountFixture $businessInbound)
    $mixedAccountFixture.Response.Body.Json = @{ output = @($buyerDiscovery, $explicitDistributorDiscovery, $fixedCatalogProbe) } | ConvertTo-Json -Depth 20
    $mixedAccountState = (Evaluate $mixedAccountFixture $catalogStateExpression) | ConvertFrom-Json
    Assert ($mixedAccountState.options.Count -eq 1 -and $mixedAccountState.awaitingChoice) 'An explicitly returned default buyer account can be passed explicitly to distributors and omitted on catalogs without losing its proven identity'
    $sharedBuyer = Copy-Config $buyerDiscovery
    $sharedBuyer.output = '{"buyerAccountNumber":"BUYER","isAdmin":false,"organizations":[{"businessPartnerId":"ORG-A","name":"Outlet A","sellerChannelId":"SELLER-A"},{"businessPartnerId":"ORG-B","name":"Outlet B","sellerChannelId":"SELLER-B"}]}'
    $sharedAccountFixture = New-Fixture
    $sharedAccountFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $sharedAccountFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
    [void](Run-Inbound $sharedAccountFixture $businessInbound)
    $sharedAccountFixture.Response.Body.Json = @{ output = @($sharedBuyer, $distributorDiscovery, $fixedCatalogProbe, $fixedCatalogProbe) } | ConvertTo-Json -Depth 20
    $sharedAccountState = (Evaluate $sharedAccountFixture $catalogStateExpression) | ConvertFrom-Json
    Assert ($sharedAccountState.options.Count -eq 1 -and $sharedAccountState.options[0].customerAccountNumber -ceq '' -and
        $sharedAccountState.buyerContexts[0].buyerAccountNumber -ceq 'BUYER') 'Two organization records sharing the supported wire tuple do not manufacture businessPartnerId account selectors or claim independently routable outlet choices'
    $scopedFixture.Variables['publicResponseId'] = 'resp_provencatalog'
    $scopedFixture.Variables['foundryResponseId'] = 'resp_proven'
    $script:PolicyCache[(Evaluate $scopedFixture $businessStore.GetAttribute('key'))] = Evaluate $scopedFixture $businessStore.GetAttribute('value')
    $scopedChoice = New-Fixture
    $scopedChoice.Request.Headers['Authorization'] = 'Bearer shopper'
    $scopedChoice.Request.Body.Json = '{"message":"Proven Catalog","previous_response_id":"resp_provencatalog"}'
    Assert ((Run-Inbound $scopedChoice $businessInbound) -eq 0 -and
        -not ($scopedChoice.Request.Body.Json | ConvertFrom-Json).PSObject.Properties['tool_choice'] -and
        ($scopedChoice.Variables['businessCatalogState'] | ConvertFrom-Json).selected.customerAccountNumber -ceq 'BUYER' -and
        ($scopedChoice.Request.Body.Json | ConvertFrom-Json).instructions -match '"customerAccountNumber":"BUYER"') 'The supported proven account/channel/catalog tuple survives chat selection and model instructions without substituting a businessPartnerId'
    $scopedChoice.Response.Body.Json = @{ output = @($emptyBuyer) } | ConvertTo-Json -Depth 20
    $revokedBuyerState = (Evaluate $scopedChoice $catalogStateExpression) | ConvertFrom-Json
    Assert ($revokedBuyerState.options.Count -eq 0 -and -not $revokedBuyerState.selected -and
        $revokedBuyerState.distributorContexts.Count -eq 0) 'A refreshed empty organization result invalidates its dependent distributor/catalog choices'
    $legacyEntry = $script:PolicyCache[$catalogKey] | ConvertFrom-Json -AsHashtable
    $legacyEntry.businessCatalogState.Remove('provenanceVersion')
    $legacyEntry.businessCatalogState.Remove('buyerContexts')
    $legacyEntry.businessCatalogState.Remove('distributorContexts')
    $legacyEntry.businessCatalogState.selected = $legacyEntry.businessCatalogState.options[0]
    $legacyCacheKey = $catalogKey.Substring(0, $catalogKey.LastIndexOf('|') + 1) + 'resp_legacycatalog'
    $script:PolicyCache[$legacyCacheKey] = $legacyEntry | ConvertTo-Json -Depth 20
    $legacyChoice = New-Fixture
    $legacyChoice.Request.Headers['Authorization'] = 'Bearer shopper'
    $legacyChoice.Request.Body.Json = '{"message":"Continue shopping","previous_response_id":"resp_legacycatalog"}'
    Assert ((Run-Inbound $legacyChoice $businessInbound) -eq 0 -and
        ($legacyChoice.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools' -and
        -not ($legacyChoice.Variables['businessCatalogState'] | ConvertFrom-Json).selected) 'Legacy cached catalog selections without scoped discovery proof require fresh discovery, not grandfathered readiness'

    foreach ($badNumberReply in @('option 99', '99 please', 'option 01', 'option unknown')) {
        $badNumberFixture = New-Fixture
        $badNumberFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        $badNumberFixture.Request.Body.Json = @{ message = $badNumberReply; previous_response_id = 'resp_catalogchoice' } | ConvertTo-Json
        Assert ((Run-Inbound $badNumberFixture $businessInbound) -eq 0) 'Invalid bounded number replies remain ordinary chat'
        $badNumberFixture.Response.Body.Json = '{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Please choose a displayed option."}]}]}'
        $badNumberFixture.Variables['businessCatalogState'] = Evaluate $badNumberFixture $catalogStateExpression
        $badNumberState = $badNumberFixture.Variables['businessCatalogState'] | ConvertFrom-Json
        Assert (-not $badNumberState.selected -and $badNumberState.awaitingChoice -and $badNumberState.showChoices) 'Invalid bounded chooser replies redisplay actual choices without granting an invented name/ID or consuming the chooser'
    }
    $aliasState = $catalogState | ConvertTo-Json -Depth 30 | ConvertFrom-Json -AsHashtable
    $explicitBuyerOption = Copy-Config $aliasState.options[0]
    $explicitBuyerOption.customerAccountNumber = 'BUYER'
    $otherChannelOption = Copy-Config $aliasState.options[0]
    $otherChannelOption.channelId = '67890'
    $otherChannelOption.catalogId = '24'
    $otherBuyerOption = Copy-Config $explicitBuyerOption
    $otherBuyerOption.customerAccountNumber = 'OTHER-OUTLET'
    $otherBuyerOption.buyerAccountNumber = 'OTHER-OUTLET'
    $otherBuyerOption.catalogId = '25'
    $aliasState.options = @($aliasState.options) + @($explicitBuyerOption, $otherChannelOption, $otherBuyerOption)
    $aliasState.distributorContexts = @($aliasState.distributorContexts) + @(@{
        channelId = '12345'; sourceChannelId = '12345'; buyerAccountNumber = 'OTHER-OUTLET'; defaultAccount = $false
    })
    foreach ($refreshAccount in @('BUYER', '')) {
        foreach ($refreshCatalogs in @('{"catalogs":[]}', '{"catalogs":[{"catalogId":26,"name":"Replacement Catalog"}]}')) {
            $aliasFixture = New-Fixture
            $aliasFixture.Request.Headers['Authorization'] = 'Bearer shopper'
            [void](Run-Inbound $aliasFixture $businessInbound)
            $selectedAliasState = Copy-Config $aliasState
            $selectedAliasState.selected = $(if ($refreshAccount) { $selectedAliasState.options[0] } else { $explicitBuyerOption })
            $selectedAliasState.awaitingChoice = $false
            $aliasFixture.Variables['businessCatalogState'] = [string]($selectedAliasState | ConvertTo-Json -Depth 30 -Compress)
            $refreshArguments = @{ channelId = 12345 }
            if ($refreshAccount) { $refreshArguments.customerAccountNumber = $refreshAccount }
            $aliasFixture.Response.Body.Json = @{ output = @(@{
                type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
                arguments = ($refreshArguments | ConvertTo-Json -Compress); output = $refreshCatalogs
            }) } | ConvertTo-Json -Depth 20
            $refreshedAliasState = (Evaluate $aliasFixture $catalogStateExpression) | ConvertFrom-Json
            Assert (-not $refreshedAliasState.selected -and
                @($refreshedAliasState.options | Where-Object { $_.channelId -eq '12345' -and $_.buyerAccountNumber -eq 'BUYER' -and $_.catalogId -eq '22' }).Count -eq 0) "Refresh account '$refreshAccount' revokes both proven default/explicit buyer forms, including the opposite-form selection"
            Assert (@($refreshedAliasState.options | Where-Object { $_.buyerAccountNumber -eq 'OTHER-OUTLET' -and $_.channelId -eq '12345' }).Count -eq 1 -and
                @($refreshedAliasState.options | Where-Object { $_.buyerAccountNumber -eq 'BUYER' -and $_.channelId -eq '67890' }).Count -eq 1) 'Buyer-equivalent refresh preserves other buyers on this channel and the same buyer on another channel'
            $replacementOptions = @($refreshedAliasState.options | Where-Object { $_.channelId -eq '12345' -and $_.buyerAccountNumber -eq 'BUYER' })
            Assert ($replacementOptions.Count -eq $(if ($refreshCatalogs -match 'Replacement') { 1 } else { 0 }) -and
                ($replacementOptions.Count -eq 0 -or $replacementOptions[0].customerAccountNumber -ceq $refreshAccount)) 'Nonempty alias refresh replaces both old forms with only returned catalogs and preserves the actual optional-account argument'
            $aliasFixture.Variables['businessCatalogState'] = [string]($refreshedAliasState | ConvertTo-Json -Depth 30 -Compress)
            $aliasFixture.Variables['publicResponseId'] = 'resp_aliasrefresh'
            $aliasFixture.Variables['foundryResponseId'] = 'resp_nativealiasrefresh'
            $script:PolicyCache[(Evaluate $aliasFixture $businessStore.GetAttribute('key'))] = Evaluate $aliasFixture $businessStore.GetAttribute('value')
            $aliasFollowup = New-Fixture
            $aliasFollowup.Request.Headers['Authorization'] = 'Bearer shopper'
            $aliasFollowup.Request.Body.Json = '{"message":"Find shirts","previous_response_id":"resp_aliasrefresh"}'
            Assert ((Run-Inbound $aliasFollowup $businessInbound) -eq 0 -and
                ($aliasFollowup.Request.Body.Json | ConvertFrom-Json).tool_choice.type -ceq 'allowed_tools' -and
                -not ($aliasFollowup.Variables['businessCatalogState'] | ConvertFrom-Json).selected) 'Both account-form refresh directions keep product/cart readiness gated on the next caller-bound turn'
        }
    }
    foreach ($unprovenAlias in @('unknown-explicit', 'unknown-default', 'ambiguous-default')) {
        $unprovenAliasFixture = New-Fixture
        $unprovenAliasFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        [void](Run-Inbound $unprovenAliasFixture $businessInbound)
        $unprovenAliasState = Copy-Config $aliasState
        $unprovenAliasState.selected = $explicitBuyerOption
        if ($unprovenAlias -ne 'unknown-explicit') {
            foreach ($proof in $unprovenAliasState.distributorContexts) {
                if ($proof.channelId -eq '12345') { $proof.defaultAccount = ($unprovenAlias -eq 'ambiguous-default') }
            }
        }
        if ($unprovenAlias -eq 'ambiguous-default') {
            foreach ($parentProof in $unprovenAliasState.buyerContexts) { $parentProof.defaultAccount = $true }
        }
        $unprovenAliasFixture.Variables['businessCatalogState'] = [string]($unprovenAliasState | ConvertTo-Json -Depth 30 -Compress)
        $unprovenAliasArguments = @{ channelId = 12345 }
        if ($unprovenAlias -eq 'unknown-explicit') { $unprovenAliasArguments.customerAccountNumber = 'UNKNOWN' }
        $unprovenAliasFixture.Response.Body.Json = @{ output = @(@{
            type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_available_catalogs'; status = 'completed'
            arguments = ($unprovenAliasArguments | ConvertTo-Json -Compress); output = '{"catalogs":[]}'
        }) } | ConvertTo-Json -Depth 20
        $unprovenAliasResult = (Evaluate $unprovenAliasFixture $catalogStateExpression) | ConvertFrom-Json
        Assert ($unprovenAliasResult.selected.customerAccountNumber -ceq 'BUYER' -and
            $unprovenAliasResult.selected.catalogId -eq '22') 'Unknown or ambiguous discovery proof cannot infer an account alias and revoke another explicit buyer selection'
    }
    $organizationAliasState = Copy-Config $aliasState
    $explicitParent = Copy-Config $organizationAliasState.buyerContexts[0]
    $explicitParent.requestAccount = 'BUYER'
    $explicitParent.defaultAccount = $false
    $independentParent = Copy-Config $explicitParent
    $independentParent.channelId = '67890'
    $organizationAliasState.buyerContexts = @($organizationAliasState.buyerContexts) + @($explicitParent, $independentParent)
    $organizationAliasState.distributorContexts = @($organizationAliasState.distributorContexts) + @(@{
        channelId = '67890'; sourceChannelId = '67890'; buyerAccountNumber = 'BUYER'; defaultAccount = $false
    })
    $independentCatalog = Copy-Config $explicitBuyerOption
    $independentCatalog.channelId = '67890'
    $independentCatalog.catalogId = '27'
    $organizationAliasState.options = @($organizationAliasState.options) + @($independentCatalog)
    foreach ($organizationRefreshAccount in @('BUYER', '')) {
        foreach ($hasOrganizations in @($false, $true)) {
            $organizationRefresh = New-Fixture
            $organizationRefresh.Request.Headers['Authorization'] = 'Bearer shopper'
            [void](Run-Inbound $organizationRefresh $businessInbound)
            $organizationState = Copy-Config $organizationAliasState
            $organizationState.selected = $organizationState.options[0]
            $organizationRefresh.Variables['businessCatalogState'] = [string]($organizationState | ConvertTo-Json -Depth 30 -Compress)
            $organizationArguments = @{ channelId = 12345 }
            if ($organizationRefreshAccount) { $organizationArguments.customerAccountNumber = $organizationRefreshAccount }
            $organizationResult = @{ buyerAccountNumber = 'BUYER'; organizations = @() }
            if ($hasOrganizations) { $organizationResult.organizations = @(@{ businessPartnerId = 'ORG-REFRESH'; name = 'Refreshed Outlet'; sellerChannelId = '' }) }
            $organizationRefresh.Response.Body.Json = @{ output = @(@{
                type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_buyer_organizations'; status = 'completed'
                arguments = ($organizationArguments | ConvertTo-Json -Compress); output = ($organizationResult | ConvertTo-Json -Depth 10 -Compress)
            }) } | ConvertTo-Json -Depth 20
            $organizationRefreshedState = (Evaluate $organizationRefresh $catalogStateExpression) | ConvertFrom-Json
            $sameSourceParents = @($organizationRefreshedState.buyerContexts | Where-Object { $_.channelId -eq '12345' -and $_.buyerAccountNumber -eq 'BUYER' })
            if (-not $hasOrganizations) {
                Assert (-not $organizationRefreshedState.selected -and $sameSourceParents.Count -eq 0 -and
                    @($organizationRefreshedState.distributorContexts | Where-Object { $_.sourceChannelId -eq '12345' -and $_.buyerAccountNumber -eq 'BUYER' }).Count -eq 0 -and
                    @($organizationRefreshedState.options | Where-Object { $_.channelId -eq '12345' -and $_.buyerAccountNumber -eq 'BUYER' }).Count -eq 0) "Empty organization refresh account '$organizationRefreshAccount' revokes all proven aliases and dependent distributors/catalog selection"
            } else {
                Assert ($organizationRefreshedState.selected.catalogId -eq '22' -and
                    $organizationRefreshedState.selected.customerAccountNumber -ceq '' -and $sameSourceParents.Count -eq 1 -and
                    $sameSourceParents[0].defaultAccount -and $sameSourceParents[0].requestAccount -ceq $organizationRefreshAccount) 'Successful same-buyer organization refresh replaces aliases while carrying only the previously proved default-account provenance'
            }
            Assert (@($organizationRefreshedState.options | Where-Object { $_.buyerAccountNumber -eq 'OTHER-OUTLET' -and $_.channelId -eq '12345' }).Count -eq 1 -and
                @($organizationRefreshedState.options | Where-Object catalogId -eq '27').Count -eq 1) 'Organization refresh preserves unrelated buyers and independently proved organization/distributor/catalog contexts on another source channel'
            $organizationRefresh.Variables['businessCatalogState'] = [string]($organizationRefreshedState | ConvertTo-Json -Depth 30 -Compress)
            $organizationRefresh.Variables['publicResponseId'] = 'resp_organizationalias'
            $organizationRefresh.Variables['foundryResponseId'] = 'resp_nativeorganizationalias'
            $script:PolicyCache[(Evaluate $organizationRefresh $businessStore.GetAttribute('key'))] = Evaluate $organizationRefresh $businessStore.GetAttribute('value')
            $organizationFollowup = New-Fixture
            $organizationFollowup.Request.Headers['Authorization'] = 'Bearer shopper'
            $organizationFollowup.Request.Body.Json = '{"message":"Find shirts","previous_response_id":"resp_organizationalias"}'
            Assert ((Run-Inbound $organizationFollowup $businessInbound) -eq 0 -and
                ([bool]($organizationFollowup.Request.Body.Json | ConvertFrom-Json).tool_choice -eq (-not $hasOrganizations))) 'Next-turn product/cart readiness follows organization refresh validity, not a surviving stale alias'
        }
    }
    foreach ($organizationProofCase in @('unknown-account', 'new-explicit-buyer', 'ambiguous-default', 'no-default-proof')) {
        $organizationProofFixture = New-Fixture
        $organizationProofFixture.Request.Headers['Authorization'] = 'Bearer shopper'
        [void](Run-Inbound $organizationProofFixture $businessInbound)
        $proofState = Copy-Config $organizationAliasState
        $proofState.selected = $proofState.options[0]
        $proofArguments = @{ channelId = 12345; customerAccountNumber = 'UNKNOWN' }
        $proofResult = @{ buyerAccountNumber = 'BUYER'; organizations = @() }
        if ($organizationProofCase -eq 'new-explicit-buyer') {
            $proofArguments.customerAccountNumber = 'NEW-BUYER'
            $proofResult.buyerAccountNumber = 'NEW-BUYER'
            $proofResult.organizations = @(@{ businessPartnerId = 'ORG-NEW'; name = 'New Explicit Outlet' })
        } elseif ($organizationProofCase -eq 'ambiguous-default') {
            $proofArguments.Remove('customerAccountNumber')
            foreach ($parentProof in $proofState.buyerContexts) { if ($parentProof.channelId -eq '12345') { $parentProof.defaultAccount = $true } }
        } elseif ($organizationProofCase -eq 'no-default-proof') {
            $proofArguments.customerAccountNumber = 'BUYER'
            $proofResult.organizations = @(@{ businessPartnerId = 'ORG-EXPLICIT'; name = 'Explicit Outlet' })
            foreach ($parentProof in $proofState.buyerContexts) { if ($parentProof.buyerAccountNumber -eq 'BUYER') { $parentProof.defaultAccount = $false } }
            foreach ($distributorProof in $proofState.distributorContexts) { if ($distributorProof.buyerAccountNumber -eq 'BUYER') { $distributorProof.defaultAccount = $false } }
            $proofState.selected = $explicitBuyerOption
        }
        $organizationProofFixture.Variables['businessCatalogState'] = [string]($proofState | ConvertTo-Json -Depth 30 -Compress)
        $organizationProofFixture.Response.Body.Json = @{ output = @(@{
            type = 'mcp_call'; server_label = 'commerce-ecommerce'; name = 'get_buyer_organizations'; status = 'completed'
            arguments = ($proofArguments | ConvertTo-Json -Compress); output = ($proofResult | ConvertTo-Json -Depth 10 -Compress)
        }) } | ConvertTo-Json -Depth 20
        $organizationProofResult = (Evaluate $organizationProofFixture $catalogStateExpression) | ConvertFrom-Json
        if ($organizationProofCase -eq 'unknown-account') {
            Assert ($organizationProofResult.selected.catalogId -eq '22' -and
                @($organizationProofResult.buyerContexts | Where-Object { $_.channelId -eq '12345' -and $_.buyerAccountNumber -eq 'BUYER' }).Count -eq 2) 'Unknown account arguments and mismatched returned buyer data cannot revoke another proven buyer alias'
        } elseif ($organizationProofCase -eq 'ambiguous-default') {
            Assert (@($organizationProofResult.buyerContexts | Where-Object { $_.channelId -eq '12345' -and $_.requestAccount -eq 'BUYER' }).Count -eq 1 -and
                @($organizationProofResult.buyerContexts | Where-Object { $_.channelId -eq '12345' -and $_.requestAccount -eq 'OTHER-OUTLET' }).Count -eq 1) 'Ambiguous default discovery removes only the requested form without inferring which explicit buyer aliases to revoke'
        } else {
            $explicitResultBuyer = $(if ($organizationProofCase -eq 'new-explicit-buyer') { 'NEW-BUYER' } else { 'BUYER' })
            Assert (@($organizationProofResult.buyerContexts | Where-Object { $_.channelId -eq '12345' -and $_.buyerAccountNumber -eq $explicitResultBuyer -and $_.defaultAccount }).Count -eq 0 -and
                $organizationProofResult.selected.catalogId -eq '22') 'A successful explicit organization refresh never grants new default-account provenance without an existing proof for that exact buyer'
        }
    }
    $lastEmptyCatalog = Copy-Config $fixedCatalogProbe
    $lastEmptyCatalog.output = '{"catalogs":[]}'
    $repeatedFixture = New-Fixture
    $repeatedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $repeatedFixture.Request.Body.Json = '{"message":"Show available catalogs"}'
    [void](Run-Inbound $repeatedFixture $businessInbound)
    $repeatedFixture.Response.Body.Json = @{ output = @($catalogOutput) + @($fixedCatalogProbe, $lastEmptyCatalog) } | ConvertTo-Json -Depth 30
    $repeatedState = (Evaluate $repeatedFixture $catalogStateExpression) | ConvertFrom-Json
    Assert (@($repeatedState.options | Where-Object channelId -eq '12345').Count -eq 0 -and
        $repeatedState.options.Count -eq 1 -and $repeatedState.options[0].channelId -eq '67890') 'Repeated catalog reads replace their own channel/account tuple; a last empty result removes earlier options and preserves other contexts'
    $buyerChangeFixture = New-Fixture
    $buyerChangeFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $buyerChangeFixture.Request.Body.Json = '{"message":"1","previous_response_id":"resp_catalogchoice"}'
    Assert ((Run-Inbound $buyerChangeFixture $businessInbound) -eq 0 -and
        ($buyerChangeFixture.Variables['businessCatalogState'] | ConvertFrom-Json).selected.buyerAccountNumber -ceq 'BUYER') 'A selected default-account catalog records its resolved buyer identity independently of the empty tool override'
    $newDefaultBuyer = Copy-Config $buyerDiscovery
    $newDefaultBuyer.output = '{"buyerAccountNumber":"NEW-BUYER","isAdmin":false,"organizations":[{"businessPartnerId":"ORG-NEW","name":"Outlet New","sellerChannelId":""}]}'
    $unchangedDefaultCatalog = Copy-Config $fixedCatalogProbe
    $unchangedDefaultCatalog.output = '{"catalogs":[{"catalogId":22,"name":"First Catalog"}]}'
    $buyerChangeFixture.Response.Body.Json = @{ output = @($newDefaultBuyer, $distributorDiscovery, $unchangedDefaultCatalog) } | ConvertTo-Json -Depth 30
    $buyerChangeFixture.Variables['businessCatalogState'] = Evaluate $buyerChangeFixture $catalogStateExpression
    $newBuyerState = $buyerChangeFixture.Variables['businessCatalogState'] | ConvertFrom-Json
    $freshDefaultOption = @($newBuyerState.options | Where-Object channelId -eq '12345')[0]
    Assert (-not $newBuyerState.selected -and $newBuyerState.awaitingChoice -and
        $freshDefaultOption.buyerAccountNumber -ceq 'NEW-BUYER' -and
        $freshDefaultOption.customerAccountNumber -ceq '') 'A fresh default buyer change invalidates the prior identical catalog/channel selection while preserving omission of the optional account argument'
    $buyerChangeFixture.Variables['publicResponseId'] = 'resp_newbuyercatalog'
    $buyerChangeFixture.Variables['foundryResponseId'] = 'resp_newbuyer'
    $script:PolicyCache[(Evaluate $buyerChangeFixture $businessStore.GetAttribute('key'))] = Evaluate $buyerChangeFixture $businessStore.GetAttribute('value')
    $newBuyerChoice = New-Fixture
    $newBuyerChoice.Request.Headers['Authorization'] = 'Bearer shopper'
    $newBuyerChoice.Request.Body.Json = '{"message":"2","previous_response_id":"resp_newbuyercatalog"}'
    Assert ((Run-Inbound $newBuyerChoice $businessInbound) -eq 0 -and
        ($newBuyerChoice.Request.Body.Json | ConvertFrom-Json).instructions -match 'provenance only, not an optional tool-account override' -and
        ($newBuyerChoice.Variables['businessCatalogState'] | ConvertFrom-Json).selected.customerAccountNumber -ceq '') 'Selecting the refreshed buyer tuple supplies provenance without instructing a guessed account override'
    $repeatSelectedFixture = New-Fixture
    $repeatSelectedFixture.Request.Headers['Authorization'] = 'Bearer shopper'
    $repeatSelectedFixture.Request.Body.Json = '{"message":"1","previous_response_id":"resp_catalogchoice"}'
    [void](Run-Inbound $repeatSelectedFixture $businessInbound)
    $repeatSelectedFixture.Response.Body.Json = @{ output = @($fixedCatalogProbe, $lastEmptyCatalog) } | ConvertTo-Json -Depth 20
    $repeatSelected = (Evaluate $repeatSelectedFixture $catalogStateExpression) | ConvertFrom-Json
    Assert (-not $repeatSelected.selected -and @($repeatSelected.options | Where-Object channelId -eq '12345').Count -eq 0) 'A later empty repeated catalog read also revokes a previously selected tuple'

    foreach ($completion in @('completed', 'incomplete', 'failed', 'unexpected')) {
        $fixture = New-Fixture
        [void](Run-Inbound $fixture $inbound)
        $fixture.Variables['publicResponseId'] = 'resp_public'
        $fixture.Response.Body.Json = @{
            id = 'resp_result'; status = $completion
            incomplete_details = @{ reason = 'max_output_tokens'; secret = 'do-not-relay' }
            error = @{ message = 'do-not-relay' }
            output = @(@{ type = 'message'; role = 'assistant'; content = @(@{ type = 'output_text'; text = 'Please confirm the current total and delivery details.' }) })
        } | ConvertTo-Json -Depth 20
        foreach ($variable in @('completionStatus')) {
            $fixture.Variables[$variable] = Evaluate $fixture $policy.SelectSingleNode("/policies/outbound//set-variable[@name='$variable']").GetAttribute('value')
        }
        $relay = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
        $relayed = $relay | ConvertFrom-Json
        Assert ($relayed.status -eq $(if ($completion -in @('completed', 'incomplete')) { $completion } else { 'failed' }) -and
            $relayed.id -eq 'resp_public' -and $relay -notmatch 'do-not-relay|resp_result') "Sanitized $completion outcome retains its public continuation without raw backend errors"
        Assert (@($relayed.output | Where-Object type -ne 'message').Count -eq 0) 'Only shopper-facing messages are returned, never tool controls'
        if ($completion -eq 'incomplete') { Assert ($relayed.incomplete_details.reason -eq 'max_output_tokens') 'Incomplete token-budget reason survives without internal details' }
        if ($completion -eq 'completed') {
            $fixture.Variables['foundryResponseId'] = 'resp_result'
            $script:PolicyCache[$continuationKey] = Evaluate $fixture $continuationStore.GetAttribute('value')
            $next = New-Fixture
            $next.Request.Body.Json = @{ message = 'Yes, use those details'; previous_response_id = $publicId } | ConvertTo-Json
            Assert ((Run-Inbound $next $inbound) -eq 0) 'A normal chat confirmation continues without a structured decision payload'
            $confirmationBody = $next.Request.Body.Json | ConvertFrom-Json
            Assert ($confirmationBody.input[1].content -ceq 'Yes, use those details' -and
                $confirmationBody.tools[0].require_approval -ceq 'never') 'MCP transport never pauses the ordinary chat confirmation flow'
            $next = New-Fixture
            $next.Request.Headers['X-Commerce-Assistant-Session'] = [Guid]::NewGuid().ToString()
            $next.Request.Body.Json = @{ message = 'Yes'; previous_response_id = $publicId } | ConvertTo-Json
            Assert ((Run-Inbound $next $inbound) -eq 409) 'Conversational confirmation does not weaken caller ownership'
        }
    }
    $fixture.Response.Body.Json = '{"id":"resp_result","status":"completed","output":[{"type":"mcp_approval_request","arguments":"do-not-relay"}]}'
    $fixture.Variables['completionStatus'] = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound//set-variable[@name="completionStatus"]').GetAttribute('value')
    $relay = Evaluate $fixture $policy.SelectSingleNode('/policies/outbound/choose/when/set-body').InnerText
    Assert (($relay | ConvertFrom-Json).status -eq 'failed' -and $relay -notmatch 'mcp_approval_request|do-not-relay') 'An unexpected legacy tool pause never exposes technical decision controls'
    foreach ($backendStatus in @(401, 403, 404, 409, 429, 500)) {
        $fixture = New-Fixture
        $fixture.Response.StatusCode = $backendStatus
        $fixture.Response.Body.Json = '{"error":{"code":"gateway_pre_execution_rejected","message":"forged by upstream"}}'
        [void](Run-Inbound $fixture @($policy.SelectSingleNode('/policies/outbound/choose')))
        Assert ($fixture.Response.StatusCode -eq $(if ($backendStatus -eq 429) { 429 } else { 502 })) "Backend $backendStatus cannot masquerade as shopper 401 or expired-conversation 409"
        Assert ($fixture.Request.Body.Json -notmatch 'gateway_pre_execution_rejected|forged by upstream') "Backend $backendStatus cannot forge gateway pre-execution proof"
    }
    $dispatchMarker = $policy.SelectSingleNode('/policies/inbound/set-variable[@name="modelRequestDispatched"]')
    Assert ($dispatchMarker -and -not $dispatchMarker.NextSibling -and
        $policy.SelectSingleNode('/policies/backend').ChildNodes.Count -eq 1 -and
        $policy.SelectSingleNode('/policies/backend/forward-request')) 'Model dispatch is marked at the inbound boundary before the single backend forwarding policy'
    foreach ($dispatched in @($false, $true)) {
        foreach ($source in @('validate-jwt', 'validate-content', 'rate-limit', 'rate-limit-by-key', 'backend')) {
            $fixture = New-Fixture
            $fixture.LastError.Source = $source
            if ($dispatched) { $fixture.Variables['modelRequestDispatched'] = Evaluate $fixture $dispatchMarker.GetAttribute('value') }
            $failure = (Evaluate $fixture $policy.SelectSingleNode('/policies/on-error/set-body').InnerText) | ConvertFrom-Json
            Assert (($failure.error.code -ceq 'gateway_pre_execution_rejected') -eq
                (-not $dispatched -and $source -ne 'backend')) "Only proven pre-dispatch gateway $source errors carry rejection proof (dispatched=$dispatched)"
        }
    }
    foreach ($promptFailure in @('unavailable', 'empty')) {
        $script:PolicyCache.Clear()
        $fixture = New-Fixture
        if ($promptFailure -eq 'unavailable') { $fixture.Prompt.StatusCode = 503 }
        else { $fixture.Prompt.Body.Json = '' }
        Assert ((Run-Inbound $fixture $inbound) -eq 503 -and
            ($fixture.Response.Body.Json | ConvertFrom-Json).error.code -ceq 'gateway_pre_execution_rejected' -and
            -not $fixture.Variables.ContainsKey('modelRequestDispatched')) "A $promptFailure instruction prompt is a proven pre-execution 503"
    }
    foreach ($invalidRequest in @('token', 'channel')) {
        $fixture = New-Fixture
        if ($invalidRequest -eq 'token') { $fixture.Request.Headers['Authorization'] = 'Basic invalid' }
        else { $fixture.Request.Body.Json = '{"message":"Hello","context":{"channelId":"99999"}}' }
        Assert ((Run-Inbound $fixture $inbound) -in @(400, 401) -and
            ($fixture.Response.Body.Json | ConvertFrom-Json).error.code -ceq 'gateway_pre_execution_rejected') "A gateway $invalidRequest rejection carries the same wire contract as throttles and prompt failures"
    }

    $global:EcommerceMock.Mode = 'mock'
    $global:EcommerceMock.WrongTenant = $true
    Assert-Throws { Invoke-EcommerceCapability -ConfigFile $customConfigFile -WhatIfDeployment } 'expected tenantId'
    $global:EcommerceMock.WrongTenant = $false
    $global:EcommerceMock.Calls.Clear()
    Invoke-EcommerceCapability -ConfigFile $configFile -WhatIfDeployment | Out-Null
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'storage' }).Count -eq 0) 'What-if never publishes prompts'
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'deployment' -and $_[2] -eq 'what-if' }).Count -eq 1) 'What-if targets granular API-only template'
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_ -notcontains '--subscription' }).Count -eq 0) 'Every e-commerce preflight and preview call explicitly targets its subscription, including ARM REST diagnostics'
    $global:EcommerceMock.Calls.Clear()
    Invoke-EcommerceCapability -ConfigFile $configFile | Out-Null
    $upload = @($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'storage' -and $_[2] -eq 'upload' })[0]
    Assert ($upload[[Array]::IndexOf($upload, '--overwrite') + 1] -eq 'false' -and $upload -contains '--if-none-match') 'Prompt publication is create-only and conditional'
    $commands = @($global:EcommerceMock.Calls | ForEach-Object { $_ -join ' ' })
    Assert (($commands -join "`n") -notmatch '(?m)^(login|account set|group create|role assignment|apim named-value|search service)|azuredeploy\.json') 'Existing mode never provisions or mutates shared infrastructure/configuration'
    $uploadIndex = [Array]::FindIndex($commands, [Predicate[string]] { param($c) $c.StartsWith('storage blob upload') })
    $deployIndex = [Array]::FindIndex($commands, [Predicate[string]] { param($c) $c.StartsWith('deployment group create') })
    Assert ($uploadIndex -ge 0 -and $uploadIndex -lt $deployIndex) 'Isolated prompt is published before its API policy'
    foreach ($mode in @('what-if', 'create')) {
        $global:EcommerceMock.Calls.Clear()
        Invoke-EcommerceCapability -ConfigFile $longIdConfigFile -WhatIfDeployment:($mode -eq 'what-if') | Out-Null
        $deployment = @($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'deployment' -and $_[2] -eq $mode })[0]
        Assert ($deployment[[Array]::IndexOf($deployment, '--name') + 1] -ceq $longIdPlan.DeploymentName) "An 80-character API $mode uses its bounded deployment name"
    }
    $global:EcommerceMock.BlobExists = 'true'
    Assert-Throws { Invoke-EcommerceCapability -ConfigFile $configFile } 'does not match its hash'
    $global:EcommerceMock.MatchingPrompt = $true; $global:EcommerceMock.Calls.Clear()
    Invoke-EcommerceCapability -ConfigFile $configFile | Out-Null
    Assert (@($global:EcommerceMock.Calls | Where-Object { $_[0] -eq 'storage' -and $_[2] -eq 'upload' }).Count -eq 0) 'Matching immutable prompt is verified and reused, never overwritten'
    $global:EcommerceMock.BlobExists = 'false'; $global:EcommerceMock.Collision = $true
    Assert-Throws { Invoke-EcommerceCapability -ConfigFile $configFile } 'occupied'
    $global:EcommerceMock.Collision = $false; $global:EcommerceMock.LogBody = $true
    Assert-Throws { Invoke-EcommerceCapability -ConfigFile $configFile } 'diagnostics record'
    $global:EcommerceMock.LogBody = $false; $global:EcommerceMock.FailDeployment = $true
    Assert-Throws { Invoke-EcommerceCapability -ConfigFile $configFile } 'Azure CLI failed'
    Assert (@($global:EcommerceMock.RuntimeDirectories | Where-Object { Test-Path -LiteralPath $_ }).Count -eq 0) 'This test run cleans its own runtime artifacts after failures without touching concurrent deployments'
    Write-Output "PASS: $script:passed offline assertions; all Azure, identity verification and Foundry responses mocked. No live validation."
}
finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item Function:\az -ErrorAction SilentlyContinue
    Remove-Item Function:\Invoke-RestMethod -ErrorAction SilentlyContinue
    Remove-Variable EcommerceMock -Scope Global -ErrorAction SilentlyContinue
}
