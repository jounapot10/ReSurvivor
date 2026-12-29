@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  start "" http://127.0.0.1:8000/
  py server.py %*
) else (
  where python >nul 2>nul
  if %errorlevel%==0 (
    start "" http://127.0.0.1:8000/
    python server.py %*
  ) else (
    echo Python nebyl nalezen. Nainstaluj Python 3 z https://www.python.org/downloads/
    pause
  )
)
pause
