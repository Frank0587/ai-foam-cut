@echo off
setlocal
cd /d "%~dp0"
title AI Foam Cut - EXE bauen
echo.
echo  ==============================================
echo   AI Foam Cut - EXE bauen
echo  ==============================================
echo.
echo  Alle .js-Dateien + HTML werden automatisch eingebuendelt.
echo  Versionsnummer leer lassen = naechste Nummer automatisch.
echo.
set /p VER="Versionsnummer (z.B. 1.25) oder Enter: "
echo.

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
echo %PY% build_exe.py %VER%
%PY% build_exe.py %VER%

set RC=%errorlevel%
echo.
if %RC% neq 0 (
  echo  *** BUILD FEHLGESCHLAGEN - siehe Meldungen oben ***
) else (
  echo  Die exe liegt im Ordner dist\
  explorer dist
)
echo.
pause