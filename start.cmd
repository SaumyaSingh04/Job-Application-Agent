@echo off
rem Starts Job Agent on this computer and opens it in the browser.
cd /d "%~dp0"
title Job Agent
call :up 3000 && goto open
if not exist "apps\web\.next\BUILD_ID" call npm run build || goto failed

call :up 55432 || start "Job Agent - database" /min cmd /k npm run services
echo Starting the database...
call :wait 55432 || goto failed
call :wait 56379 || goto failed
call npm run db:deploy || goto failed

echo Starting the app...
call :up 4000 || start "Job Agent - api" /min cmd /k "npm run start -w @job-agent/api > .data\api.log 2>&1"
start "Job Agent - worker" /min cmd /k npm run start -w @job-agent/worker
start "Job Agent - web" /min cmd /k npm run start -w @job-agent/web
call :wait 4000 || goto failed
call :wait 3000 || goto failed

:open
start "" http://localhost:3000
echo Job Agent is running at http://localhost:3000
echo To stop it, close the four "Job Agent" windows in the taskbar.
timeout /t 8 >nul 2>nul
exit /b 0

:failed
echo Job Agent could not start. Look at the "Job Agent" windows in the taskbar for the error.
pause
exit /b 1

:up
netstat -ano | findstr /r /c:":%1 .*LISTENING" >nul
exit /b

:wait
for /l %%i in (1,1,90) do (
  call :up %1 && exit /b 0
  ping -n 2 127.0.0.1 >nul
)
exit /b 1
