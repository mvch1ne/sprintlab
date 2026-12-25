#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "============================================"
echo "  Starting SprintLab (Backend + Frontend + App)"
echo "============================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js not found on PATH. Please install Node.js >= 20."
  exit 1
fi

if [ -f "backend/.venv/bin/activate" ]; then
  # shellcheck disable=SC1091
  source "backend/.venv/bin/activate"
elif [ -f ".venv/bin/activate" ]; then
  # shellcheck disable=SC1091
  source ".venv/bin/activate"
fi

if ! command -v python >/dev/null 2>&1 && ! command -v python3 >/dev/null 2>&1; then
  echo "[ERROR] Python not found on PATH. Please install Python >= 3.10."
  exit 1
fi

PY_BIN="$(command -v python || command -v python3)"

if [ ! -d "node_modules" ]; then
  echo "Installing root dependencies..."
  npm install
fi

if [ ! -d "frontend/node_modules" ]; then
  echo "Installing frontend dependencies..."
  npm install --prefix frontend
fi

if ! "$PY_BIN" -c "import fastapi, uvicorn, rtmlib, cv2" >/dev/null 2>&1; then
  echo "Installing Python backend dependencies..."
  "$PY_BIN" -m pip install -r backend/requirements.txt
fi

echo "Launching SprintLab... (closing the app window stops all services)"
echo ""
exec npm start
