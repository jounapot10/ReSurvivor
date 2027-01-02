@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"

echo ================================================
echo  Upload CHD do GitHub pres Git LFS
echo ================================================
echo.
set /p "CHD_NAME=Zadej nazev CHD souboru (napr. Silent Hill (Europe).chd): "
if not defined CHD_NAME (
  echo [CHYBA] Nazev souboru nebyl zadany.
  pause
  exit /b 1
)

if /i not "%CHD_NAME:~-4%"==".chd" set "CHD_NAME=%CHD_NAME%.chd"
set "CHD_PATH=games\%CHD_NAME%"

if not exist "%CHD_PATH%" (
  echo [CHYBA] Soubor nebyl nalezen: %CHD_PATH%
  echo Zkontroluj nazev, velikost pismen a slozku games\.
  pause
  exit /b 1
)

git rev-parse --is-inside-work-tree >nul 2>nul
if errorlevel 1 (
  echo [CHYBA] Toto neni Git repository.
  pause
  exit /b 1
)

git lfs version >nul 2>nul
if errorlevel 1 (
  echo [CHYBA] Git LFS neni dostupne.
  echo Nainstaluj Git LFS a spust tento soubor znovu.
  pause
  exit /b 1
)

git check-attr filter -- "games/%CHD_NAME%" | findstr /i /c:"filter: lfs" >nul
if errorlevel 1 (
  echo Zajistuji Git LFS tracking pro games\*.chd...
  git lfs track "games/*.chd"
  if errorlevel 1 (
    echo [CHYBA] Git LFS tracking se nepodarilo nastavit.
    pause
    exit /b 1
  )
  git add -- .gitattributes
)

git add -- "games/%CHD_NAME%"
if errorlevel 1 (
  echo [CHYBA] git add selhal.
  pause
  exit /b 1
)

git diff --cached --quiet -- "games/%CHD_NAME%" ".gitattributes"
if not errorlevel 1 (
  echo [INFO] Soubor je uz stejny jako v poslednim commitu. Neni co uploadovat.
  pause
  exit /b 0
)

git commit -m "Update CHD via Git LFS: %CHD_NAME%" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
if errorlevel 1 (
  echo [CHYBA] Commit se nepodaril.
  pause
  exit /b 1
)

for /f "delims=" %%B in ('git branch --show-current') do set "BRANCH=%%B"
if not defined BRANCH (
  echo [CHYBA] Nelze urcit aktualni branch.
  pause
  exit /b 1
)

echo.
echo Uploaduji Git LFS objekty na origin/%BRANCH%...
git lfs push origin "%BRANCH%"
if errorlevel 1 (
  echo [CHYBA] Git LFS upload selhal.
  pause
  exit /b 1
)

echo.
echo Pushuji commit na GitHub...
git push origin "%BRANCH%"
if errorlevel 1 (
  echo [CHYBA] Git push selhal. LFS objekty mohou byt uz nahrane.
  pause
  exit /b 1
)

echo.
echo Hotovo: %CHD_NAME% je nahrany pres Git LFS na GitHub origin/%BRANCH%.
pause
exit /b 0
