@echo off
REM Double-click to run ggLight: installs dependencies if node_modules is
REM missing, then starts the server. Window stays open on error so you can
REM actually read what went wrong.

cd /d "%~dp0"

if not exist "node_modules" (
    echo node_modules not found - running npm install...
    call npm install
    if errorlevel 1 (
        echo.
        echo npm install failed. See above for details.
        pause
        exit /b 1
    )
)

echo Starting ggLight server...
echo Press Ctrl+C to stop, then close this window.
echo.
call npm start

echo.
echo Server stopped.
pause
