@echo off
REM Double-click to run ggLight: installs/updates dependencies, then starts
REM the server. Window stays open on error so you can actually read what
REM went wrong.

cd /d "%~dp0"

REM Run npm install every launch so packages added by a pulled update get
REM installed. It's quick when nothing changed. If it fails (e.g. no
REM internet) but packages are already installed, start anyway.
echo Checking dependencies...
call npm install --no-audit --no-fund --loglevel=error
if errorlevel 1 (
    if not exist "node_modules" (
        echo.
        echo npm install failed. See above for details.
        pause
        exit /b 1
    )
    echo.
    echo npm install failed - starting with the packages already installed.
)

echo Starting ggLight server...
echo Press Ctrl+C to stop, then close this window.
echo.
call npm start

echo.
echo Server stopped.
pause
