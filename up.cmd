@echo off
rem Boot the stack with a music folder, then print how to reach it (Windows, cmd or PowerShell):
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
findstr /r /c:"^ND_PASSWORDENCRYPTIONKEY=.." .env >nul 2>&1 || goto nokey
rem Create the bind-mount folder first, as up.sh does.
if not exist data\navidrome\cache\images mkdir data\navidrome\cache\images
rem Shown on the admin tab. The frontend's build context has no .git, so it comes in as a build arg.
set "GIT_COMMIT=unknown"
for /f %%c in ('git rev-parse --short HEAD 2^>nul') do set "GIT_COMMIT=%%c"
docker compose up -d --build%EXTRA%
if errorlevel 1 exit /b 1

rem LAN address: the interface column of the active default route (language-independent).
set "LAN_IP="
for /f "tokens=4" %%a in ('route print -4 0.0.0.0 ^| findstr /r /c:"^ *0\.0\.0\.0  *0\.0\.0\.0 "') do if not defined LAN_IP set "LAN_IP=%%a"

docker compose exec -T -e MUSIC_DIR="%MUSIC_DIR%" -e LAN_IP=%LAN_IP% navidrome sh -s < scripts\status-library.sh

set "STOP_PUBLIC="
docker compose config --services | findstr /b /c:"tailscale" >nul
if errorlevel 1 (
  echo.
  echo   Remote access  off. Add COMPOSE_PROFILES=tailscale to .env to reach it from any network.
) else (
  set "STOP_PUBLIC=1"
  docker compose exec -T tailscale sh -s < scripts\status-remote.sh || echo   Remote access  Tailscale container is not running. See: docker compose logs tailscale
)

echo.
echo   Stop everything        docker compose down
if defined STOP_PUBLIC echo   Stop public access     docker compose stop tailscale
echo   Follow the logs        docker compose logs -f
echo   (run these in %CD%)
echo.
exit /b 0

:nokey
echo Missing .env or ND_PASSWORDENCRYPTIONKEY. Copy .env.example to .env and set the key 1>&2
echo to a long random string. Keep it: changing it later breaks logins. 1>&2
exit /b 1

:usage
echo usage: %~nx0 C:\path\to\music  (the folder must exist) 1>&2
exit /b 1
