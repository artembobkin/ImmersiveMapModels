@echo off
rem The generator's command on Windows. Runs with the computer's own Node when
rem it is new enough; otherwise Node is downloaded once into .immersive here,
rem checked, and nothing is installed.
setlocal DisableDelayedExpansion
set "VERSION="
for /f "usebackq" %%v in ("%~dp0bin\node.txt") do if not defined VERSION set "VERSION=%%v"
set "NODE=%~dp0.immersive\node-%VERSION%\node.exe"
if exist "%NODE%" goto run
node.exe "%~dp0bin\enough.cjs" >nul 2>nul && set "NODE=node.exe" && goto run
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0bin\get-node.ps1" || exit /b 1
:run
"%NODE%" "%~dp0bin\immersive.mjs" %*
exit /b %ERRORLEVEL%
