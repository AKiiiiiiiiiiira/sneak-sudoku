; ============================================================
;  Sneak Sudoku - NSIS installer (Windows x64)
;
;  Usage:
;    makensis SneakSudoku.nsi
;  Output: <project>\dist\SneakSudoku-0.1.0-setup-x64.exe
;
;  Installs the self-contained release exe to
;  %LOCALAPPDATA%\Sneak Sudoku (no UAC), drops a Start Menu
;  shortcut, and quietly ensures the WebView2 runtime is present
;  (downloads the evergreen bootstrapper on first run if missing).
;
;  NOTE: version is kept in sync with src-tauri/tauri.conf.json
;  (currently 0.1.0). Bump both together.
; ============================================================

!include "MUI2.nsh"

; ---- product identity ----
!define APPNAME    "Sneak Sudoku"
!define APPVERSION "0.1.0"
!define PUBLISHER  "Sneak Sudoku"
!define EXE        "sneak-sudoku.exe"

; ---- source / output (absolute, this build machine) ----
!define SRC_EXE "C:\Users\AKira\WorkBuddy\Sneak Sudoku\sneak-sudoku\src-tauri\target\release\sneak-sudoku.exe"
!define ICON    "C:\Users\AKira\WorkBuddy\Sneak Sudoku\sneak-sudoku\src-tauri\icons\icon.ico"
!define OUTDIR  "C:\Users\AKira\WorkBuddy\Sneak Sudoku\sneak-sudoku\dist"
!define OUTFILE "SneakSudoku-0.1.0-setup-x64.exe"

; ---- general ----
Name "${APPNAME}"
OutFile "${OUTDIR}\${OUTFILE}"
InstallDir "$LOCALAPPDATA\${APPNAME}"
InstallDirRegKey HKCU "Software\${APPNAME}" "InstallDir"
RequestExecutionLevel user          ; per-user, no UAC prompt
SetCompressor /SOLID lzma

; ---- version info (shows in file properties / stores) ----
VIProductVersion "${APPVERSION}.0"
VIAddVersionKey "ProductName"    "${APPNAME}"
VIAddVersionKey "ProductVersion" "${APPVERSION}"
VIAddVersionKey "CompanyName"    "${PUBLISHER}"
VIAddVersionKey "FileVersion"    "${APPVERSION}.0"
VIAddVersionKey "FileDescription" "${APPNAME} installer"
VIAddVersionKey "LegalCopyright"  "(c) ${PUBLISHER}"

; ---- MUI pages ----
!define MUI_ABORTWARNING
!define MUI_ICON       "${ICON}"
!define MUI_UNICON     "${ICON}"
!define MUI_WELCOMEPAGE_TEXT "$(^Name) 是一个常驻系统托盘的隐藏式数独。$\r$\n$\r$\n点击安装即可开始游玩（需要 Microsoft WebView2 运行时，缺失时会自动下载）。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "安装完成后启动 ${APPNAME}"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApp
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

; ---- languages ----
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

; ============================================================
;  WebView2 presence check (Microsoft Edge WebView2 Runtime)
;  Client GUID: {F3017226-FE2A-4295-8BDF-FFE1B4924DC8}
; ============================================================
Function CheckWebView2
  ClearErrors
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-FFE1B4924DC8}" "pv"
  IfErrors 0 wv_ok
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-FFE1B4924DC8}" "pv"
  IfErrors 0 wv_ok

  ; missing -> ask, then try to download the evergreen bootstrapper
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION \
    "${APPNAME} 需要 Microsoft WebView2 运行时才能运行。$\n$\n点击「确定」将自动下载并静默安装（需要联网）；$\n点击「取消」可稍后手动安装。" \
    IDOK wv_download
  Goto wv_done

  wv_download:
    NSISdl::download "https://go.microsoft.com/fwlink/p/?LinkId=2086861" "$TEMP\wv2setup.exe"
    Pop $1
    StrCmp $1 "success" 0 wv_done
    ExecWait '"$TEMP\wv2setup.exe" /silent /install'
    Delete "$TEMP\wv2setup.exe"
  wv_done:
  wv_ok:
FunctionEnd

Function LaunchApp
  ExecShell "" "$INSTDIR\${EXE}"
FunctionEnd

; ============================================================
;  Install
; ============================================================
Section "Sneak Sudoku (必选)" SecMain
  SectionIn RO
  Call CheckWebView2

  SetOutPath "$INSTDIR"
  File "${SRC_EXE}"
  File "${ICON}"

  ; Start Menu shortcut (current user)
  SetShellVarContext current
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${ICON}"

  ; remember install dir
  WriteRegStr HKCU "Software\${APPNAME}" "InstallDir" "$INSTDIR"

  ; uninstall info
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" \
    "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" \
    "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" \
    "DisplayIcon" "$INSTDIR\${ICON}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" \
    "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}" \
    "DisplayVersion" "${APPVERSION}"
  WriteUninstaller "$INSTDIR\uninstall.exe"
SectionEnd

; ============================================================
;  Optional: run on startup (writes HKCU Run key)
; ============================================================
Section "开机自动启动 (可选)" SecAuto
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" \
    "${APPNAME}" '"$INSTDIR\${EXE}"'
SectionEnd

LangString DESC_SecMain ${LANG_SIMPCHINESE} "安装 ${APPNAME} 主程序（必选）。"
LangString DESC_SecMain ${LANG_ENGLISH}      "Install the ${APPNAME} main program (required)."
LangString DESC_SecAuto ${LANG_SIMPCHINESE}  "登录 Windows 后自动在托盘启动 ${APPNAME}。"
LangString DESC_SecAuto ${LANG_ENGLISH}      "Launch ${APPNAME} from the tray after login."

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "$(DESC_SecMain)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAuto} "$(DESC_SecAuto)"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ============================================================
;  Uninstall
; ============================================================
Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk"
  RMDir  "$SMPROGRAMS\${APPNAME}"

  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\${ICON}"
  Delete "$INSTDIR\uninstall.exe"
  RMDir  "$INSTDIR"

  DeleteRegKey HKCU "Software\${APPNAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APPNAME}"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPNAME}"
SectionEnd
