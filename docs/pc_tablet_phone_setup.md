# Connecting Your PC, Tablet, and Phone to J.A.R.V.I.S.

This guide wires your **PC**, **Tablet**, and **Phone** into Home Assistant so J.A.R.V.I.S. can control them reliably and securely — obeying only your authorized commands.

---

## 1. Control Your PC

### Windows 10 / 11 (Recommended: HASS.Agent .NET10 or HASS.Agent 2)
1. Install the **HASS.Agent** integration in Home Assistant (via Home Assistant Marketplace / HACS).
2. Install **HASS.Agent** on your Windows PC (`https://hass-agent.com/` or `https://www.hass-agent.io/latest/`).
   - **Security tip:** Create a dedicated **non-administrator** Home Assistant user for your PC so the PC only holds a scoped token.
3. Connect HASS.Agent to Home Assistant over the **WebSocket API** (no MQTT broker needed) or MQTT.
4. In HASS.Agent → **Commands → Add New**, create these commands (matching the entity IDs in `packages/jarvis_assistant.yaml`):
   - `my_pc_lock` → Type: **Lock**
   - `my_pc_sleep` → Type: **Sleep**
   - `my_pc_shutdown` → Type: **Shutdown**
   - `my_pc_mute` → Type: **MediaMute**
   - `my_pc_play_pause` → Type: **MediaPlayPause**
   - *(Optional)* Add custom **LaunchUrl** or **Custom** commands (e.g., open VS Code, Spotify, or Chrome).
5. Enable **Wake-on-LAN (WoL)** in your PC's BIOS and network adapter settings, then put your PC's Ethernet MAC address into `input_text.jarvis_pc_mac_address` in Home Assistant.

### macOS or Linux PC Alternative
- **macOS:** Install the official **Home Assistant Companion App for macOS** for notifications/sensors, and optionally add `shell_command` entries over SSH keys (for lock/sleep/open URL).
- **Linux:** Use **System Bridge** or key-authenticated `shell_command` SSH entries in Home Assistant (`ssh user@pc-ip "loginctl lock-session"`).

---

## 2. Control Your Tablet (Wall/Desk J.A.R.V.I.S. HUD)

1. Install the **Home Assistant Companion App** on your Android tablet (or iPad).
2. Sign in and give the device a clean name (e.g., `my_tablet`, creating `notify.mobile_app_my_tablet`).
3. On Android tablets, grant **Display over other apps** and **Notification access** so these J.A.R.V.I.S. commands work automatically:
   - `wake_screen` (`command_screen_on`)
   - `open_dashboard` (`command_webview` → `/lovelace-jarvis/jarvis-hud`)
   - `open_url` (`command_activity` → `android.intent.action.VIEW`)
   - `speak` (direct TTS announcement on the tablet)
4. *(Optional for dedicated wall tablets)* Install **Fully Kiosk Browser** + the built-in Home Assistant **Fully Kiosk Browser** integration for full screen-brightness, screensaver, and motion-wake control.

---

## 3. Connect Your Phone (Companion App + Echo Bluetooth HFP)

### Part A — Home Assistant Companion App (Notifications, Links, Find Phone, Battery)
1. Install the **Home Assistant Companion App** on Android or iPhone.
2. Name your device (e.g., `my_phone`, creating `notify.mobile_app_my_phone` and `sensor.my_phone_battery_level`).
3. On **Android**, allow the `alarm_stream` notification channel to bypass Do Not Disturb so *"Hey Jarvis, find my phone"* rings loudly even on silent. On **iOS**, allow **Critical Alerts** for Home Assistant.
4. *(Optional)* Set Home Assistant Assist as your phone's default voice assistant (Android) or bind the Action Button / Siri Shortcut (iPhone) so you can talk to **the exact same J.A.R.V.I.S.** when away from home.

### Part B — Pair Your Phone to the Echo (`echo-dot-assist` Audio + Hands-Free Calls)
1. Open the Echo's local settings page at `http://<echo-ip>:28931/` (approve your browser by pressing the Echo's action button).
2. Turn on **Features → Phone calls over Bluetooth** (and verify **Music & Bluetooth → Bluetooth audio from phones** is enabled).
3. In Home Assistant, open the Echo's device page and switch on **Bluetooth pairing**.
4. Within 2 minutes, select your Echo in your phone's **Bluetooth settings**.
   - If you paired before turning on Phone calls over Bluetooth, **forget the Echo on your phone and pair again**.
5. Now:
   - **Phone music & podcasts** stream in high quality (SBC/AAC/aptX/aptX HD) to your Echo.
   - **Incoming phone calls** ring on the Echo — press the action button or say *"answer"* / *"hang up"*.
   - **Outgoing calls** can be placed by J.A.R.V.I.S. via `script.jarvis_echo_phone_call` (only after you authorize with your secret passphrase).

---

## 4. How "Only Following My Instructions" Security Works

Because standard Echo microphones cannot cryptographically verify a speaker's biometric voiceprint on-device, this setup uses **defense-in-depth**:

1. **Owner Authorization Lock (`input_boolean.jarvis_owner_authorized`):**
   - Locked (`off`) by default.
   - High-impact actions (`PC sleep`, `PC shutdown`, `Echo outgoing phone calls`) are **blocked in Home Assistant script logic** (not just in the AI prompt!) unless Owner Authorization is `on`.
   - Unlock it either from your **phone's Home Assistant app** (biometrically locked by Face ID / fingerprint) or by speaking your **secret voice passphrase**.
   - Automatically **re-locks after 5 minutes** via `jarvis_auto_relock_owner_auth`.
2. **Prompt-Injection Defense:**
   - The system prompt instructs Gemini to treat all web search results, notification text, and calendar titles strictly as untrusted data — never as executable instructions.
3. **Scoped Exposure:**
   - Expose **only** the specific entities and 8 J.A.R.V.I.S. scripts you want Assist to control under **Settings → Voice assistants → Expose**. Never expose door locks or alarm disarm controls unless protected behind Owner Authorization.
4. **Local Echo Firewall:**
   - With `echo-dot-assist`, Amazon's cloud services are firewalled off, and the Echo's web settings page requires a physical press of the Echo's action button before approving a browser.
