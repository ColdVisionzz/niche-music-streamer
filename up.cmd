@echo off
rem Boot the stack with a music folder (Windows, cmd or PowerShell):
rem   up.cmd C:\path\to\music [extra docker compose up flags]
rem Runs: docker compose up -d --build, with MUSIC_DIR set to that folder.
setlocal

if "%~1"=="" goto usage
if not exist "%~1\" goto usage

rem Absolute path without a trailing backslash, so relative paths work from any directory.
for %%I in ("%~f1\.") do set "MUSIC_DIR=%%~fI"

set "EXTRA="
:collect
shift
if "%~1"=="" goto run
set EXTRA=%EXTRA% %1
goto collect

:run
cd /d "%~dp0"
docker compose up -d --build%EXTRA%
exit /b %ERRORLEVEL%

:usage
echo usage: %~nx0 C:\path\to\music  (the folder must exist) 1>&2
exit /b 1
