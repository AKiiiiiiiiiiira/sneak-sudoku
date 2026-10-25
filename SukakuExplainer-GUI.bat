@echo off
REM 启动 Sudoku Explainer 图形界面 (Java Swing)
REM 官方 SE 完整功能: 分步提示、技巧解释、难度评级、谜题生成
setlocal
set "JAVA=%~dp0vendor\jre\bin\javaw.exe"
set "JAR=%~dp0vendor\SukakuExplainer.jar"

if not exist "%JAVA%" (
  echo 未找到 JRE: %JAVA%
  pause
  exit /b 1
)

start "" "%JAVA%" -Xmx1024m -jar "%JAR%"
endlocal
