#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
./scripts/install_always_on_mac.sh
echo ""
read -r -p "Press Enter to close this window (J.A.R.V.I.S. will keep running in the background)..."
