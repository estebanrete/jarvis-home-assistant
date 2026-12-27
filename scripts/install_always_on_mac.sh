#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node || true)"

if [[ -z "$NODE_BIN" ]]; then
  echo "[J.A.R.V.I.S.] Node.js is not installed. Please install Node.js 22+ from https://nodejs.org first."
  exit 1
fi

# macOS TCC privacy rules block background LaunchAgents from reading ~/Desktop,
# ~/Documents, or ~/Downloads (causing 404/EPERM errors). Install the runtime
# cleanly into ~/.jarvis-home-assistant so macOS always allows full access.
RUNTIME_DIR="$HOME/.jarvis-home-assistant"
mkdir -p "$RUNTIME_DIR/data"

echo "[J.A.R.V.I.S.] Syncing runtime files to ${RUNTIME_DIR} (outside macOS Desktop privacy restrictions)..."
rsync -a --delete \
  --exclude '.git' \
  --exclude 'data' \
  --exclude '.env' \
  "${SRC_DIR}/" "${RUNTIME_DIR}/"

# Copy .env on first install if present in source
if [[ -f "${SRC_DIR}/.env" && ! -f "${RUNTIME_DIR}/.env" ]]; then
  cp "${SRC_DIR}/.env" "${RUNTIME_DIR}/.env"
fi

PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$PLIST_DIR/com.jarvis.assistant.plist"
LOG_DIR="$HOME/Library/Logs"
mkdir -p "$PLIST_DIR" "$LOG_DIR"

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.jarvis.assistant</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${RUNTIME_DIR}/server/jarvis-server.mjs</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${RUNTIME_DIR}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/jarvis.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/jarvis.error.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
</dict>
EOF

launchctl bootout "gui/$(id -u)" "$PLIST_PATH" 2>/dev/null || true
sleep 1
launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH"
launchctl kickstart -k "gui/$(id -u)/com.jarvis.assistant"

sleep 2
HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/ || echo '000')"
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo '127.0.0.1')"

echo ""
if [[ "$HTTP_CODE" == "200" ]]; then
  echo "[J.A.R.V.I.S.] VERIFIED ONLINE (HTTP 200 OK)!"
else
  echo "[J.A.R.V.I.S.] Warning: HTTP check returned ${HTTP_CODE}. Check ${LOG_DIR}/jarvis.error.log"
fi
echo "  - On this MacBook Pro:      http://127.0.0.1:8787"
echo "  - On Phone / Tablet (Mic):  https://${LAN_IP}:8443"
echo "  - On Phone / Tablet (HTTP): http://${LAN_IP}:8787"
echo "  - Runtime directory:        ${RUNTIME_DIR}"
echo "  - Logs:                     ${LOG_DIR}/jarvis.log"
echo ""
open "http://127.0.0.1:8787" 2>/dev/null || true
