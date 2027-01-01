@echo off
title Roblox Client
REM Launches the local client and joins the running server.
REM   launchClient.bat            (auto-detect the signed-in Roblox account)
REM   launchClient.bat SkySkipy   (force a username)
REM It then asks which Place ID to join (leave blank to use the server's current place).
setlocal

if exist "%~dp0Client\ClientDirect.txt" (
    echo This game client talks to the public server. Play with the launcher, or point the client at this PC first:
    echo   node tools\patch-2017-domain.js Client\RobloxPlayerBeta.exe --local
    pause
    exit /b 1
)

if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0detect-roblox-user.ps1"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0detect-roblox-user.ps1" -Username "%~1"
)

echo.
set /p PLACEID="Enter the Place ID to join (blank = server's current place): "

set "JOINURL=http://localhost./game/placelauncher.ashx/"
if not "%PLACEID%"=="" set "JOINURL=http://localhost./game/placelauncher.ashx/?placeid=%PLACEID%"

start "" "%~dp0Client\RobloxPlayerBeta.exe" --play -a "http://localhost./Login/Negotiate.ashx/" -t "Test" -j "%JOINURL%"
endlocal
