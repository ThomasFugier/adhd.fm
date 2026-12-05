@echo off
setlocal
cd /d "%~dp0" || goto :failed
title ADHD.FM

set "ADHDFM_URL=http://127.0.0.1:3000"
where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo Node.js and npm are required to start ADHD.FM.
    goto :failed
)

call :app_ready
if not errorlevel 1 (
    start "" "%ADHDFM_URL%"
    exit /b 0
)

if not exist "node_modules\next\dist\bin\next" (
    echo Installing ADHD.FM dependencies...
    call npm.cmd ci --cache .npm-cache
    if errorlevel 1 goto :failed
)

echo Starting ADHD.FM at %ADHDFM_URL%
echo Keep this window open while you listen. Press Ctrl+C to stop.
start "" /b powershell.exe -NoProfile -Command "$ProgressPreference = 'SilentlyContinue'; $deadline = [DateTime]::UtcNow.AddSeconds(90); do { try { if ((Invoke-WebRequest -Uri $env:ADHDFM_URL -UseBasicParsing -TimeoutSec 2).Content -like '*<title>ADHD.FM*') { Start-Process $env:ADHDFM_URL; exit } } catch {}; Start-Sleep -Seconds 1 } while ([DateTime]::UtcNow -lt $deadline)"
call npm.cmd run dev -- --hostname 127.0.0.1 --port 3000
if not errorlevel 1 exit /b 0
call :app_ready
if not errorlevel 1 exit /b 0
goto :failed

:app_ready
powershell.exe -NoProfile -Command "$ProgressPreference = 'SilentlyContinue'; try { if ((Invoke-WebRequest -Uri $env:ADHDFM_URL -UseBasicParsing -TimeoutSec 2).Content -like '*<title>ADHD.FM*') { exit 0 } } catch {}; exit 1"
exit /b %errorlevel%

:failed
echo ADHD.FM could not start.
pause
exit /b 1
