# J.A.R.V.I.S. — Complete Voice & Home Command System

A complete, self-hosted **J.A.R.V.I.S.** AI assistant powered by **Google Gemini**, **Home Assistant**, **Amazon Echo (`echo-dot-assist`)**, and a built-in **Voice & Home Command Center** with cross-platform **PC, Tablet, and Phone** control.

---

## Quick Start (How to Run This Project)

### Option A — Instant Run (Node.js 22+, zero npm install required)
```bash
# 1. Configure your passphrase, optional Gemini API key, and Home Assistant URL
python3 scripts/configure_jarvis.py

# 2. Launch J.A.R.V.I.S. Command Center & API (port 8787)
chmod +x scripts/run.sh
./scripts/run.sh
# or: npm start
```
Open the J.A.R.V.I.S. Command Center on your PC, tablet, or phone browser at `http://<your-host-ip>:8787`.
- Works **out of the box** in Local Command Mode (smart home, notes, timers, briefings, calculations, PC/tablet/phone control, and Owner Authorization).
- Add your **Google Gemini API key** (in `.env` or inside **Security & Setup**) to unlock live Gemini reasoning & tool calling.

### Option B — Full Self-Hosted Docker Stack (Jarvis + Home Assistant + British Piper TTS + Whisper + `"Hey Jarvis"` Wake Word)
```bash
cp .env.example .env
# Edit .env with your GEMINI_API_KEY, JARVIS_PASSPHRASE, and JARVIS_DEVICE_TOKEN
./scripts/run.sh --docker
```
This launches:
- **J.A.R.V.I.S. Core & Voice HUD** on port `8787`
- **Home Assistant** on port `8123` (with `packages/jarvis_assistant.yaml` mounted automatically)
- **Piper British Male TTS (`en_GB-alan-medium`)** on port `10200`
- **Whisper Speech-to-Text** on port `10300`
- **openWakeWord (`hey_jarvis`)** on port `10400`

### Connect Your Windows / macOS / Linux PC (Zero-Dependency Agent)
Run on the PC you want J.A.R.V.I.S. to control:
```bash
python3 pc-agent/jarvis_pc_agent.py \
  --server http://<jarvis-host-ip>:8787 \
  --token <your-JARVIS_DEVICE_TOKEN>
```
Add `--dry-run` first to preview commands safely before enabling OS lock/sleep/shutdown/mute/open URL.

---

## Project Structure

| Path | Description |
| :--- | :--- |
| `server/jarvis-server.mjs` | Zero-dependency Node.js 22 HTTP + SSE server, API routes, and static HUD server. |
| `server/brain.mjs` | Live Google Gemini multi-turn function-calling engine + Local J.A.R.V.I.S. fallback engine. |
| `server/tools.mjs` | Server-side tool executor (Smart Home, PC/WoL, Tablet, Phone, Echo HFP Call, Notes, Timers, Briefing, Math). |
| `server/store.mjs` | Persistent state, SHA-256 timing-safe passphrase lock (5-min auto-relock), device command queue, and Audit Log. |
| `server/home-assistant.mjs` | Live Home Assistant REST bridge + UDP Wake-on-LAN magic packet sender. |
| `web/` | J.A.R.V.I.S. Voice & Home Command Center (Canvas acoustic visualizer, British speech synthesis, hands-free `"Hey Jarvis"` browser mode, live SSE telemetry). |
| `pc-agent/jarvis_pc_agent.py` | Cross-platform Python 3 PC Companion Agent (Windows 10/11, macOS, Linux). |
| `packages/jarvis_assistant.yaml` | Home Assistant package (helpers, 8 Assist-exposed Gemini tool scripts, 3 automations). |
| `dashboards/jarvis_hud_dashboard.yaml` | Native Home Assistant Lovelace HUD dashboard for tablets and phones. |
| `prompts/jarvis_system_prompt.jinja2` | J.A.R.V.I.S. Jinja2 system prompt for Home Assistant's Google Gemini integration. |
| `scripts/configure_jarvis.py` | Interactive setup wizard generating `.env` and patching Home Assistant entity IDs. |
| `docker-compose.yml` & `Dockerfile` | Full self-hosted Docker Compose stack. |
| `tests/jarvis.test.mjs` | End-to-end automated test suite (`npm test`). |
| `docs/pc_tablet_phone_setup.md` | Detailed setup for HASS.Agent, Android/iOS Companion App, and Echo Bluetooth HFP calls. |

---

## Connecting Your Amazon Echo (`echo-dot-assist`) + Home Assistant

1. **Flash your supported Echo** on a Linux PC (or Live USB) via [Gamer92000/echo-dot-assist](https://github.com/Gamer92000/echo-dot-assist):
   ```bash
   git clone https://github.com/Gamer92000/echo-dot-assist.git
   cd echo-dot-assist
   ./scripts/setup.sh
   ```
2. **Add Home Assistant integrations:**
   - **Google Gemini** (`Settings → Devices & services → Add Integration → Google Gemini`) — paste `prompts/jarvis_system_prompt.jinja2` into Instructions, enable **Device control**, and add a second Gemini agent with **Google Search** enabled for live web search.
   - **Wyoming Protocol** integrations for **Piper** (`10200`), **Whisper** (`10300`), and **openWakeWord** (`10400`) if running the Docker stack.
   - **ESPHome** auto-discovers your flashed Echo — assign the **J.A.R.V.I.S.** Assist pipeline to it.
3. **Expose the 8 `Assist:` scripts** from `packages/jarvis_assistant.yaml` under **Settings → Voice assistants → Expose**.
4. **Pair your phone to the Echo** (`docs/pc_tablet_phone_setup.md`) for high-quality Bluetooth audio and hands-free phone calls (`esphome.<echo>_phone_call`).

---

## Running Tests
```bash
npm test
```
