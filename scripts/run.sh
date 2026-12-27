#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ "${1:-}" == "--docker" ]]; then
  echo "[J.A.R.V.I.S.] Launching full Docker stack (Jarvis Core + Home Assistant + Piper British TTS + Whisper + openWakeWord)..."
  docker compose up -d --build
  echo "[J.A.R.V.I.S.] Stack started:"
  echo "  - J.A.R.V.I.S. Command Center: http://localhost:${JARVIS_PORT:-8787}"
  echo "  - Home Assistant:              http://localhost:8123"
  exit 0
fi

if [[ ! -f ".env" && -f ".env.example" ]]; then
  echo "[J.A.R.V.I.S.] No .env found — copying .env.example (edit .env to add your GEMINI_API_KEY and HA_TOKEN)."
  cp .env.example .env
fi

echo "[J.A.R.V.I.S.] Starting J.A.R.V.I.S. Core Server..."
exec node server/jarvis-server.mjs
