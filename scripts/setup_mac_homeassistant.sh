#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[J.A.R.V.I.S.] Step 1/2: Installing J.A.R.V.I.S. 24/7 Mac service..."
./scripts/install_always_on_mac.sh

echo "[J.A.R.V.I.S.] Step 2/2: Starting Home Assistant for your real smart home devices..."
if ! command -v docker >/dev/null 2>&1; then
  echo ""
  echo "[J.A.R.V.I.S.] Docker Desktop is not installed yet."
  echo "To connect your real smart lights, plugs, TVs, thermostat, locks, and cameras:"
  echo "  1. Install Docker Desktop for Mac: https://www.docker.com/products/docker-desktop/"
  echo "  2. Open Docker Desktop once until the whale icon says Running."
  echo "  3. Re-run: ./scripts/setup_mac_homeassistant.sh"
  open "https://www.docker.com/products/docker-desktop/" 2>/dev/null || true
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "[J.A.R.V.I.S.] Docker Desktop is installed but not running — opening Docker Desktop..."
  open -a Docker 2>/dev/null || true
  echo "Wait until Docker Desktop finishes starting, then re-run: ./scripts/setup_mac_homeassistant.sh"
  exit 1
fi

mkdir -p "$HOME/.jarvis-ha-config"
docker compose -f docker-compose.mac.yml up -d

echo "[J.A.R.V.I.S.] Waiting for Home Assistant to boot at http://127.0.0.1:8123 ..."
for i in $(seq 1 20); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8123/ || echo '000')"
  if [[ "$CODE" == "200" || "$CODE" == "302" ]]; then
    break
  fi
  sleep 2
done

echo ""
echo "[J.A.R.V.I.S.] FULL MAC STACK READY!"
echo "  1. Open Home Assistant: http://127.0.0.1:8123"
echo "     - Add your real lights, plugs, TVs, thermostat, locks, and cameras under Settings -> Devices & services."
echo "     - Click your Profile (bottom-left) -> Security -> Create Long-Lived Access Token."
echo "  2. Open J.A.R.V.I.S.:   http://127.0.0.1:8787"
echo "     - Go to Security & Setup -> paste your Gemini API key, Home Assistant URL (http://127.0.0.1:8123), and Token."
echo "     - Click Save & Sync -> J.A.R.V.I.S. imports every real device automatically!"
echo ""
open "http://127.0.0.1:8123" 2>/dev/null || true
