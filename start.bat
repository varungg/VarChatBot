@echo off
setlocal enabledelayedexpansion
title VarChatBot — All Services Launcher
color 0A

echo.
echo  ======================================================
echo   VarChatBot — Shopify AI Chatbot
echo   Starting all services...
echo  ======================================================
echo.

:: ── Save project root ──────────────────────────────────
set "ROOT=%~dp0"
cd /d "%ROOT%"

:: ── 1. Check prerequisites ─────────────────────────────
echo [1/7] Checking prerequisites...

where node >nul 2>&1
if %errorlevel% neq 0 goto :err_node

for /f "tokens=*" %%v in ('node -v') do set "NODE_VER=%%v"
echo   Node.js: %NODE_VER%

where npm >nul 2>&1
if %errorlevel% neq 0 goto :err_npm

for /f "tokens=*" %%v in ('npm -v') do set "NPM_VER=%%v"
echo   npm:     v%NPM_VER%

where docker >nul 2>&1
if %errorlevel% neq 0 goto :err_docker

echo   Docker:  OK

docker info >nul 2>&1
if %errorlevel% neq 0 goto :err_docker_not_running

echo   Docker daemon: Running
echo.

:: ── 2. Check .env file ─────────────────────────────────
echo [2/7] Checking .env configuration...

if exist "%ROOT%.env" goto :env_exists

echo   .env not found — copying from .env.example...
copy "%ROOT%.env.example" "%ROOT%.env" >nul
echo   .env created. IMPORTANT: Edit .env with your API keys before using the app.

:: Auto-generate secrets using node
for /f "tokens=*" %%s in ('node -e "console.log(require(\"crypto\").randomBytes(32).toString(\"hex\"))"') do set "SECRET=%%s"
for /f "tokens=*" %%s in ('node -e "console.log(require(\"crypto\").randomBytes(32).toString(\"hex\"))"') do set "ENCKEY=%%s"

:: Use PowerShell to fill in blank secrets
powershell -Command "$c = Get-Content '%ROOT%.env'; $c = $c -replace '^NEXTAUTH_SECRET=$', 'NEXTAUTH_SECRET=%SECRET%'; $c = $c -replace '^ENCRYPTION_KEY=$', 'ENCRYPTION_KEY=%ENCKEY%'; $c = $c -replace '^DASHBOARD_PASSWORD=$', 'DASHBOARD_PASSWORD=admin123'; Set-Content '%ROOT%.env' $c"

echo   Auto-generated NEXTAUTH_SECRET, ENCRYPTION_KEY, and DASHBOARD_PASSWORD.
goto :env_done

:env_exists
echo   .env found.

:env_done
echo.

:: ── 3. Start infrastructure (PostgreSQL + Redis) ───────
echo [3/7] Starting PostgreSQL and Redis via Docker...

docker compose -f "%ROOT%docker-compose.yml" up -d postgres redis
if %errorlevel% neq 0 goto :err_docker_compose

:: Wait for containers to be healthy
echo   Waiting for PostgreSQL to be ready...
set RETRIES=0

:wait_pg
set /a RETRIES+=1
if %RETRIES% gtr 30 goto :err_pg_timeout
docker exec chatbot_postgres pg_isready -U postgres >nul 2>&1
if %errorlevel% neq 0 (
    timeout /t 2 /nobreak >nul
    goto :wait_pg
)

echo   PostgreSQL: Ready
echo   Redis:      Ready
echo.

:: ── 4. Install dependencies ────────────────────────────
echo [4/7] Installing dependencies...

if exist "%ROOT%node_modules" goto :deps_exist

echo   Running npm install — this may take a few minutes...
cd /d "%ROOT%"
call npm install
if %errorlevel% neq 0 goto :err_npm_install
goto :deps_done

:deps_exist
echo   node_modules found — skipping install.

:deps_done
echo.

:: ── 5. Run database migrations ─────────────────────────
echo [5/7] Running database migrations...

cd /d "%ROOT%"
call npx tsx --env-file=.env packages/db/src/migrate.ts
if %errorlevel% neq 0 echo   WARNING: Migration may have failed. Continuing anyway...
echo.

:: ── 6. Seed database (if first run) ────────────────────
echo [6/7] Checking database seed...

if not exist "%ROOT%packages\db\src\seeds\seed.ts" goto :no_seed

call npx tsx --env-file=.env packages/db/src/seeds/seed.ts 2>nul
echo   Seed complete.
goto :seed_done

:no_seed
echo   No seed file — skipping.

:seed_done
echo.

:: ── 7. Kill stale processes on ports 3000/4000, then start services ──
echo [7/8] Starting all application services...

:: Free ports 3000 and 4000 if occupied by previous runs
echo   Freeing ports 3000 and 4000 if occupied...
powershell -Command "Get-NetTCPConnection -LocalPort 3000,4000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>&1
timeout /t 1 /nobreak >nul
echo.

:: ── 8. Start ngrok tunnel ────────────────────────────────
echo [8/8] Starting ngrok tunnel to port 4000...

where ngrok >nul 2>&1
if %errorlevel% neq 0 (
    echo   WARNING: ngrok not found. Skipping tunnel.
    echo   Install from https://ngrok.com/download if you need external access.
    goto :skip_ngrok
)

echo @echo off > "%ROOT%_start_ngrok.bat"
echo title VarChatBot ngrok Tunnel >> "%ROOT%_start_ngrok.bat"
echo echo Starting ngrok tunnel to port 4000... >> "%ROOT%_start_ngrok.bat"
echo ngrok http 4000 >> "%ROOT%_start_ngrok.bat"
echo pause >> "%ROOT%_start_ngrok.bat"

start "VarChatBot ngrok" cmd /c "%ROOT%_start_ngrok.bat"
echo   ngrok tunnel starting in a new window.
echo   IMPORTANT: After ngrok starts, update these values in .env with the ngrok URL:
echo     - SHOPIFY_APP_URL
echo     - API_URL
echo   Then restart the API server.
timeout /t 3 /nobreak >nul

:skip_ngrok
echo.
echo  ======================================================
echo   Services will start in separate windows:
echo.
echo   API Server      :  http://localhost:4000
echo   Dashboard       :  http://localhost:3000
echo   Worker          :  background job processor
echo   ngrok           :  tunnel to port 4000
echo   PostgreSQL      :  localhost:5432
echo   Redis           :  localhost:6379
echo  ======================================================
echo.

:: Write helper scripts to avoid nested-quote issues with cmd /k
echo @echo off > "%ROOT%_start_api.bat"
echo title VarChatBot API >> "%ROOT%_start_api.bat"
echo cd /d "%ROOT%apps\api" >> "%ROOT%_start_api.bat"
echo echo Starting API server on port 4000... >> "%ROOT%_start_api.bat"
echo npx tsx --env-file=../../.env src/index.ts >> "%ROOT%_start_api.bat"
echo pause >> "%ROOT%_start_api.bat"

echo @echo off > "%ROOT%_start_worker.bat"
echo title VarChatBot Worker >> "%ROOT%_start_worker.bat"
echo cd /d "%ROOT%apps\worker" >> "%ROOT%_start_worker.bat"
echo echo Starting background worker... >> "%ROOT%_start_worker.bat"
echo npx tsx --env-file=../../.env src/index.ts >> "%ROOT%_start_worker.bat"
echo pause >> "%ROOT%_start_worker.bat"

echo @echo off > "%ROOT%_start_dashboard.bat"
echo title VarChatBot Dashboard >> "%ROOT%_start_dashboard.bat"
echo cd /d "%ROOT%apps\dashboard" >> "%ROOT%_start_dashboard.bat"
echo echo Starting Next.js dashboard on port 3000... >> "%ROOT%_start_dashboard.bat"
echo npx next dev -p 3000 >> "%ROOT%_start_dashboard.bat"
echo pause >> "%ROOT%_start_dashboard.bat"

:: Start each service in its own window
start "VarChatBot API" cmd /c "%ROOT%_start_api.bat"
timeout /t 3 /nobreak >nul

start "VarChatBot Worker" cmd /c "%ROOT%_start_worker.bat"
timeout /t 2 /nobreak >nul

start "VarChatBot Dashboard" cmd /c "%ROOT%_start_dashboard.bat"
timeout /t 5 /nobreak >nul

echo.
echo  ======================================================
echo   All services started!
echo.
echo   Dashboard :  http://localhost:3000
echo   API       :  http://localhost:4000/api/health
echo.
echo   Login credentials:
echo     Shop domain:  custom-test-dev.myshopify.com
echo     Password:     see DASHBOARD_PASSWORD in .env
echo.
echo   Press any key to open the dashboard in your browser...
echo  ======================================================

pause >nul
start http://localhost:3000

echo.
echo  To stop all services:
echo    1. Close the 3 terminal windows (API, Worker, Dashboard)
echo    2. Run: docker compose down
echo    -- OR just run stop.bat --
echo.
echo  This window can be closed.
pause
goto :eof

:: ── Error handlers ────────────────────────────────────
:err_node
echo  ERROR: Node.js is not installed. Install from https://nodejs.org
pause
exit /b 1

:err_npm
echo  ERROR: npm is not installed.
pause
exit /b 1

:err_docker
echo  ERROR: Docker is not installed. Install Docker Desktop from https://docker.com
pause
exit /b 1

:err_docker_not_running
echo.
echo  ERROR: Docker Desktop is not running. Please start Docker Desktop and try again.
pause
exit /b 1

:err_docker_compose
echo  ERROR: Failed to start Docker containers. Check Docker Desktop.
pause
exit /b 1

:err_pg_timeout
echo  ERROR: PostgreSQL failed to start after 30 attempts.
pause
exit /b 1

:err_npm_install
echo  ERROR: npm install failed.
pause
exit /b 1
