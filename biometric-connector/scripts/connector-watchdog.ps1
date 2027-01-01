$ErrorActionPreference = 'Continue'
$connectorRoot = Split-Path -Parent $PSScriptRoot
Set-Location $connectorRoot

$pidFile = Join-Path $connectorRoot 'connector.pid'
$logFile = Join-Path $connectorRoot 'connector.log'

# Prevent duplicate watchdog instances
if (Test-Path $pidFile) {
  $oldPid = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1) -as [int]
  if ($oldPid -and ($oldPid -ne $PID) -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
    exit 0
  }
}

$PID | Out-File -FilePath $pidFile -Encoding ascii -Force
$env:TZ = 'Asia/Kolkata'

try {
  while ($true) {
    # Rotate log if > 2 MB
    if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 2MB)) {
      $tail = Get-Content $logFile -Tail 400 -ErrorAction SilentlyContinue
      $tail | Set-Content $logFile -Encoding utf8
    }

    $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    [System.IO.File]::AppendAllText($logFile, "[$stamp] Starting biometric-connector daemon (TZ=Asia/Kolkata)...`r`n")

    $nodeEntry = Join-Path $connectorRoot 'src\connector.mjs'
    & cmd.exe /c "node `"$nodeEntry`" >> `"$logFile`" 2>&1"
    $exitCode = $LASTEXITCODE

    $endStamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    [System.IO.File]::AppendAllText($logFile, "[$endStamp] biometric-connector exited (code=$exitCode). Restarting in 5s...`r`n")
    Start-Sleep -Seconds 5
  }
} finally {
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}
