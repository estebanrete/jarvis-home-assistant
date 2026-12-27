#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node || true)"

if [[ -z "$NODE_BIN" ]]; then
  echo "[J.A.R.V.I.S.] Node.js is not installed. Please install Node.js 22+ from https://nodejs.org first."
  exit 1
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
    <string>${ROOT_DIR}/server/jarvis-server.mjs</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ROOT_DIR}</string>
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

launchctl bootout "gui/$(id -u)" "$PLIST_PATH" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH"
launchctl kickstart -k "gui/$(id -u)/com.jarvis.assistant"

sleep 2
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo '127.0.0.1')"

echo ""
echo "[J.A.R.V.I.S.] Installed as a 24/7 always-on macOS background service!"
echo "  - Auto-starts every login and stays online even if you close Terminal."
echo "  - On this MacBook Pro:      http://127.0.0.1:8787"
echo "  - On Phone / Tablet (Mic):  https://${LAN_IP}:8443"
echo "  - On Phone / Tablet (HTTP): http://${LAN_IP}:8787"
echo "  - Logs:                     ${LOG_DIR}/jarvis.log"
echo ""
open "http://127.0.0.1:8787" 2>/dev/null || true
