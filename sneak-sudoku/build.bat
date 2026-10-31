@echo off
REM ============================================================
REM  Sneak Sudoku build env bootstrap (Windows)
REM
REM  Two things this file has to get right, both learned the hard way:
REM
REM  1) Encoding. cmd.exe reads .bat using the system ANSI codepage
REM     (GBK on zh-CN). UTF-8 Chinese comments turn into garbage bytes
REM     and break parsing. -> keep this file pure ASCII.
REM  2) Line endings. cmd mis-parses LF-only .bat files inside
REM     parenthesised blocks. -> this file must be CRLF.
REM
REM  Why it exists at all: cl.exe / link.exe / rc.exe are not in PATH on
REM  this machine, so MSVC's vcvars64.bat must be sourced first.
REM
REM  Why delayed expansion (%VAR% -> !VAR!) is enabled below:
REM  the install path contains parentheses: "Program Files (x86)". cmd
REM  scans for block-closing parens at PARSE time, so a %VAR% holding
REM  that path inside an if(...) block terminates the block early and
REM  the leftover text gets executed as a command. !VAR! is substituted
REM  AFTER parsing, so the parens are inert. -> always use !VAR! for any
REM  path inside a (...) block.
REM
REM  Usage:
REM    build.bat            incremental debug build
REM    build.bat release    release build
REM    build.bat clean      clean first, then build
REM    build.bat steam      regenerate ui\index.html, release build, then
REM                         assemble the Steam depot folder dist\steam\content
REM                         (upload it with steamcmd + tools\steam\app_build.vdf)
REM ============================================================
setlocal EnableDelayedExpansion
REM The :parse loop below uses SHIFT, which also shifts %0 - after it %~dp0 no
REM longer points at this folder. Capture the script folder once, up front.
set "ROOT=%~dp0"

REM ---- 1. MSVC toolchain -------------------------------------------------
set "VCVARS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VCVARS%" set "VCVARS=C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VCVARS%" goto :no_vcvars
call "%VCVARS%" >nul 2>&1

REM ---- 2. Windows SDK ----------------------------------------------------
REM vcvars64.bat cannot find the SDK on this machine (the sandbox blocks
REM reg.exe, which vcvars uses to enumerate SDK versions). Result: LIB ends
REM up containing only the MSVC dir and linking dies with
REM   LNK1181: cannot open input file 'kernel32.lib'
REM So wire up the SDK by hand.
set "SDKROOT=C:\Program Files (x86)\Windows Kits\10"
set "SDKVER="
for /d %%d in ("!SDKROOT!\Lib\*") do set "SDKVER=%%~nxd"
if not defined SDKVER goto :no_sdk
set "SDKLIB=!SDKROOT!\Lib\!SDKVER!"
if not exist "!SDKLIB!\um\x64\kernel32.lib" goto :no_sdk

REM Linker searches LIB left to right; SDK first.
set "LIB=!SDKLIB!\um\x64;!SDKLIB!\ucrt\x64;!LIB!"
set "LIBPATH=!LIBPATH!;!SDKLIB!\um\x64"
set "INCLUDE=!SDKROOT!\Include\!SDKVER!\um;!SDKROOT!\Include\!SDKVER!\shared;!SDKROOT!\Include\!SDKVER!\ucrt;!INCLUDE!"

REM ---- 3. cargo ----------------------------------------------------------
REM The rustup proxy silently fails under the sandbox, so call the
REM cargo.exe inside the toolchain directly.
set "TCBIN=%USERPROFILE%\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin"
set "CARGO=%TCBIN%\cargo.exe"
if not exist "%CARGO%" goto :no_cargo

REM Build scripts shell out to "rustc"/"rustdoc". They are NOT on PATH
REM (the rustup proxies are absent from this machine), so they die with
REM "Failed to get rustc version: program not found". Prepend the whole
REM toolchain bin dir so sibling processes resolve too.
set "PATH=%TCBIN%;%PATH%"
set "RUSTC=%TCBIN%\rustc.exe"
set "RUSTDOC=%TCBIN%\rustdoc.exe"

set "PROFILE=debug"
set "DO_CLEAN=0"
set "DO_DIST=0"
set "DO_STEAM=0"
:parse
if "%~1"=="" goto :parsed
if /i "%~1"=="release" set "PROFILE=release"
if /i "%~1"=="clean"   set "DO_CLEAN=1"
if /i "%~1"=="dist"    set "DO_DIST=1"
if /i "%~1"=="steam"   set "PROFILE=release"
if /i "%~1"=="steam"   set "DO_STEAM=1"
shift
goto :parse
:parsed

if "%DO_DIST%"=="1" goto :dist

REM ---- Steam build: make sure the shipped UI is current ------------------
REM The exe embeds ui\index.html at compile time, so a stale index.html would
REM ship stale UI. Python builder first; PowerShell stand-in as fallback.
if not "%DO_STEAM%"=="1" goto :skip_regen
echo [GEN] regenerating ui\index.html for the release build ...
python "!ROOT!tools\build_index.py" >nul 2>&1
if errorlevel 1 powershell -NoProfile -ExecutionPolicy Bypass -File "!ROOT!tools\rebuild_index.ps1" >nul 2>&1
if errorlevel 1 echo [WARN] could not regenerate ui\index.html - using the existing one
:skip_regen

echo [ENV] SDK !SDKVER!  ^|  profile !PROFILE!

pushd "!ROOT!src-tauri"
if "%DO_CLEAN%"=="1" "%CARGO%" clean
REM cargo build has no --debug flag: debug is the default profile.
if "%PROFILE%"=="release" goto :rel
"%CARGO%" build
set "CODE=%ERRORLEVEL%"
goto :done
:rel
"%CARGO%" build --release
set "CODE=%ERRORLEVEL%"
:done
popd

if "%CODE%"=="0" goto :ok
echo [FAIL] build exited with %CODE%
exit /b %CODE%

:ok
echo [OK] build finished (!PROFILE!)
if "%DO_STEAM%"=="1" goto :steampkg
exit /b 0

:steampkg
REM ---- Steam depot folder ------------------------------------------
REM Everything SteamPipe uploads for the Windows depot. steam_appid.txt
REM must NOT be shipped (it is a dev-only file). The WebView2 bootstrapper
REM is optional here: drop MicrosoftEdgeWebview2Setup.exe into tools\steam\
REM and installscript.vdf will run it once on the player's machine.
set "STEAMOUT=!ROOT!dist\steam\content"
if exist "!STEAMOUT!" rmdir /s /q "!STEAMOUT!"
mkdir "!STEAMOUT!"
copy /y "!ROOT!src-tauri\target\release\sneak-sudoku.exe" "!STEAMOUT!\" >nul
if errorlevel 1 goto :steam_fail
copy /y "!ROOT!src-tauri\target\release\steam_api64.dll" "!STEAMOUT!\" >nul
if errorlevel 1 goto :steam_fail
copy /y "!ROOT!tools\steam\installscript.vdf" "!STEAMOUT!\" >nul
if exist "!ROOT!tools\steam\MicrosoftEdgeWebview2Setup.exe" copy /y "!ROOT!tools\steam\MicrosoftEdgeWebview2Setup.exe" "!STEAMOUT!\" >nul
if not exist "!ROOT!tools\steam\MicrosoftEdgeWebview2Setup.exe" echo [WARN] tools\steam\MicrosoftEdgeWebview2Setup.exe missing - WebView2 will not be auto-installed
echo [OK] Steam depot content ready: !STEAMOUT!
exit /b 0

:steam_fail
echo [FAIL] could not assemble the Steam depot (missing sneak-sudoku.exe or steam_api64.dll)
exit /b 1

:dist
REM ---- NSIS installer packaging -----------------------------------
REM 依赖：本机已装 NSIS（makensis.exe）。脚本 tools/nsis/SneakSudoku.nsi
REM 必须带 UTF-8 BOM（含中文），否则 makensis 报 "Bad text encoding"。
set "MAKENSIS=C:\Program Files (x86)\NSIS\makensis.exe"
if not exist "%MAKENSIS%" set "MAKENSIS=C:\Program Files\NSIS\makensis.exe"
if not exist "%MAKENSIS%" goto :no_nsis
echo [ENV] NSIS packaging
"%MAKENSIS%" "!ROOT!tools\nsis\SneakSudoku.nsi"
set "CODE=%ERRORLEVEL%"
goto :done

:no_nsis
echo [ERROR] makensis.exe not found. Install NSIS 3.x first.
exit /b 1

:no_vcvars
echo [ERROR] vcvars64.bat not found. Install MSVC Build Tools first.
exit /b 1
:no_sdk
echo [ERROR] Windows SDK not found or incomplete under "!SDKROOT!".
exit /b 1
:no_cargo
echo [ERROR] cargo not found at %CARGO%
exit /b 1
