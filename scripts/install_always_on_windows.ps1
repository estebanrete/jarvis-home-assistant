# Run in PowerShell on Windows to keep J.A.R.V.I.S. PC Agent or Server running on login
param(
  [string]$ServerUrl = "http://127.0.0.1:8787",
  [string]$DeviceToken = "jarvis-local-device-token"
)

$RootDir = Split-Path -Parent $PSScriptRoot
$Python = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $Python) { $Python = (Get-Command py -ErrorAction SilentlyContinue).Source }
if (-not $Python) {
  Write-Error "Python 3 not found. Install Python 3 from https://www.python.org first."
  exit 1
}

$AgentScript = Join-Path $RootDir "pc-agent\jarvis_pc_agent.py"
$Action = New-ScheduledTaskAction -Execute $Python -Argument "`"$AgentScript`" --server `"$ServerUrl`" --token `"$DeviceToken`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName "JARVIS_PC_Agent" -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Start-ScheduledTask -TaskName "JARVIS_PC_Agent"
Write-Host "[J.A.R.V.I.S.] Windows PC Agent installed and started (connects to $ServerUrl)."
