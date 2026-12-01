@echo off
rem Portable AI Studio command-line interface (Windows).
rem Usage: studio help
setlocal
set "ROOT=%~dp0"
set "NODE=%ROOT%app\tools\node-win\node.exe"
if not exist "%NODE%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo Node.js was not found. Run windows.bat once to install the bundled runtime. 1>&2
    exit /b 1
  )
  set "NODE=node"
)
"%NODE%" "%ROOT%scripts\cli\studio.cjs" %*
exit /b %ERRORLEVEL%
