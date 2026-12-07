@echo off
setlocal
cd /d "%~dp0"
title Navegador Agente

where node >nul 2>nul || goto :node_required
node -e "if (+process.versions.node.split('.')[0] < 22) process.exit(1)" || goto :node_required

if not exist "node_modules\playwright\package.json" (
  echo Instalando dependencias de Node...
  call npm ci --ignore-scripts
  if errorlevel 1 goto :failure
)

rem Comprueba que hay un Chrome o el Chromium de Playwright disponible.
set "CHROME_FOUND="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME_FOUND=1"
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME_FOUND=1"
if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "CHROME_FOUND=1"
if defined CHROME_FOUND goto :chrome_ok

echo No se encontró Google Chrome. Comprobando Chromium de Playwright...
set "PW_CHROMIUM="
for /d %%D in ("%LOCALAPPDATA%\ms-playwright\chromium*") do set "PW_CHROMIUM=1"
if defined PW_CHROMIUM goto :chrome_ok
echo Instalando Chromium para Playwright (puede tardar unos minutos)...
call node node_modules\playwright\cli.js install chromium
if errorlevel 1 goto :failure

:chrome_ok
if not defined CHROME_FOUND set "CHROME_CHANNEL=chromium"
if not defined CHROME_CHANNEL set "CHROME_CHANNEL=chrome"
if not defined HOST set "HOST=127.0.0.1"
if not defined PORT set "PORT=3000"
if not defined DATA_DIR set "DATA_DIR=%CD%\data"
if not defined HEADLESS set "HEADLESS=1"
if not defined ALLOW_EXTERNAL_BROWSING set "ALLOW_EXTERNAL_BROWSING=1"

powershell -NoProfile -Command "try { $null=Invoke-WebRequest 'http://127.0.0.1:%PORT%/healthz' -UseBasicParsing -TimeoutSec 1; exit 0 } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 (
  echo Ya hay un servidor en el puerto %PORT%. Cierra la instancia anterior y vuelve a abrir este archivo.
  goto :failure
)

echo.
echo   Navegador Agente · modo real · http://%HOST%:%PORT%/
echo   Mantén esta ventana abierta. Pulsa Ctrl+C para detener.
echo.
start "" /b powershell -NoProfile -Command "for($i=0;$i -lt 60;$i++){ try { $r=Invoke-WebRequest 'http://127.0.0.1:%PORT%/healthz' -UseBasicParsing -TimeoutSec 1; if($r.StatusCode -eq 200){ Start-Process 'http://127.0.0.1:%PORT%/'; exit } }catch {}; Start-Sleep -Milliseconds 300 }"

if exist ".env" (
  node --env-file=.env server.mjs
) else (
  node server.mjs
)
goto :failure

:node_required
echo Instala Node.js 22 o superior desde https://nodejs.org y abre de nuevo este archivo.
:failure
echo.
pause
