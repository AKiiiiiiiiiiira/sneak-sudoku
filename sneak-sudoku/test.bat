@echo off
REM  Run: test.bat            -> cargo test (all)
REM        test.bat --lib i18n -> only the i18n unit tests
REM  Same MSVC/SDK bootstrap as build.bat; see build.bat header for why.
setlocal EnableDelayedExpansion
set "VCVARS=C:/Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VCVARS%" set "VCVARS=C:/Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
call "%VCVARS%" >nul 2>&1
set "SDKROOT=C:/Program Files (x86)\Windows Kits\10"
set "SDKVER="
for /d %%d in ("!SDKROOT!\Lib\*") do set "SDKVER=%%~nxd"
set "SDKLIB=!SDKROOT!\Lib\!SDKVER!"
set "LIB=!SDKLIB!\um\x64;!SDKLIB!\ucrt\x64;!LIB!"
set "LIBPATH=!LIBPATH!;!SDKLIB!\um\x64"
set "INCLUDE=!SDKROOT!\Include\!SDKVER!\um;!SDKROOT!\Include\!SDKVER!\shared;!SDKROOT!\Include\!SDKVER!\ucrt;!INCLUDE!"
set "TCBIN=%USERPROFILE%\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin"
set "PATH=%TCBIN%;%PATH%"
set "RUSTC=%TCBIN%\rustc.exe"
set "RUSTDOC=%TCBIN%\rustdoc.exe"
echo [ENV] SDK !SDKVER!
pushd "%~dp0src-tauri"
"%TCBIN%\cargo.exe" test %*
set "CODE=%ERRORLEVEL%"
popd
echo [EXIT] %CODE%
exit /b %CODE%
