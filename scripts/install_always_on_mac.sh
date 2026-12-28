#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node || true)"

if [[ -z "$NODE_BIN" ]]; then
  echo "[J.A.R.V.I.S.] Node.js is not installed. Please install Node.js 22+ from https://nodejs.org first."
  open "https://nodejs.org" 2>/dev/null || true
  exit 1
fi

# Install runtime outside macOS TCC-protected folders (~/Desktop, ~/Documents, ~/Downloads)
RUNTIME_DIR="$HOME/.jarvis-home-assistant"
mkdir -p "$RUNTIME_DIR/data"

echo "[J.A.R.V.I.S.] Syncing v2.1 runtime to ${RUNTIME_DIR}..."
rsync -a --delete \
  --exclude '.git' \
  --exclude 'data' \
  --exclude '.env' \
  "${SRC_DIR}/" "${RUNTIME_DIR}/"

if [[ -f "${SRC_DIR}/.env" && ! -f "${RUNTIME_DIR}/.env" ]]; then
  cp "${SRC_DIR}/.env" "${RUNTIME_DIR}/.env"
fi

PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$PLIST_DIR/com.jarvis.assistant.plist"
LOG_DIR="$HOME/Library/Logs"
UID_NUM="$(id -u)"
SERVICE_TARGET="gui/${UID_NUM}/com.jarvis.assistant"
mkdir -p "$PLIST_DIR" "$LOG_DIR"

# Stop any previous LaunchAgent or manual node process on port 8787
launchctl bootout "$SERVICE_TARGET" 2>/dev/null || true
launchctl bootout "gui/${UID_NUM}" "$PLIST_PATH" 2>/dev/null || true
launchctl unload -w "$PLIST_PATH" 2>/dev/null || true
pkill -f "jarvis-server.mjs" 2>/dev/null || true
sleep 1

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
</plist>
EOF

chmod 644 "$PLIST_PATH"
plutil -lint "$PLIST_PATH" >/dev/null

# Register LaunchAgent cleanly (handles macOS error 5 when service was previously loaded or disabled)
launchctl enable "$SERVICE_TARGET" 2>/dev/null || true
if launchctl bootstrap "gui/${UID_NUM}" "$PLIST_PATH" 2>/dev/null; then
  launchctl kickstart -k "$SERVICE_TARGET" 2>/dev/null || true
elif launchctl load -w "$PLIST_PATH" 2>/dev/null; then
  true
else
  echo "[J.A.R.V.I.S.] LaunchAgent registration skipped by macOS — starting J.A.R.V.I.S. directly in background..."
  nohup "$NODE_BIN" "${RUNTIME_DIR}/server/jarvis-server.mjs" >>"${LOG_DIR}/jarvis.log" 2>>"${LOG_DIR}/jarvis.error.log" </dev/null &
fi

# Wait up to 8 seconds for HTTP 200
HTTP_CODE="000"
for _ in 1 2 3 4 5 6 7 8; do
  HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/ || echo '000')"
  if [[ "$HTTP_CODE" == "200" ]]; then
    break
  fi
  sleep 1
done

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo '127.0.0.1')"

echo ""
if [[ "$HTTP_CODE" == "200" ]]; then
  echo "[J.A.R.V.I.S.] VERIFIED ONLINE (HTTP 200 OK)!"
else
  echo "[J.A.R.V.I.S.] Warning: HTTP check returned ${HTTP_CODE}. Error log:"
  tail -n 10 "${LOG_DIR}/jarvis.error.log" 2>/dev/null || true
fi
echo "  - On this MacBook Pro:      http://127.0.0.1:8787"
echo "  - On Phone / Tablet (Mic):  https://${LAN_IP}:8443"
echo "  - On Phone / Tablet (HTTP): http://${LAN_IP}:8787"
echo "  - Runtime directory:        ${RUNTIME_DIR}"
echo "  - Logs:                     ${LOG_DIR}/jarvis.log"
echo ""
open "http://127.0.0.1:8787" 2>/dev/null || true
