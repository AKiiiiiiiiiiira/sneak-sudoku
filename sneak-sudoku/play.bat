@echo off
REM ============================================================
REM  Sneak Sudoku launcher
REM
REM  Pure ASCII + CRLF on purpose (same reason as build.bat):
REM  cmd.exe reads .bat as GBK on zh-CN, and LF-only breaks
REM  parenthesised blocks.
REM
REM  Usage:
REM    play.bat            build if the exe is stale, then launch
REM    play.bat --rebuild  force a rebuild first
REM    play.bat --stop     kill every running instance
REM ============================================================
setlocal EnableDelayedExpansion

set "ROOT=%~dp0"
set "EXE=%ROOT%src-tauri\target\debug\sneak-sudoku.exe"
set "BUILD=%ROOT%build.bat"

REM ---- 0. rebuild ui/index.html only when the template changed --------
REM The visible UI (skins / layout) lives in ui/index.template.html; this
REM re-inlines the puzzle set so a stale index.html can never ship.
REM The template is split: ui\parts\* are inlined into it at build time, so the
REM newest timestamp among the template AND its parts decides whether to rebuild.
set "TT=0"
for %%a in ("%ROOT%ui\index.template.html" "%ROOT%ui\parts\*") do if "%%~ta" GTR "!TT!" set "TT=%%~ta"
for %%i in ("%ROOT%ui\index.html") do set "TI=%%~ti"
if not defined TI set "TI=0"
if "%TT%" GTR "%TI%" call :regen_index
goto :after_regen

:regen_index
set "PY=%USERPROFILE%\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" "%ROOT%tools\build_index.py" >nul 2>&1
if not errorlevel 1 goto :regen_ok
REM No Python? Fall back to the PowerShell stand-in (re-uses the inlined puzzles).
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tools\rebuild_index.ps1" >nul 2>&1
if not errorlevel 1 goto :regen_ok
echo [WARN] build_index.py failed - using existing index.html
goto :after_regen

:regen_ok
echo [GEN] ui/index.html regenerated from template
goto :after_regen

:after_regen

REM ---- 1. handle the flag forms ---------------------------------------
if /i "%~1"=="--stop" goto :stop
if /i "%~1"=="--rebuild" goto :rebuild

REM ---- 2. one instance only -------------------------------------------
REM  A second copy would fight the first one over the tray icon.
REM  NOTE: do NOT use wmic here -- it has been removed from recent
REM  Windows 11 builds (verified: "wmic=MISSING" on this machine).
REM  tasklist still ships and is the right replacement.
set "EXISTING="
for /f "tokens=2 delims= " %%p in ('tasklist /FI "IMAGENAME eq sneak-sudoku.exe" /NH 2^>nul ^| findstr /I "sneak-sudoku.exe"') do set "EXISTING=%%p"
if defined EXISTING (
  echo [SKIP] sneak-sudoku is already running - pid !EXISTING!
  echo        Right-click the tray icon to hide / show it.
  exit /b 0
)

REM ---- 3. build when the exe is missing or older than the sources -----
REM  Debug builds print panic messages on stderr, so a stale exe is the
REM  usual reason an "already fixed" bug still reproduces. Compare
REM  timestamps instead of always building: cargo takes ~25s.
if not exist "%EXE%" goto :rebuild
for %%e in ("%EXE%") do set "EE=%%~tF"
for %%f in ("%ROOT%src-tauri\src\*.rs" "%ROOT%ui\index.html") do (
  if "%%~tF" GTR "%EE%" goto :rebuild
)
goto :launch

:rebuild
echo [BUILD] building debug exe ...
call "%BUILD%"
if errorlevel 1 (
  echo [FAIL] build failed - see the messages above.
  exit /b 1
)

:launch
echo [RUN] !EXE!
start "" "%EXE%"
echo [OK] launched.
echo      - The board may be parked against a screen edge; move the
echo        mouse to the label strip to bring it back.
echo      - Right-click the board for the menu.
echo      - Press the boss key to hide it in a hurry.
exit /b 0

:stop
for /f "tokens=2 delims= " %%p in ('tasklist /FI "IMAGENAME eq sneak-sudoku.exe" /NH 2^>nul ^| findstr /I "sneak-sudoku.exe"') do (
  echo [STOP] killing pid %%p
  taskkill /PID %%p /F >nul 2>&1
)
exit /b 0
