$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'SanmoraBiometricConnector.lnk'
$connectorRoot = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $connectorRoot 'connector.pid'

& schtasks.exe /End /TN 'SanmoraBiometricConnector' 2>$null | Out-Null
& schtasks.exe /Delete /F /TN 'SanmoraBiometricConnector' 2>$null | Out-Null

if (Test-Path $shortcutPath) {
  Remove-Item $shortcutPath -Force -ErrorAction SilentlyContinue
  Write-Output "REMOVED_SHORTCUT=$shortcutPath"
}

if (Test-Path $pidFile) {
  $watchPid = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1) -as [int]
  if ($watchPid) {
    Stop-Process -Id $watchPid -Force -ErrorAction SilentlyContinue
  }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%connector.mjs%'" -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Write-Output 'BIOMETRIC_CONNECTOR_AUTOSTART_STOPPED'
