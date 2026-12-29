@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "CHDMAN="
if exist "%~dp0chdman.exe" (
  set "CHDMAN=%~dp0chdman.exe"
) else (
  where chdman >nul 2>nul
  if !errorlevel!==0 set "CHDMAN=chdman"
)

if "%CHDMAN%"=="" (
  echo [CHYBA] chdman.exe nebyl nalezen.
  echo.
  echo Postup:
  echo 1. Stahni oficialni MAME balicek (obsahuje chdman.exe) z https://www.mamedev.org/release.html
  echo 2. Zkopiruj chdman.exe do teto slozky: %~dp0
  echo 3. Spust znovu convert_to_chd.bat
  echo.
  echo Prevod .BIN/.CUE na .CHD zmensi PS1 hry zhruba na polovinu
  echo a vyrazne snizi spotrebu RAM na chytrych TV.
  echo.
  pause
  exit /b 1
)

if not exist "%~dp0games" (
  echo Slozka games\ neexistuje.
  pause
  exit /b 1
)

echo Hledam soubory .cue ve slozce games\...
set /a COUNT=0
for %%F in ("%~dp0games\*.cue") do (
  set "OUT=%~dp0games\%%~nF.chd"
  if exist "!OUT!" (
    echo [PRESKOCENO] %%~nF.chd jiz existuje.
  ) else (
    echo [PREVADIM] %%~nxF -> %%~nF.chd
    "%CHDMAN%" createcd -i "%%~fF" -o "!OUT!"
    if !errorlevel!==0 (
      set /a COUNT+=1
      echo [OK] Vytvoreno: %%~nF.chd
    ) else (
      echo [CHYBA] Prevod %%~nxF selhal.
    )
  )
)

echo.
echo Hotovo! Prevedeno her: %COUNT%
echo Puvodni .bin/.cue soubory zustaly zachovany (az overis .chd na TV, muzes je smazat nebo zalohovat).
pause
