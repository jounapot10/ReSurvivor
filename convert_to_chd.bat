
@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "CHDMAN="

if exist "%~dp0chdman.exe" (
    set "CHDMAN=%~dp0chdman.exe"
) else (
    where chdman >nul 2>nul
    if not errorlevel 1 set "CHDMAN=chdman"
)

if not defined CHDMAN (
    echo [CHYBA] chdman.exe nebyl nalezen.
    echo.
    echo Postup:
    echo 1. Stahni oficialni MAME balicek:
    echo    https://www.mamedev.org/release.html
    echo 2. Zkopiruj chdman.exe do teto slozky:
    echo    %~dp0
    echo 3. Spust znovu convert_to_chd.bat
    echo.
    pause
    exit /b 1
)

if not exist "%~dp0games\" (
    echo Slozka games\ neexistuje.
    pause
    exit /b 1
)

echo.
echo ========================================
echo       PSX - PREVOD HER DO CHD
echo ========================================
echo.
echo Hledam soubory .cue ve slozce games...
echo.

set /a COUNT=0
set /a FAILED=0
set /a SKIPPED=0

for %%F in ("%~dp0games\*.cue") do (
    if exist "%%~fF" (
        set "OUT=%~dp0games\%%~nF.chd"

        if exist "!OUT!" (
            echo [PRESKOCENO] %%~nF.chd jiz existuje.
            set /a SKIPPED+=1
        ) else (
            echo [PREVADIM] %%~nxF
            "%CHDMAN%" createcd -i "%%~fF" -o "!OUT!"

            if errorlevel 1 (
                echo [CHYBA] Prevod %%~nxF selhal.
                set /a FAILED+=1
            ) else (
                if exist "!OUT!" (
                    echo [OK] Vytvoreno: %%~nF.chd
                    set /a COUNT+=1
                ) else (
                    echo [CHYBA] CHD soubor nebyl vytvoren.
                    set /a FAILED+=1
                )
            )
        )
    )
)

echo.
echo ========================================
echo HOTOVO!
echo Prevedeno: !COUNT!
echo Chyby: !FAILED!
echo Preskoceno: !SKIPPED!
echo ========================================
echo.
echo Puvodni BIN/CUE soubory zustaly zachovany.
echo.
pause
