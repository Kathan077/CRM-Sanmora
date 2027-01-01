$scriptsDir = $PSScriptRoot
$connectorRoot = Split-Path -Parent $scriptsDir
$vbsPath = Join-Path $scriptsDir 'start-hidden.vbs'
$taskName = 'SanmoraBiometricConnector'

# 1. Create standard Windows Startup shortcut
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'SanmoraBiometricConnector.lnk'
$wshShell = New-Object -ComObject WScript.Shell
$shortcut = $wshShell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = 'wscript.exe'
$shortcut.Arguments = "//nologo `"$vbsPath`""
$shortcut.WorkingDirectory = $connectorRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'Auto-start Sanmora CRM Office Biometric Connector in background'
$shortcut.Save()

# 2. Register native Windows Scheduled Task (owned by Task Scheduler, survives IDE/terminal exit)
$taskOk = $false
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//nologo `"$vbsPath`"" -WorkingDirectory $connectorRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Days 3650)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName $taskName
  $taskOk = $true
} catch {
  Write-Output "SCHEDULED_TASK_NOTE=$($_.Exception.Message)"
}

Write-Output "STARTUP_SHORTCUT=$shortcutPath"
Write-Output "TASK_SCHEDULER_INSTALLED=$taskOk ($taskName)"
