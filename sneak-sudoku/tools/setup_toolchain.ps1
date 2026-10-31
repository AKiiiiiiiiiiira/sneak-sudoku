# setup_toolchain.ps1 -- install everything build.bat needs, on a fresh Windows machine.
#
#   1. Visual Studio 2022 Build Tools, workload "Desktop development with C++"
#      (MSVC v143 + Windows SDK). Installed to the exact path build.bat expects:
#      C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools
#   2. Rust (rustup, stable, x86_64-pc-windows-msvc) into %USERPROFILE%\.rustup / .cargo
#      -- again the path build.bat expects.
#
# Both downloads come from the vendors' official URLs; the VS bootstrapper's
# Authenticode signature is checked before it runs. The VS installer asks for
# administrator rights once (UAC prompt). Already-installed parts are skipped,
# so the script is safe to re-run.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File tools\setup_toolchain.ps1
# Log:    %TEMP%\sneak-setup\setup.log
# Kept ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 files as ANSI.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'      # Invoke-WebRequest is ~10x faster without the progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$dir = Join-Path $env:TEMP 'sneak-setup'
New-Item -ItemType Directory -Force $dir | Out-Null
$log = Join-Path $dir 'setup.log'
function Say($m) { $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $m; Write-Host $line; Add-Content -Path $log -Value $line }

Say '==== Sneak Sudoku toolchain setup ===='

# ---------------------------------------------------------------- 1. MSVC
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
if (Test-Path $vcvars) {
  Say 'MSVC Build Tools: already installed, skipping.'
} else {
  $vs = Join-Path $dir 'vs_BuildTools.exe'
  Say 'MSVC: downloading the Visual Studio 2022 Build Tools bootstrapper ...'
  Invoke-WebRequest 'https://aka.ms/vs/17/release/vs_BuildTools.exe' -OutFile $vs -UseBasicParsing
  $sig = Get-AuthenticodeSignature $vs
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw "vs_BuildTools.exe signature check failed: $($sig.Status) / $($sig.SignerCertificate.Subject)"
  }
  Say 'MSVC: signature OK (Microsoft Corporation). Installing - accept the UAC prompt; this takes 10-30 minutes ...'
  $vsArgs = @('--passive', '--wait', '--norestart', '--nocache',
              '--add', 'Microsoft.VisualStudio.Workload.VCTools', '--includeRecommended')
  $p = Start-Process -FilePath $vs -ArgumentList $vsArgs -Wait -PassThru
  # 0 = ok, 3010 = ok but a reboot is recommended
  Say "MSVC: installer exit code $($p.ExitCode)"
  if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010) { throw "Build Tools install failed (exit $($p.ExitCode))" }
  if (-not (Test-Path $vcvars)) { throw "Build Tools finished but vcvars64.bat is missing: $vcvars" }
}

# ---------------------------------------------------------------- 2. Rust
$rustup = Join-Path $env:USERPROFILE '.cargo\bin\rustup.exe'
$tcCargo = Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\cargo.exe'
if (Test-Path $tcCargo) {
  Say 'Rust: already installed, skipping rustup-init.'
} elseif (Test-Path $rustup) {
  # rustup is there but the toolchain is missing or half-downloaded (e.g. the
  # machine was shut down mid-install): just (re)install the toolchain.
  Say 'Rust: rustup found but the stable toolchain is incomplete - reinstalling it ...'
  & $rustup toolchain install stable-x86_64-pc-windows-msvc --profile minimal
  & $rustup default stable-x86_64-pc-windows-msvc
  if (-not (Test-Path $tcCargo)) { throw 'rustup toolchain install did not produce cargo.exe' }
} else {
  $ru = Join-Path $dir 'rustup-init.exe'
  Say 'Rust: downloading rustup-init.exe ...'
  Invoke-WebRequest 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' -OutFile $ru -UseBasicParsing
  Say 'Rust: installing the stable msvc toolchain ...'
  $p = Start-Process -FilePath $ru -ArgumentList @('-y', '--default-toolchain', 'stable',
        '--default-host', 'x86_64-pc-windows-msvc', '--profile', 'minimal') -Wait -PassThru -NoNewWindow
  Say "Rust: rustup-init exit code $($p.ExitCode)"
  if ($p.ExitCode -ne 0) { throw "rustup-init failed (exit $($p.ExitCode))" }
}

# ---------------------------------------------------------------- 3. check
$tc = Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\cargo.exe'
$sdk = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\Lib' -Directory -ErrorAction SilentlyContinue | Select-Object -Last 1
Say ('check: vcvars64.bat    = ' + (Test-Path $vcvars))
Say ('check: Windows SDK     = ' + $(if ($sdk) { $sdk.Name } else { 'MISSING' }))
Say ('check: toolchain cargo = ' + (Test-Path $tc))
if (Test-Path $tc) { Say ('check: ' + (& $tc --version)) }
Say '==== done. Open a NEW terminal so PATH picks up cargo, then run build.bat ===='
