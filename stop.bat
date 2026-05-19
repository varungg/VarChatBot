@echo off
setlocal enabledelayedexpansion
title VarChatBot — Stop All Services
color 0C

echo.
echo  ======================================================
echo   VarChatBot — Stopping all services...
echo  ======================================================
echo.

set "ROOT=%~dp0"

:: Kill processes on ports 3000 and 4000
echo  Stopping processes on ports 3000 and 4000...
powershell -Command "Get-NetTCPConnection -LocalPort 3000,4000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"

:: Close any VarChatBot terminal windows
echo  Closing VarChatBot terminal windows...
taskkill /f /fi "WINDOWTITLE eq VarChatBot*" >nul 2>&1

:: Stop Docker containers
echo  Stopping Docker containers...
cd /d "%ROOT%"
docker compose -f docker-compose.yml down

:: Kill ngrok if running
echo  Stopping ngrok...
taskkill /f /im ngrok.exe >nul 2>&1

:: Clean up temp start scripts
if exist "%ROOT%_start_api.bat" del "%ROOT%_start_api.bat"
if exist "%ROOT%_start_worker.bat" del "%ROOT%_start_worker.bat"
if exist "%ROOT%_start_dashboard.bat" del "%ROOT%_start_dashboard.bat"
if exist "%ROOT%_start_ngrok.bat" del "%ROOT%_start_ngrok.bat"

echo.
echo  All services stopped.
echo.
pause
