@echo off
REM Sudoku Explainer CLI - 双击或在命令行使用
REM 用法: se.bat <81字符盘面>   或   se.bat --doctor
setlocal
set "PY=C:\Users\AKira\.workbuddy\binaries\python\versions\3.13.12\python.exe"
set "HERE=%~dp0"

if "%~1"=="" (
  echo.
  echo   Sudoku Explainer - 命令行难度评级
  echo  ============================================
  echo.
  echo   用法:
  echo     se.bat "530070000600195000098000060..."   评级单个盘面
  echo     se.bat --full "盘面"                       含 ED/EP/耗时
  echo     se.bat --json "盘面"                      JSON 输出
  echo     se.bat --file puzzle.txt                  批量读文件
  echo     se.bat --stdin                           从管道批量读取
  echo     se.bat --doctor                          环境自检
  echo.
  echo   盘面为 81 个字符, 0 或 . 表示空格。
  echo.
  set /p P="请粘贴盘面后回车: "
  if "%P%"=="" goto :eof
  "%PY%" "%HERE%se.py" "%P%"
  goto :eof
)

"%PY%" "%HERE%se.py" %*
endlocal
