$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$port = 3000
$listen = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listen) {
  $currentPage = Invoke-WebRequest "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 3
  if ($currentPage.Content -notmatch 'Navegador Agente') {
    throw "El servicio del puerto $port no es Navegador Agente; no se detuvo."
  }
  $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $($listen.OwningProcess)"
  if (-not $processInfo -or $processInfo.Name -ne 'node.exe' -or $processInfo.CommandLine -notmatch 'server[.]mjs') {
    throw "El puerto $port pertenece a otro proceso; no se detuvo."
  }
  Stop-Process -Id $listen.OwningProcess -ErrorAction Stop
  Start-Sleep -Milliseconds 700
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$arguments = if (Test-Path -LiteralPath (Join-Path $projectRoot '.env')) { @('--env-file=.env', 'server.mjs') } else { @('server.mjs') }
Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $projectRoot -WindowStyle Hidden
for ($attempt = 0; $attempt -lt 40; $attempt++) {
  Start-Sleep -Milliseconds 500
  try {
    $response = Invoke-WebRequest "http://127.0.0.1:$port/healthz" -UseBasicParsing -TimeoutSec 2
    if ($response.StatusCode -eq 200) {
      Start-Process "http://127.0.0.1:$port/"
      Write-Host "Navegador Agente actualizado: http://127.0.0.1:$port/"
      exit 0
    }
  } catch { }
}
throw "El servidor no respondió en http://127.0.0.1:$port/. Revisa Node y Chrome."
