#requires -Version 7.2
<#
.SYNOPSIS
Adds the optional e-commerce chat API to an EXISTING Commerce Assistant backend.

.DESCRIPTION
Add-on only. It reads the shared resources named in your config file, publishes the
shopper prompt as a new content-addressed blob, and deploys one new APIM API
(commerce-assistant-ecommerce) in Incremental mode under its own deployment name.

It never runs the original foundation template (..\..\AzureResources\azuredeploy.json),
never creates Azure resources, assigns roles or signs in, and never changes the POS API.

.EXAMPLE
.\deploy.ps1 -ConfigFile ".\ecommerce.local.json" -PlanOnly          # offline, no Azure calls
.\deploy.ps1 -ConfigFile ".\ecommerce.local.json" -WhatIfDeployment  # Azure reads + ARM what-if
.\deploy.ps1 -ConfigFile ".\ecommerce.local.json"                    # deploy the add-on
#>
[CmdletBinding()]
param(
    [string]$ConfigFile,

    [AllowEmptyCollection()]
    [string[]]$StorefrontOrigins,

    [switch]$PlanOnly,

    [switch]$WhatIfDeployment
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($ConfigFile)) {
    throw 'ConfigFile is required. Copy ecommerce.config.example.json to ecommerce.local.json, fill it in, then run .\deploy.ps1 -ConfigFile ".\ecommerce.local.json".'
}

. (Join-Path $PSScriptRoot 'Deploy-EcommerceCapability.ps1')

$ecommerceArguments = @{
    ConfigFile = $ConfigFile; PlanOnly = $PlanOnly; WhatIfDeployment = $WhatIfDeployment
}
if ($PSBoundParameters.ContainsKey('StorefrontOrigins')) {
    $ecommerceArguments.StorefrontOrigins = $StorefrontOrigins
}
Invoke-EcommerceCapability @ecommerceArguments
