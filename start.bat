@echo off
setlocal
cd /d "%~dp0"
title SprintLab

echo ============================================
echo   Starting SprintLab (Backend + Frontend + App)
echo ============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found on PATH. Please install Node.js ^>= 20.
  pause
  exit /b 1
)

if exist "backend\.venv\Scripts\activate.bat" (
  call "backend\.venv\Scripts\activate.bat"
) else if exist ".venv\Scripts\activate.bat" (
  call ".venv\Scripts\activate.bat"
)

where python >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python not found on PATH. Please install Python ^>= 3.10.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing root dependencies...
  call npm install
  if errorlevel 1 goto :fail
)

if not exist "frontend\node_modules" (
  echo Installing frontend dependencies...
  call npm install --prefix frontend
  if errorlevel 1 goto :fail
)

python -c "import fastapi, uvicorn, rtmlib, cv2" >nul 2>&1
if errorlevel 1 (
  echo Installing Python backend dependencies...
  python -m pip install -r backend\requirements.txt
  if errorlevel 1 goto :fail
)

echo Launching SprintLab... (closing the app window stops all services)
echo.
call npm start
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo [ERROR] SprintLab exited with an error. See the log above.
pause
exit /b 1
