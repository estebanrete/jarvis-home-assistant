#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "[J.A.R.V.I.S.] Node.js is not installed on this Mac yet."
  echo "Please install Node.js 22 (LTS) from: https://nodejs.org"
  echo "Then double-click Start_JARVIS.command again."
  echo ""
  open "https://nodejs.org"
  read -r -p "Press Enter to close..."
  exit 1
fi

echo "[J.A.R.V.I.S.] Node $(node --version) detected."
echo "[J.A.R.V.I.S.] Starting J.A.R.V.I.S. Command Center..."
echo "[J.A.R.V.I.S.] Keep this Terminal window open while using J.A.R.V.I.S."
echo ""

(sleep 2 && open "http://127.0.0.1:${JARVIS_PORT:-8787}") &
exec node server/jarvis-server.mjs
