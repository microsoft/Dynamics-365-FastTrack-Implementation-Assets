<#
.SYNOPSIS
    Applies or removes Microsoft Edge enterprise policies required for the
    Dynamics 365 Contact Center Screen-Lock Presence Guard.

.DESCRIPTION
    Safely appends https://[*.]dynamics.com to:
      1. IdleDetectionAllowedForUrls (Edge >= 145) — eliminates browser permission prompts
      2. SleepingTabsBlockedForUrls (Edge >= 88)  — prevents background tab freeze / SignalR disconnect

    Existing numbered entries managed by IT are preserved.

.PARAMETER DomainPattern
    URL pattern to allowlist. Defaults to 'https://[*.]dynamics.com'.

.PARAMETER Remove
    Removes only the matching DomainPattern entry from both policy keys.
#>
[CmdletBinding()]
param(
    [string]$DomainPattern = "https://[*.]dynamics.com",
    [switch]$Remove
)

$ErrorActionPreference = "Stop"
$edgePolicyRoot = "HKLM:\SOFTWARE\Policies\Microsoft\Edge"
$policyNames = @("IdleDetectionAllowedForUrls", "SleepingTabsBlockedForUrls")

function Set-EdgeUrlListEntry {
    param([string]$KeyPath, [string]$Pattern)
    if (-not (Test-Path $KeyPath)) {
        New-Item -Path $KeyPath -Force | Out-Null
    }
    $props = Get-ItemProperty -Path $KeyPath -ErrorAction SilentlyContinue
    $existingNums = @()
    if ($props) {
        foreach ($p in $props.PSObject.Properties) {
            if ($p.Name -match '^\d+$') {
                if ($p.Value -eq $Pattern) {
                    Write-Host "Already present: $KeyPath\$($p.Name) = $Pattern" -ForegroundColor Green
                    return
                }
                $existingNums += [int]$p.Name
            }
        }
    }
    $nextIndex = if ($existingNums.Count -gt 0) { ($existingNums | Measure-Object -Maximum).Maximum + 1 } else { 1 }
    Set-ItemProperty -Path $KeyPath -Name "$nextIndex" -Value $Pattern -Type String
    Write-Host "Added: $KeyPath\$nextIndex = $Pattern" -ForegroundColor Cyan
}

function Remove-EdgeUrlListEntry {
    param([string]$KeyPath, [string]$Pattern)
    if (-not (Test-Path $KeyPath)) { return }
    $props = Get-ItemProperty -Path $KeyPath -ErrorAction SilentlyContinue
    if (-not $props) { return }
    foreach ($p in $props.PSObject.Properties) {
        if ($p.Name -match '^\d+$' -and $p.Value -eq $Pattern) {
            Remove-ItemProperty -Path $KeyPath -Name $p.Name -Force
            Write-Host "Removed: $KeyPath\$($p.Name)" -ForegroundColor Yellow
        }
    }
}

foreach ($name in $policyNames) {
    $fullPath = Join-Path $edgePolicyRoot $name
    if ($Remove) {
        Remove-EdgeUrlListEntry -KeyPath $fullPath -Pattern $DomainPattern
    } else {
        Set-EdgeUrlListEntry -KeyPath $fullPath -Pattern $DomainPattern
    }
}

Write-Host "`nDone. Open edge://policy and click 'Reload policies' to apply immediately without restarting Edge." -ForegroundColor Green
