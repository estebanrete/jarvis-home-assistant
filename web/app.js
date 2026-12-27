const ui = {
  tabs: document.querySelectorAll('.nav-tab'),
  panels: document.querySelectorAll('.tab-panel'),
  engineStatusLabel: document.getElementById('engineStatusLabel'),
  authStatusBtn: document.getElementById('authStatusBtn'),
  authDot: document.getElementById('authDot'),
  authStatusText: document.getElementById('authStatusText'),
  voiceOutToggle: document.getElementById('voiceOutToggle'),
  voiceOutLabel: document.getElementById('voiceOutLabel'),
  coreStateText: document.getElementById('coreStateText'),
  coreClock: document.getElementById('coreClock'),
  acousticCanvas: document.getElementById('acousticCanvas'),
  listenBtn: document.getElementById('listenBtn'),
  wakeWordBtn: document.getElementById('wakeWordBtn'),
  brainModeBadge: document.getElementById('brainModeBadge'),
  haModeBadge: document.getElementById('haModeBadge'),
  focusModeValue: document.getElementById('focusModeValue'),
  activeTimerCount: document.getElementById('activeTimerCount'),
  chatTranscript: document.getElementById('chatTranscript'),
  chatForm: document.getElementById('chatForm'),
  chatInput: document.getElementById('chatInput'),
  deviceGrid: document.getElementById('deviceGrid'),
  entityGrid: document.getElementById('entityGrid'),
  toggleFocusBtn: document.getElementById('toggleFocusBtn'),
  runBriefingBtn: document.getElementById('runBriefingBtn'),
  timerForm: document.getElementById('timerForm'),
  timerLabelInput: document.getElementById('timerLabelInput'),
  timerSecondsInput: document.getElementById('timerSecondsInput'),
  timersList: document.getElementById('timersList'),
  noteForm: document.getElementById('noteForm'),
  noteTextInput: document.getElementById('noteTextInput'),
  notesList: document.getElementById('notesList'),
  securityAuthState: document.getElementById('securityAuthState'),
  unlockForm: document.getElementById('unlockForm'),
  passphraseInput: document.getElementById('passphraseInput'),
  lockNowBtn: document.getElementById('lockNowBtn'),
  settingsForm: document.getElementById('settingsForm'),
  settingOwnerName: document.getElementById('settingOwnerName'),
  settingGeminiKey: document.getElementById('settingGeminiKey'),
  settingGeminiModel: document.getElementById('settingGeminiModel'),
  settingHaUrl: document.getElementById('settingHaUrl'),
  settingHaToken: document.getElementById('settingHaToken'),
  settingPcMac: document.getElementById('settingPcMac'),
  settingsFeedback: document.getElementById('settingsFeedback'),
  auditList: document.getElementById('auditList'),
  toastRegion: document.getElementById('toastRegion'),
};

let appState = null;
let voiceOutputEnabled = true;
let wakeWordEnabled = false;
let visualMode = 'standby'; // standby | listening | thinking | speaking
let recognition = null;

function showToast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  ui.toastRegion.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function formatClock(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function setVisualMode(mode) {
  visualMode = mode;
  ui.coreStateText.textContent = mode.toUpperCase();
}

function speakBritish(text) {
  if (!voiceOutputEnabled || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => /en[-_]GB/i.test(v.lang) && /(male|daniel|arthur|george|ryan|oliver|alan)/i.test(v.name)) ||
      voices.find((v) => /en[-_]GB/i.test(v.lang)) ||
      voices.find((v) => /en/i.test(v.lang));
    if (preferred) utter.voice = preferred;
    utter.lang = 'en-GB';
    utter.rate = 1.02;
    utter.pitch = 0.94;
    utter.onstart = () => setVisualMode('speaking');
    utter.onend = () => setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
    utter.onerror = () => setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore browser speech synthesis restriction
  }
}

function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
  } catch {
    // AudioContext blocked until interaction
  }
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function sendChatMessage(text) {
  const trimmed = text.trim();
  if (!trimmed) return;
  setVisualMode('thinking');
  try {
    const data = await apiJson('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ text: trimmed }),
    });
    if (data.state) applyState(data.state);
    if (data.warning) showToast(data.warning);
    if (data.message?.text) {
      speakBritish(data.message.text);
    } else {
      setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
    }
  } catch (err) {
    showToast(err.message);
    setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
  }
}

async function runDirectTool(name, args = {}, successMsg = '') {
  try {
    const data = await apiJson('/api/tool', {
      method: 'POST',
      body: JSON.stringify({ name, args }),
    });
    if (data.state) applyState(data.state);
    if (data.result?.requires_authorization) {
      showToast(data.result.message || 'Owner authorization required.');
      speakBritish(data.result.message || 'Owner authorization is required, Sir.');
      return data.result;
    }
    if (successMsg) showToast(successMsg);
    return data.result;
  } catch (err) {
    showToast(err.message);
    return null;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderConversation(messages) {
  ui.chatTranscript.innerHTML = '';
  for (const m of messages || []) {
    const div = document.createElement('article');
    div.className = `msg ${m.role}`;
    const timeStr = new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const toolsHtml =
      Array.isArray(m.toolsUsed) && m.toolsUsed.length > 0
        ? `<div class="msg-tools">${m.toolsUsed.map((t) => `<span class="tool-tag">${escapeHtml(t.name)}</span>`).join('')}</div>`
        : '';
    div.innerHTML = `
      <div class="msg-meta">
        <span>${m.role === 'assistant' ? 'J.A.R.V.I.S.' : escapeHtml(appState?.owner?.name || 'Owner')}</span>
        <span>${timeStr}</span>
      </div>
      <div>${escapeHtml(m.text)}</div>
      ${toolsHtml}
    `;
    ui.chatTranscript.appendChild(div);
  }
  ui.chatTranscript.scrollTop = ui.chatTranscript.scrollHeight;
}

function renderDevices(devices) {
  const d = devices || {};
  const pc = d.pc || {};
  const echo = d.echo || {};
  const tablet = d.tablet || {};
  const phone = d.phone || {};

  ui.deviceGrid.innerHTML = `
    <div class="device-card">
      <div class="device-head">
        <h3 class="device-name">${escapeHtml(echo.name || 'Echo J.A.R.V.I.S.')}</h3>
        <span class="state-badge active-state">${escapeHtml(echo.status || 'ready')}</span>
      </div>
      <p class="device-meta">echo-dot-assist (ESPHome + Bluetooth HFP)</p>
      <div class="dial-row">
        <input type="tel" id="echoDialNumber" class="field-input" placeholder="+15550100" />
        <button class="btn-secondary btn-sm" id="echoCallBtn" type="button">Call via Echo</button>
      </div>
    </div>

    <div class="device-card">
      <div class="device-head">
        <h3 class="device-name">${escapeHtml(pc.name || 'Primary Workstation')}</h3>
        <span class="state-badge ${pc.status === 'online' ? 'active-state' : ''}">${escapeHtml(pc.status || 'standby')}</span>
      </div>
      <p class="device-meta">${escapeHtml(pc.os || 'Windows / Linux / macOS')}${pc.cpuPercent != null ? ` · CPU ${pc.cpuPercent}%` : ''}${pc.memoryPercent != null ? ` · RAM ${pc.memoryPercent}%` : ''}</p>
      <div class="action-row">
        <button class="btn-secondary btn-sm" data-pc-cmd="wake" type="button">Wake (WoL)</button>
        <button class="btn-secondary btn-sm" data-pc-cmd="lock" type="button">Lock</button>
        <button class="btn-secondary btn-sm" data-pc-cmd="mute" type="button">Mute</button>
        <button class="btn-secondary btn-sm" data-pc-cmd="play_pause" type="button">Play/Pause</button>
        <button class="btn-danger btn-sm" data-pc-cmd="sleep" type="button">Sleep</button>
        <button class="btn-danger btn-sm" data-pc-cmd="shutdown" type="button">Shutdown</button>
      </div>
    </div>

    <div class="device-card">
      <div class="device-head">
        <h3 class="device-name">${escapeHtml(tablet.name || 'Desk HUD Tablet')}</h3>
        <span class="state-badge active-state">${escapeHtml(tablet.status || 'ready')}</span>
      </div>
      <p class="device-meta">Companion App · Screen ${tablet.screenOn ? 'On' : 'Standby'}</p>
      <div class="action-row">
        <button class="btn-secondary btn-sm" data-tablet-cmd="wake_screen" type="button">Wake Screen</button>
        <button class="btn-secondary btn-sm" data-tablet-cmd="open_dashboard" type="button">Open HUD</button>
        <button class="btn-secondary btn-sm" data-tablet-cmd="notify" type="button">Ping Tablet</button>
      </div>
    </div>

    <div class="device-card">
      <div class="device-head">
        <h3 class="device-name">${escapeHtml(phone.name || 'Owner Phone')}</h3>
        <span class="state-badge active-state">${phone.batteryPercent != null ? `${phone.batteryPercent}%` : escapeHtml(phone.status || 'connected')}</span>
      </div>
      <p class="device-meta">Companion App + Echo Bluetooth Link</p>
      <div class="action-row">
        <button class="btn-primary btn-sm" data-phone-cmd="find_phone" type="button">Find My Phone</button>
        <button class="btn-secondary btn-sm" data-phone-cmd="notify" type="button">Send Ping</button>
      </div>
    </div>
  `;

  ui.deviceGrid.querySelectorAll('[data-pc-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-pc-cmd');
      runDirectTool('control_pc', { command: cmd }, `PC command dispatched: ${cmd}`);
    });
  });

  ui.deviceGrid.querySelectorAll('[data-tablet-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-tablet-cmd');
      const payload = cmd === 'notify' ? 'J.A.R.V.I.S. ping from command center.' : '/lovelace-jarvis/jarvis-hud';
      runDirectTool('control_tablet', { command: cmd, payload }, `Tablet command dispatched: ${cmd}`);
    });
  });

  ui.deviceGrid.querySelectorAll('[data-phone-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-phone-cmd');
      const payload = cmd === 'notify' ? 'J.A.R.V.I.S. check-in notification.' : '';
      runDirectTool('phone_action', { command: cmd, payload }, `Phone action dispatched: ${cmd}`);
    });
  });

  const echoCallBtn = document.getElementById('echoCallBtn');
  const echoDialNumber = document.getElementById('echoDialNumber');
  echoCallBtn?.addEventListener('click', () => {
    const num = echoDialNumber.value.trim();
    if (!num) {
      showToast('Enter a phone number to dial via Echo.');
      return;
    }
    runDirectTool('echo_phone_call', { phone_number: num }, `Echo dialing ${num}`);
  });
}

function renderSmartHome(entities) {
  ui.entityGrid.innerHTML = '';
  for (const [id, ent] of Object.entries(entities || {})) {
    const card = document.createElement('div');
    card.className = 'entity-card';
    const isActive = ent.state === 'on' || ent.state === 'unlocked' || ent.state === 'heat';
    let controlsHtml = '';

    if (ent.domain === 'light') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="${ent.state === 'on' ? 'turn_off' : 'turn_on'}" type="button">
            ${ent.state === 'on' ? 'Turn Off' : 'Turn On'}
          </button>
        </div>
        <div class="slider-row">
          <span class="muted-meta">Brightness</span>
          <input type="range" min="0" max="100" value="${ent.brightness ?? 0}" data-bright="${id}" />
          <span class="muted-meta">${ent.brightness ?? 0}%</span>
        </div>
      `;
    } else if (ent.domain === 'climate') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="set_temperature" data-val="${(ent.temperature ?? 21) - 1}" type="button">-1°C</button>
          <span class="state-badge active-state">${ent.temperature ?? 21}°C</span>
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="set_temperature" data-val="${(ent.temperature ?? 21) + 1}" type="button">+1°C</button>
        </div>
      `;
    } else if (ent.domain === 'lock') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="lock" type="button">Lock</button>
          <button class="btn-danger btn-sm" data-ent="${id}" data-act="unlock" type="button">Unlock (Auth)</button>
        </div>
      `;
    } else {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="${ent.state === 'on' ? 'turn_off' : 'turn_on'}" type="button">
            ${ent.state === 'on' ? 'Turn Off' : 'Turn On'}
          </button>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="entity-head">
        <h3 class="entity-name">${escapeHtml(ent.name)}</h3>
        <span class="state-badge ${isActive ? 'active-state' : ''}">${escapeHtml(ent.state)}</span>
      </div>
      <p class="device-meta">${escapeHtml(id)}</p>
      ${controlsHtml}
    `;
    ui.entityGrid.appendChild(card);
  }

  ui.entityGrid.querySelectorAll('[data-ent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entity_id = btn.getAttribute('data-ent');
      const action = btn.getAttribute('data-act');
      const valAttr = btn.getAttribute('data-val');
      const args = { entity_id, action };
      if (valAttr !== null) args.value = Number(valAttr);
      runDirectTool('control_smart_home', args);
    });
  });

  ui.entityGrid.querySelectorAll('[data-bright]').forEach((slider) => {
    slider.addEventListener('change', () => {
      runDirectTool('control_smart_home', {
        entity_id: slider.getAttribute('data-bright'),
        action: 'set_brightness',
        value: Number(slider.value),
      });
    });
  });
}

function renderTimers(timers) {
  const list = timers || [];
  const activeCount = list.filter((t) => !t.completed).length;
  ui.activeTimerCount.textContent = String(activeCount);

  if (list.length === 0) {
    ui.timersList.innerHTML = `<p class="muted-meta">No active timers. Start one above or ask J.A.R.V.I.S.</p>`;
    return;
  }

  ui.timersList.innerHTML = '';
  for (const t of list) {
    const remainingMs = t.endsAt - Date.now();
    const row = document.createElement('div');
    row.className = 'list-item';
    row.innerHTML = `
      <div>
        <div class="item-title">${escapeHtml(t.label)}</div>
        <div class="item-sub">${t.completed ? 'Completed' : 'Running'}</div>
      </div>
      <div class="action-row">
        <span class="timer-countdown" data-timer-end="${t.endsAt}">${t.completed ? '00:00' : formatClock(remainingMs)}</span>
        <button class="btn-secondary btn-sm" data-del-timer="${t.id}" type="button">Dismiss</button>
      </div>
    `;
    ui.timersList.appendChild(row);
  }

  ui.timersList.querySelectorAll('[data-del-timer]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const data = await apiJson(`/api/timers/${encodeURIComponent(btn.getAttribute('data-del-timer'))}`, {
        method: 'DELETE',
      });
      if (data.state) applyState(data.state);
    });
  });
}

function renderNotes(notes) {
  const list = notes || [];
  if (list.length === 0) {
    ui.notesList.innerHTML = `<p class="muted-meta">No saved notes yet.</p>`;
    return;
  }
  ui.notesList.innerHTML = '';
  for (const n of list) {
    const row = document.createElement('div');
    row.className = 'list-item';
    row.innerHTML = `
      <div>
        <div class="item-title">${escapeHtml(n.text)}</div>
        <div class="item-sub">${new Date(n.createdAt).toLocaleString()}</div>
      </div>
      <button class="btn-secondary btn-sm" data-del-note="${n.id}" type="button">Delete</button>
    `;
    ui.notesList.appendChild(row);
  }

  ui.notesList.querySelectorAll('[data-del-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const data = await apiJson(`/api/notes/${encodeURIComponent(btn.getAttribute('data-del-note'))}`, {
        method: 'DELETE',
      });
      if (data.state) applyState(data.state);
    });
  });
}

function renderAuditLog(log) {
  ui.auditList.innerHTML = '';
  for (const entry of (log || []).slice(0, 30)) {
    const row = document.createElement('div');
    row.className = `audit-row ${entry.status === 'denied' ? 'denied' : ''}`;
    row.innerHTML = `
      <div class="audit-meta">${new Date(entry.timestamp).toLocaleTimeString()} · ${escapeHtml(entry.actor)} · ${escapeHtml(entry.action)}</div>
      <div>${escapeHtml(entry.detail)}</div>
    `;
    ui.auditList.appendChild(row);
  }
}

function applyState(state) {
  appState = state;
  const rt = state.runtime || {};
  const owner = state.owner || {};
  const settings = state.settings || {};

  ui.engineStatusLabel.textContent = rt.geminiConfigured
    ? `Gemini Live (${rt.geminiModel})`
    : 'Local Command Engine · Ready for Gemini Key';
  ui.brainModeBadge.textContent = rt.geminiConfigured ? `Gemini (${rt.geminiModel})` : 'Local Engine';
  ui.haModeBadge.textContent = rt.homeAssistantConfigured ? 'Live HA' : 'Local Simulation';
  ui.focusModeValue.textContent = settings.focusMode ? 'Engaged' : 'Off';

  ui.authDot.className = `status-dot ${owner.authorized ? 'unlocked' : 'locked'}`;
  ui.authStatusText.textContent = owner.authorized
    ? `Authorized (${formatClock(owner.authRemainingSeconds * 1000)})`
    : 'Owner Locked';
  ui.securityAuthState.textContent = owner.authorized
    ? `Unlocked (${owner.authRemainingSeconds}s left)`
    : 'Locked (Safe Mode)';

  if (document.activeElement !== ui.settingOwnerName) ui.settingOwnerName.value = owner.name || 'Sir';
  if (document.activeElement !== ui.settingGeminiModel) ui.settingGeminiModel.value = settings.geminiModel || 'gemini-2.5-flash';
  if (document.activeElement !== ui.settingPcMac) ui.settingPcMac.value = settings.pcMacAddress || '';
  if (document.activeElement !== ui.settingHaUrl && rt.homeAssistantUrl) ui.settingHaUrl.value = rt.homeAssistantUrl;

  renderConversation(state.conversation);
  renderDevices(state.devices);
  renderSmartHome(state.smartHome);
  renderTimers(state.timers);
  renderNotes(state.notes);
  renderAuditLog(state.auditLog);
}

/* Browser Voice Recognition (Push-to-Talk & Hands-Free Wake Word) */
function setupSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    ui.listenBtn.textContent = 'Mic Unavailable in Browser';
    ui.listenBtn.disabled = true;
    ui.wakeWordBtn.disabled = true;
    return;
  }

  recognition = new SpeechRec();
  recognition.lang = 'en-US';
  recognition.interimResults = false;
  recognition.continuous = false;

  recognition.onstart = () => setVisualMode('listening');
  recognition.onerror = (event) => {
    const code = event?.error || 'unknown';
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      showToast('Microphone blocked — allow mic access in Chrome or type your command below.');
      wakeWordEnabled = false;
      ui.wakeWordBtn.textContent = 'Hands-Free "Hey Jarvis": Off';
      setVisualMode('standby');
      return;
    }
    if (code !== 'no-speech' && code !== 'aborted') {
      showToast(`Voice input notice (${code}) — Chrome on 127.0.0.1 works best for mic.`);
    }
    if (wakeWordEnabled) {
      setTimeout(() => {
        try {
          recognition.start();
        } catch {
          // ignore restart race
        }
      }, 800);
    } else {
      setVisualMode('standby');
    }
  };
  recognition.onend = () => {
    if (wakeWordEnabled) {
      setTimeout(() => {
        try {
          recognition.start();
        } catch {
          // ignore
        }
      }, 300);
    } else if (visualMode === 'listening') {
      setVisualMode('standby');
    }
  };
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    if (!transcript) return;
    if (wakeWordEnabled) {
      const wakeMatch = transcript.match(/^(?:hey\s+)?jarvis[\s,]*(.*)$/i);
      if (!wakeMatch) return;
      const command = wakeMatch[1]?.trim() || 'Hello Jarvis';
      sendChatMessage(command);
    } else {
      sendChatMessage(transcript);
    }
  };
}

/* Precision Acoustic Core Canvas */
function startAcousticVisualizer() {
  const ctx = ui.acousticCanvas.getContext('2d');
  let phase = 0;

  function draw() {
    phase += visualMode === 'speaking' ? 0.08 : visualMode === 'listening' ? 0.055 : visualMode === 'thinking' ? 0.09 : 0.02;
    const w = ui.acousticCanvas.width;
    const h = ui.acousticCanvas.height;
    const cx = w / 2;
    const cy = h / 2;

    ctx.clearRect(0, 0, w, h);

    const primaryColor =
      visualMode === 'listening'
        ? '#56b6c2'
        : visualMode === 'speaking'
          ? '#e5a93c'
          : visualMode === 'thinking'
            ? '#d9c27a'
            : 'rgba(229, 169, 60, 0.55)';

    // Outer calibrated dial ring
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Segmented rotating telemetry arc
    const segments = 24;
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2 + phase * 0.25;
      const a1 = a0 + (Math.PI * 2) / (segments * 1.8);
      const amp =
        visualMode === 'speaking' || visualMode === 'listening'
          ? 4 + Math.sin(phase * 2.2 + i * 0.9) * 5
          : 0;
      ctx.beginPath();
      ctx.arc(cx, cy, 94 + amp, a0, a1);
      ctx.strokeStyle = i % 3 === 0 ? primaryColor : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = i % 3 === 0 ? 2.5 : 1.2;
      ctx.stroke();
    }

    // Inner tactile breathing ring
    const innerR = 68 + Math.sin(phase) * (visualMode === 'standby' ? 1.8 : 4.5);
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle dark center disc
    ctx.beginPath();
    ctx.arc(cx, cy, 58, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11, 14, 19, 0.85)';
    ctx.fill();

    requestAnimationFrame(draw);
  }
  draw();
}

/* Event Wiring */
ui.tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.getAttribute('data-tab');
    ui.tabs.forEach((t) => t.classList.toggle('active', t === tab));
    ui.panels.forEach((p) => p.classList.toggle('active', p.id === `panel-${target}`));
  });
});

ui.authStatusBtn.addEventListener('click', () => {
  document.getElementById('tabSecurity').click();
  ui.passphraseInput.focus();
});

ui.voiceOutToggle.addEventListener('click', () => {
  voiceOutputEnabled = !voiceOutputEnabled;
  ui.voiceOutLabel.textContent = `Voice: ${voiceOutputEnabled ? 'On' : 'Off'}`;
  if (!voiceOutputEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
});

ui.listenBtn.addEventListener('click', () => {
  if (!recognition) return;
  try {
    recognition.start();
  } catch {
    recognition.stop();
  }
});

ui.wakeWordBtn.addEventListener('click', () => {
  if (!recognition) return;
  wakeWordEnabled = !wakeWordEnabled;
  ui.wakeWordBtn.textContent = `Hands-Free "Hey Jarvis": ${wakeWordEnabled ? 'On' : 'Off'}`;
  if (wakeWordEnabled) {
    try {
      recognition.start();
    } catch {
      // already started
    }
    showToast('Listening for "Hey Jarvis..." in your browser.');
  } else {
    recognition.stop();
    setVisualMode('standby');
  }
});

ui.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = ui.chatInput.value;
  ui.chatInput.value = '';
  sendChatMessage(text);
});

document.querySelectorAll('.prompt-chip').forEach((chip) => {
  chip.addEventListener('click', () => sendChatMessage(chip.getAttribute('data-prompt')));
});

ui.toggleFocusBtn.addEventListener('click', () => {
  const next = !appState?.settings?.focusMode;
  runDirectTool('set_focus_mode', { enabled: next }, `Focus mode ${next ? 'engaged' : 'off'}`);
});

ui.runBriefingBtn.addEventListener('click', () => sendChatMessage('Give me my daily briefing'));

ui.timerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const label = ui.timerLabelInput.value.trim() || 'Timer';
  const duration_seconds = Number(ui.timerSecondsInput.value || 60);
  ui.timerLabelInput.value = '';
  runDirectTool('set_timer', { label, duration_seconds }, `Timer started: ${label}`);
});

ui.noteForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = ui.noteTextInput.value.trim();
  if (!text) return;
  ui.noteTextInput.value = '';
  runDirectTool('save_note', { text, send_to_phone: true }, 'Note saved and pushed to phone.');
});

ui.unlockForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const passphrase = ui.passphraseInput.value;
  ui.passphraseInput.value = '';
  try {
    const data = await apiJson('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
    if (data.state) applyState(data.state);
    showToast('Owner authorization unlocked for 5 minutes.');
    speakBritish('Authorization confirmed, Sir.');
  } catch {
    showToast('Passphrase rejected. Sensitive controls remain locked.');
    speakBritish('I am afraid that passphrase is incorrect, Sir.');
  }
});

ui.lockNowBtn.addEventListener('click', async () => {
  const data = await apiJson('/api/auth/lock', { method: 'POST' });
  if (data.state) applyState(data.state);
  showToast('Owner authorization locked.');
});

ui.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {
    ownerName: ui.settingOwnerName.value.trim(),
    geminiModel: ui.settingGeminiModel.value.trim(),
    pcMacAddress: ui.settingPcMac.value.trim(),
  };
  if (ui.settingGeminiKey.value.trim()) body.geminiApiKey = ui.settingGeminiKey.value.trim();
  if (ui.settingHaUrl.value.trim()) body.homeAssistantUrl = ui.settingHaUrl.value.trim();
  if (ui.settingHaToken.value.trim()) body.homeAssistantToken = ui.settingHaToken.value.trim();

  try {
    const data = await apiJson('/api/settings', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    ui.settingGeminiKey.value = '';
    ui.settingHaToken.value = '';
    if (data.state) applyState(data.state);
    ui.settingsFeedback.textContent = 'Saved.';
    setTimeout(() => (ui.settingsFeedback.textContent = ''), 2500);
  } catch (err) {
    showToast(err.message);
  }
});

/* Live Clock + Countdown Tick + SSE Stream */
setInterval(() => {
  ui.coreClock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  document.querySelectorAll('[data-timer-end]').forEach((el) => {
    const endsAt = Number(el.getAttribute('data-timer-end'));
    el.textContent = formatClock(endsAt - Date.now());
  });
}, 1000);

function connectEventStream() {
  const es = new EventSource('/api/events');
  es.addEventListener('state', (ev) => {
    try {
      applyState(JSON.parse(ev.data));
    } catch {
      // ignore malformed event
    }
  });
  es.addEventListener('timers_completed', (ev) => {
    try {
      const done = JSON.parse(ev.data);
      playChime();
      const labels = done.map((t) => t.label).join(', ');
      showToast(`Timer complete: ${labels}`);
      speakBritish(`Excuse me, Sir. Your timer for ${labels} is complete.`);
    } catch {
      // ignore
    }
  });
}

async function init() {
  ui.coreClock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  setupSpeechRecognition();
  startAcousticVisualizer();
  try {
    const initial = await apiJson('/api/state');
    applyState(initial);
  } catch (err) {
    showToast(`Failed to reach J.A.R.V.I.S. core: ${err.message}`);
  }
  connectEventStream();
}

init();
