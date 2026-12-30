@echo off
setlocal
cd /d "%~dp0"
title AI Foam Cut - Build-Tool
set PY=.venv\Scripts\python.exe
if exist %PY% goto :build

echo  Keine venv gefunden - wird erstellt ...
where py >nul 2>&1
if %errorlevel%==0 (set BOOT=py -3) else (set BOOT=python)
%BOOT% -m venv .venv
  if %errorlevel% neq 0 (
    echo  *** VENV ERSTELLEN FEHLGESCHLAGEN ***
    pause
    exit /b 1
  )

:build
echo.
echo %PY% build_tool.py %*
%PY% build_tool.py %*
if %errorlevel% neq 0 pause
