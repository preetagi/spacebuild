@echo off
setlocal
echo Launching Space Mango Windows Local Installer...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-space-mango.ps1"
if errorlevel 1 (
  echo.
  echo Space Mango installation failed. See the error message above.
  pause
  exit /b 1
)
pause
