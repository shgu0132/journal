<#
.SYNOPSIS
  Start the journal server automatically when you sign in to Windows.

.EXAMPLE
  .\register-startup.ps1 -VaultDir "$env:USERPROFILE\OneDrive\Journal" -TailscaleUsers "you@example.com"

  Registers a scheduled task "Journal server" for the current user that runs
  at sign-in, listening on 127.0.0.1 only. Publish it to your tailnet once with:
    tailscale serve --bg --https=443 http://127.0.0.1:8787

  Remove it with: Unregister-ScheduledTask -TaskName "Journal server"
#>
param(
  [Parameter(Mandatory)] [string] $VaultDir,
  [Parameter(Mandatory)] [string] $TailscaleUsers,
  [int] $Port = 8787
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path (Join-Path $VaultDir "vault.json"))) {
  throw "No vault.json in $VaultDir. Create the journal in the desktop app first."
}
$serverDir = Resolve-Path (Join-Path $PSScriptRoot "..")
$node = (Get-Command node).Source
$logDir = Join-Path $env:LOCALAPPDATA "Journal"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "server.log"

# The task runs a tiny PowerShell line that sets the settings and starts Node.
$command = "`$env:JOURNAL_VAULT_DIR='$VaultDir'; `$env:JOURNAL_TAILSCALE_USERS='$TailscaleUsers'; `$env:JOURNAL_PORT='$Port'; " +
           "Set-Location '$serverDir'; & '$node' src/main.ts *>> '$log'"

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -Command `"$command`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName "Journal server" -Action $action -Trigger $trigger -Settings $settings -Description "Journal vault server for Tailscale" -Force | Out-Null
Start-ScheduledTask -TaskName "Journal server"
Write-Host "Registered and started. Log: $log"
Write-Host "Next (once): tailscale serve --bg --https=443 http://127.0.0.1:$Port"
