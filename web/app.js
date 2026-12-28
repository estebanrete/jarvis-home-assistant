const ui = {
  tabs: document.querySelectorAll('.nav-tab'),
  panels: document.querySelectorAll('.tab-panel'),
  brandTitle: document.getElementById('brandTitle'),
  engineStatusLabel: document.getElementById('engineStatusLabel'),
  personaGrid: document.getElementById('personaGrid'),
  customPersonaForm: document.getElementById('customPersonaForm'),
  customPersonaName: document.getElementById('customPersonaName'),
  customPersonaVoice: document.getElementById('customPersonaVoice'),
  customPersonaStyle: document.getElementById('customPersonaStyle'),
  customPersonaGreeting: document.getElementById('customPersonaGreeting'),
  customPersonaPrompt: document.getElementById('customPersonaPrompt'),
  personaFeedback: document.getElementById('personaFeedback'),
  deviceRoleSelect: document.getElementById('deviceRoleSelect'),
  geminiBanner: document.getElementById('geminiBanner'),
  bannerGoSetupBtn: document.getElementById('bannerGoSetupBtn'),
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
  recordAudioBtn: document.getElementById('recordAudioBtn'),
  brainModeBadge: document.getElementById('brainModeBadge'),
  connectedClientsBadge: document.getElementById('connectedClientsBadge'),
  haModeBadge: document.getElementById('haModeBadge'),
  focusModeValue: document.getElementById('focusModeValue'),
  activeTimerCount: document.getElementById('activeTimerCount'),
  chatTranscript: document.getElementById('chatTranscript'),
  chatForm: document.getElementById('chatForm'),
  chatInput: document.getElementById('chatInput'),
  lanHostMeta: document.getElementById('lanHostMeta'),
  lanUrlList: document.getElementById('lanUrlList'),
  deviceGrid: document.getElementById('deviceGrid'),
  smartHomeSub: document.getElementById('smartHomeSub'),
  syncHaBtn: document.getElementById('syncHaBtn'),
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
  settingTtsVoice: document.getElementById('settingTtsVoice'),
  settingGeminiModel: document.getElementById('settingGeminiModel'),
  settingHaUrl: document.getElementById('settingHaUrl'),
  settingHaToken: document.getElementById('settingHaToken'),
  settingPcMac: document.getElementById('settingPcMac'),
  testGeminiBtn: document.getElementById('testGeminiBtn'),
  testVoiceBtn: document.getElementById('testVoiceBtn'),
  settingsFeedback: document.getElementById('settingsFeedback'),
  auditList: document.getElementById('auditList'),
  toastRegion: document.getElementById('toastRegion'),
};

function detectDefaultDeviceRole() {
  try {
    const saved = localStorage.getItem('jarvis_device_role');
    if (saved && ['pc', 'phone', 'tablet'].includes(saved)) return saved;
  } catch {
    // ignore
  }
  const ua = navigator.userAgent || '';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    return 'tablet';
  }
  if (/iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) {
    return 'phone';
  }
  return 'pc';
}

let appState = null;
let deviceRole = detectDefaultDeviceRole();
let voiceOutputEnabled = true;
let wakeWordEnabled = false;
let isSpeaking = false;
let visualMode = 'standby';
let recognition = null;
let eventSource = null;
let mediaRecorder = null;
let recordedChunks = [];

ui.deviceRoleSelect.value = deviceRole;

function showToast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  ui.toastRegion.appendChild(el);
  setTimeout(() => el.remove(), 4200);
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

function restartWakeLoopSoon() {
  if (!wakeWordEnabled || !recognition || isSpeaking) return;
  setTimeout(() => {
    if (!wakeWordEnabled || isSpeaking) return;
    try {
      recognition.start();
    } catch {
      // already listening
    }
  }, 350);
}

let currentAudioEl = null;

function stopAllSpeech() {
  if (currentAudioEl) {
    try {
      currentAudioEl.pause();
      currentAudioEl.src = '';
    } catch {
      // ignore
    }
    currentAudioEl = null;
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

async function speakBritish(text) {
  if (!voiceOutputEnabled || !text) {
    setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
    return;
  }

  if (recognition && wakeWordEnabled) {
    try {
      recognition.stop();
    } catch {
      // ignore
    }
  }
  stopAllSpeech();

  // Prefer studio-quality Google Gemini TTS when Gemini API key is configured
  if (appState?.runtime?.geminiConfigured) {
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        currentAudioEl = audio;
        audio.onplay = () => {
          isSpeaking = true;
          setVisualMode('speaking');
        };
        audio.onended = () => {
          URL.revokeObjectURL(url);
          isSpeaking = false;
          setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
          restartWakeLoopSoon();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          isSpeaking = false;
          setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
          restartWakeLoopSoon();
        };
        await audio.play();
        return;
      }
    } catch {
      // Fall back to browser speech synthesis below
    }
  }

  if (!('speechSynthesis' in window)) {
    setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
    return;
  }
  try {
    const utter = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => /en[-_]GB/i.test(v.lang) && /(enhanced|premium|daniel|jamie|arthur|oliver|george|ryan)/i.test(v.name)) ||
      voices.find((v) => /en[-_]GB/i.test(v.lang)) ||
      voices.find((v) => /en/i.test(v.lang));
    if (preferred) utter.voice = preferred;
    utter.lang = 'en-GB';
    utter.rate = 1.0;
    utter.pitch = 0.94;
    utter.onstart = () => {
      isSpeaking = true;
      setVisualMode('speaking');
    };
    utter.onend = () => {
      isSpeaking = false;
      setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
      restartWakeLoopSoon();
    };
    utter.onerror = () => {
      isSpeaking = false;
      setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
      restartWakeLoopSoon();
    };
    window.speechSynthesis.speak(utter);
  } catch {
    isSpeaking = false;
    setVisualMode(wakeWordEnabled ? 'listening' : 'standby');
  }
}

function playChime(repeat = 1) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    for (let i = 0; i < repeat; i += 1) {
      const start = ctx.currentTime + i * 0.45;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, start);
      osc.frequency.exponentialRampToValueAtTime(920, start + 0.18);
      gain.gain.setValueAtTime(0.16, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.41);
    }
  } catch {
    // ignore autoplay block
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

function renderLanConnectPanel(runtime) {
  const lan = runtime?.lan;
  if (!lan) return;
  ui.lanHostMeta.textContent = `${lan.hostname || 'Host'} (${lan.platform || 'local'})`;

  const rows = [];
  for (const u of lan.httpsUrls || []) {
    rows.push({
      label: 'Phone / Tablet (Voice Mic Enabled)',
      url: u,
      note: 'Accept local cert once to enable mic over Wi-Fi',
    });
  }
  for (const u of lan.httpUrls || []) {
    rows.push({
      label: 'LAN Fast Access (HTTP)',
      url: u,
      note: 'Open on any browser on your home Wi-Fi',
    });
  }
  if (rows.length === 0) {
    rows.push({
      label: 'Local Host',
      url: window.location.origin,
      note: 'Running on this device',
    });
  }

  ui.lanUrlList.innerHTML = rows
    .map(
      (r) => `
      <div class="lan-url-row">
        <div>
          <span class="lan-url-label">${escapeHtml(r.label)}:</span>
          <strong>${escapeHtml(r.url)}</strong>
          <span class="lan-url-label"> — ${escapeHtml(r.note)}</span>
        </div>
        <button class="btn-secondary btn-sm" data-copy-url="${escapeHtml(r.url)}" type="button">Copy URL</button>
      </div>`,
    )
    .join('');

  ui.lanUrlList.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetUrl = btn.getAttribute('data-copy-url');
      try {
        await navigator.clipboard.writeText(targetUrl);
        showToast(`Copied: ${targetUrl}`);
      } catch {
        showToast(targetUrl);
      }
    });
  });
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

function renderDevices(devices, connectedBrowsers) {
  const d = devices || {};
  const pc = d.pc || {};
  const tablet = d.tablet || {};
  const phone = d.phone || {};
  const counts = connectedBrowsers?.counts || { pc: 0, phone: 0, tablet: 0 };

  ui.deviceGrid.innerHTML = `
    <div class="device-card">
      <div class="device-head">
        <h3 class="device-name">${escapeHtml(pc.name || 'MacBook Pro / Workstation')}</h3>
        <span class="state-badge active-state">${counts.pc > 0 ? `live (${counts.pc})` : escapeHtml(pc.status || 'ready')}</span>
      </div>
      <p class="device-meta">Direct Host Execution (Apps, Volume, Music, Lock)${pc.cpuPercent != null ? ` · CPU ${pc.cpuPercent}%` : ''}</p>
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
        <span class="state-badge ${counts.tablet > 0 ? 'active-state' : ''}">${counts.tablet > 0 ? `connected (${counts.tablet})` : 'open URL on tablet'}</span>
      </div>
      <p class="device-meta">Live Browser HUD + Home Assistant Companion App</p>
      <div class="action-row">
        <button class="btn-secondary btn-sm" data-tablet-cmd="wake_screen" type="button">Wake Screen</button>
        <button class="btn-secondary btn-sm" data-tablet-cmd="speak" type="button">Speak Test</button>
        <button class="btn-secondary btn-sm" data-tablet-cmd="notify" type="button">Ping Tablet</button>
      </div>
    </div>

    <div class="device-card">
      <div class="device-head">
        <h3 class="device-name">${escapeHtml(phone.name || 'Owner Phone')}</h3>
        <span class="state-badge ${counts.phone > 0 ? 'active-state' : ''}">${counts.phone > 0 ? `connected (${counts.phone})` : 'open URL on phone'}</span>
      </div>
      <p class="device-meta">Live Browser HUD + Home Assistant Companion App</p>
      <div class="action-row">
        <button class="btn-primary btn-sm" data-phone-cmd="find_phone" type="button">Find My Phone</button>
        <button class="btn-secondary btn-sm" data-phone-cmd="notify" type="button">Send Ping</button>
      </div>
    </div>
  `;

  ui.deviceGrid.querySelectorAll('[data-pc-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-pc-cmd');
      runDirectTool('control_pc', { command: cmd }, `PC command executed: ${cmd}`);
    });
  });

  ui.deviceGrid.querySelectorAll('[data-tablet-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-tablet-cmd');
      const payload = cmd === 'speak' ? 'Tablet audio link verified, Sir.' : 'J.A.R.V.I.S. ping from command center.';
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
}

function renderSmartHome(entities) {
  ui.entityGrid.innerHTML = '';
  for (const [id, ent] of Object.entries(entities || {})) {
    const card = document.createElement('div');
    card.className = 'entity-card';
    const isActive = ['on', 'playing', 'unlocked', 'heat', 'cool', 'open'].includes(ent.state);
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
    } else if (ent.domain === 'media_player') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="${ent.state === 'off' ? 'turn_on' : 'turn_off'}" type="button">
            ${ent.state === 'off' ? 'Power On' : 'Power Off'}
          </button>
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="play_pause" type="button">Play / Pause</button>
        </div>
        ${ent.volumePercent != null ? `
        <div class="slider-row">
          <span class="muted-meta">Volume</span>
          <input type="range" min="0" max="100" value="${ent.volumePercent}" data-vol="${id}" />
          <span class="muted-meta">${ent.volumePercent}%</span>
        </div>` : ''}
      `;
    } else if (ent.domain === 'climate') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="set_temperature" data-val="${(ent.temperature ?? 21) - 1}" type="button">-1°</button>
          <span class="state-badge active-state">${ent.temperature ?? 21}°</span>
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="set_temperature" data-val="${(ent.temperature ?? 21) + 1}" type="button">+1°</button>
        </div>
      `;
    } else if (ent.domain === 'lock') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="lock" type="button">Lock</button>
          <button class="btn-danger btn-sm" data-ent="${id}" data-act="unlock" type="button">Unlock (Auth)</button>
        </div>
      `;
    } else if (ent.domain === 'scene') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-primary btn-sm" data-ent="${id}" data-act="turn_on" type="button">Activate Scene</button>
        </div>
      `;
    } else if (ent.domain === 'cover') {
      controlsHtml = `
        <div class="action-row">
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="open_cover" type="button">Open</button>
          <button class="btn-secondary btn-sm" data-ent="${id}" data-act="close_cover" type="button">Close</button>
        </div>
      `;
    } else if (ent.domain === 'camera') {
      controlsHtml = `<p class="muted-meta">Live camera entity connected in Home Assistant.</p>`;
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
      <p class="device-meta">${escapeHtml(id)}${ent.live ? ' · Live HA' : ' · Demo'}</p>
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

  ui.entityGrid.querySelectorAll('[data-vol]').forEach((slider) => {
    slider.addEventListener('change', () => {
      runDirectTool('control_smart_home', {
        entity_id: slider.getAttribute('data-vol'),
        action: 'set_volume',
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

function renderPersonas(rt, settings) {
  if (!ui.personaGrid) return;
  const activeId = rt?.activePersona?.id || settings?.activePersona || 'jarvis';
  const personas = rt?.personas || [];

  ui.personaGrid.innerHTML = personas
    .map((p) => {
      const isActive = p.id === activeId;
      return `
        <div class="persona-card ${isActive ? 'active-persona' : ''}">
          <div class="device-head">
            <h3 class="device-name">${escapeHtml(p.name)}</h3>
            <span class="state-badge ${isActive ? 'active-state' : ''}">${isActive ? 'Active' : 'Select'}</span>
          </div>
          <p class="persona-tagline">${escapeHtml(p.tagline)}</p>
          <span class="persona-voice">Voice: ${escapeHtml(p.voice)}</span>
          <div class="action-row" style="margin-top: 6px;">
            <button class="${isActive ? 'btn-secondary' : 'btn-primary'} btn-sm" data-pick-persona="${escapeHtml(p.id)}" type="button">
              ${isActive ? 'Current Persona' : `Switch to ${escapeHtml(p.name)}`}
            </button>
          </div>
        </div>`;
    })
    .join('');

  ui.personaGrid.querySelectorAll('[data-pick-persona]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-pick-persona');
      try {
        const res = await apiJson('/api/persona', {
          method: 'POST',
          body: JSON.stringify({ activePersona: id }),
        });
        if (res.state) applyState(res.state);
        showToast(`Active persona: ${res.activePersona?.name || id}`);
        if (res.activePersona?.greeting) speakBritish(res.activePersona.greeting);
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  const cp = settings?.customPersona || {};
  if (ui.customPersonaName && document.activeElement !== ui.customPersonaName) ui.customPersonaName.value = cp.name || 'My Assistant';
  if (ui.customPersonaVoice && document.activeElement !== ui.customPersonaVoice) ui.customPersonaVoice.value = cp.voice || 'Charon';
  if (ui.customPersonaStyle && document.activeElement !== ui.customPersonaStyle) ui.customPersonaStyle.value = cp.ttsStyle || '';
  if (ui.customPersonaGreeting && document.activeElement !== ui.customPersonaGreeting) ui.customPersonaGreeting.value = cp.greeting || '';
  if (ui.customPersonaPrompt && document.activeElement !== ui.customPersonaPrompt) ui.customPersonaPrompt.value = cp.prompt || '';
}

function applyState(state) {
  appState = state;
  const rt = state.runtime || {};
  const owner = state.owner || {};
  const settings = state.settings || {};
  const activePersona = rt.activePersona || { name: 'J.A.R.V.I.S.', voice: 'Charon' };

  if (ui.brandTitle) ui.brandTitle.textContent = activePersona.name;
  document.title = `${activePersona.name} — Personal Voice & Home Command System`;

  ui.engineStatusLabel.textContent = rt.geminiConfigured
    ? `${activePersona.name} · Gemini Live (${rt.geminiModel}) · Voice: ${activePersona.voice}`
    : `${activePersona.name} · Local Mode · Add Gemini Key for Full AI & Studio Voice`;
  ui.geminiBanner.classList.toggle('hidden', Boolean(rt.geminiConfigured));
  ui.brainModeBadge.textContent = rt.geminiConfigured ? `Gemini (${rt.geminiModel})` : 'Local Engine';
  ui.connectedClientsBadge.textContent = `${rt.connectedBrowsers?.total ?? 1} live`;
  ui.haModeBadge.textContent = rt.homeAssistantConfigured
    ? `Live HA (${rt.liveHomeAssistantDevices ?? Object.keys(state.smartHome || {}).length})`
    : 'Demo Mode';
  ui.focusModeValue.textContent = settings.focusMode ? 'Engaged' : 'Off';
  if (ui.smartHomeSub) {
    ui.smartHomeSub.textContent = rt.homeAssistantConfigured
      ? `Connected to Home Assistant (${rt.homeAssistantUrl}) — controlling ${Object.keys(state.smartHome || {}).length} real devices.`
      : 'Demo placeholders shown — connect Home Assistant in Security & Setup to pull your real lights, plugs, TVs, thermostat, locks, and cameras.';
  }

  ui.authDot.className = `status-dot ${owner.authorized ? 'unlocked' : 'locked'}`;
  ui.authStatusText.textContent = owner.authorized
    ? `Authorized (${formatClock(owner.authRemainingSeconds * 1000)})`
    : 'Owner Locked';
  ui.securityAuthState.textContent = owner.authorized
    ? `Unlocked (${owner.authRemainingSeconds}s left)`
    : 'Locked (Safe Mode)';

  if (document.activeElement !== ui.settingOwnerName) ui.settingOwnerName.value = owner.name || 'Sir';
  if (document.activeElement !== ui.settingGeminiModel) ui.settingGeminiModel.value = settings.geminiModel || 'gemini-2.5-flash';
  if (ui.settingTtsVoice && document.activeElement !== ui.settingTtsVoice) {
    ui.settingTtsVoice.value = activePersona.voice || settings.ttsVoice || 'Charon';
  }
  if (document.activeElement !== ui.settingPcMac) ui.settingPcMac.value = settings.pcMacAddress || '';
  if (document.activeElement !== ui.settingHaUrl && rt.homeAssistantUrl) ui.settingHaUrl.value = rt.homeAssistantUrl;

  renderPersonas(rt, settings);
  renderLanConnectPanel(rt);
  renderConversation(state.conversation);
  renderDevices(state.devices, rt.connectedBrowsers);
  renderSmartHome(state.smartHome);
  renderTimers(state.timers);
  renderNotes(state.notes);
  renderAuditLog(state.auditLog);
}

/* Execute live commands targeted at THIS device (Phone / Tablet) */
function handleIncomingDeviceCommand(ev) {
  if (!ev || ev.deviceId !== deviceRole) return;
  const { command, payload } = ev;

  if (command === 'find_phone') {
    playChime(4);
    if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]);
    showToast('J.A.R.V.I.S. LOCATE ALERT: Your phone is right here, Sir!');
    speakBritish('Your phone is right here, Sir!');
    return;
  }

  if ((command === 'send_url' || command === 'open_url') && payload) {
    showToast(`J.A.R.V.I.S. sent link: ${payload}`);
    window.open(payload, '_blank', 'noopener');
    return;
  }

  if (command === 'speak' && payload) {
    showToast(`J.A.R.V.I.S.: ${payload}`);
    speakBritish(payload);
    return;
  }

  if (command === 'notify' && payload) {
    playChime(1);
    showToast(payload);
  }
}

/* Browser Voice Recognition (Push-to-Talk & Hands-Free Wake Word) */
function setupSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    ui.listenBtn.textContent = 'Use Record Audio or Text';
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
      showToast('Microphone blocked — open HTTPS (:8443) on phone/tablet or allow mic in Chrome.');
      wakeWordEnabled = false;
      ui.wakeWordBtn.textContent = 'Hands-Free "Hey Jarvis": Off';
      setVisualMode('standby');
      return;
    }
    if (code !== 'no-speech' && code !== 'aborted') {
      showToast(`Voice notice (${code}) — try Record Audio (Gemini) or Chrome.`);
    }
    restartWakeLoopSoon();
    if (!wakeWordEnabled) setVisualMode('standby');
  };
  recognition.onend = () => {
    if (wakeWordEnabled && !isSpeaking) {
      restartWakeLoopSoon();
    } else if (visualMode === 'listening') {
      setVisualMode('standby');
    }
  };
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    if (!transcript) return;
    if (wakeWordEnabled) {
      const wakeMatch = transcript.match(/^(?:hey\s+|ok\s+|okay\s+)?jarvis[\s,:-]*(.*)$/i);
      if (!wakeMatch) return;
      const command = wakeMatch[1]?.trim() || 'Hello Jarvis';
      sendChatMessage(command);
    } else {
      sendChatMessage(transcript);
    }
  };
}

/* Universal Audio Recorder -> Gemini /api/voice (Works on iOS Safari, Chrome, Android, Mac, Windows) */
async function toggleAudioRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    ui.recordAudioBtn.textContent = 'Record Audio (Gemini)';
    ui.recordAudioBtn.classList.remove('btn-recording');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast('Microphone requires HTTPS (:8443) on phone/tablet or 127.0.0.1 on this Mac.');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
    mediaRecorder = new MediaRecorder(stream, { mimeType });
    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recordedChunks, { type: mimeType });
      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = String(reader.result || '').split(',')[1] || '';
        if (!base64) return;
        setVisualMode('thinking');
        try {
          const data = await apiJson('/api/voice', {
            method: 'POST',
            body: JSON.stringify({ audioBase64: base64, mimeType }),
          });
          if (data.state) applyState(data.state);
          if (data.message?.text) speakBritish(data.message.text);
          else {
            showToast('No speech detected — please try again.');
            setVisualMode('standby');
          }
        } catch (err) {
          showToast(err.message);
          setVisualMode('standby');
        }
      };
      reader.readAsDataURL(blob);
    };
    mediaRecorder.start();
    setVisualMode('listening');
    ui.recordAudioBtn.textContent = 'Stop & Send Voice';
    ui.recordAudioBtn.classList.add('btn-recording');
  } catch {
    showToast('Microphone permission denied — allow mic access in browser settings.');
  }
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

    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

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

    const innerR = 68 + Math.sin(phase) * (visualMode === 'standby' ? 1.8 : 4.5);
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2;
    ctx.stroke();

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

ui.bannerGoSetupBtn.addEventListener('click', () => {
  document.getElementById('tabSecurity').click();
  ui.settingGeminiKey.focus();
});

ui.deviceRoleSelect.addEventListener('change', () => {
  deviceRole = ui.deviceRoleSelect.value;
  try {
    localStorage.setItem('jarvis_device_role', deviceRole);
  } catch {
    // ignore
  }
  showToast(`Device identified as: ${deviceRole.toUpperCase()}`);
  connectEventStream();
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
    showToast('Hands-free listening active — say "Hey Jarvis" followed by your command.');
  } else {
    recognition.stop();
    setVisualMode('standby');
  }
});

ui.recordAudioBtn.addEventListener('click', () => toggleAudioRecording());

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
  runDirectTool('save_note', { text, send_to_phone: true }, 'Note saved and synced.');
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
    ttsVoice: ui.settingTtsVoice ? ui.settingTtsVoice.value : 'Charon',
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
    if (data.haSync?.ok) {
      ui.settingsFeedback.textContent = `Saved & synced ${data.haSync.count} real HA devices`;
      showToast(`Connected to Home Assistant! Synced ${data.haSync.count} real devices.`);
    } else if (data.haSync && !data.haSync.ok) {
      ui.settingsFeedback.textContent = 'Saved (HA sync error)';
      showToast(`Home Assistant sync error: ${data.haSync.error}`);
    } else {
      ui.settingsFeedback.textContent = 'Saved to .env';
      showToast('Configuration saved permanently.');
    }
    setTimeout(() => (ui.settingsFeedback.textContent = ''), 4000);
  } catch (err) {
    showToast(err.message);
  }
});

ui.syncHaBtn?.addEventListener('click', async () => {
  showToast('Syncing real devices from Home Assistant...');
  try {
    const res = await apiJson('/api/ha/sync', { method: 'POST' });
    if (res.state) applyState(res.state);
    showToast(`Synced ${res.count} real Home Assistant devices.`);
  } catch (err) {
    showToast(err.message);
  }
});

ui.testGeminiBtn.addEventListener('click', async () => {
  ui.settingsFeedback.textContent = 'Testing Gemini...';
  try {
    const res = await apiJson('/api/gemini/test', {
      method: 'POST',
      body: JSON.stringify({
        geminiApiKey: ui.settingGeminiKey.value.trim() || undefined,
        geminiModel: ui.settingGeminiModel.value.trim() || undefined,
      }),
    });
    ui.settingsFeedback.textContent = `Connected (${res.model})`;
    showToast(`Gemini Connected: ${res.reply}`);
    speakBritish(res.reply);
  } catch (err) {
    ui.settingsFeedback.textContent = 'Connection failed';
    showToast(err.message);
  }
});

ui.testVoiceBtn?.addEventListener('click', () => {
  const persona = appState?.runtime?.activePersona;
  speakBritish(
    persona?.greeting ||
      `Good day, ${appState?.owner?.name || 'Sir'}. All home systems, studio voice synthesis, and connected devices are online and at your command.`,
  );
});

ui.customPersonaForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await apiJson('/api/persona', {
      method: 'POST',
      body: JSON.stringify({
        activePersona: 'custom',
        customPersona: {
          name: ui.customPersonaName.value.trim(),
          voice: ui.customPersonaVoice.value,
          ttsStyle: ui.customPersonaStyle.value.trim(),
          greeting: ui.customPersonaGreeting.value.trim(),
          prompt: ui.customPersonaPrompt.value.trim(),
        },
      }),
    });
    if (res.state) applyState(res.state);
    ui.personaFeedback.textContent = `Activated ${res.activePersona?.name || 'Custom Persona'}`;
    showToast(`Custom persona "${res.activePersona?.name}" is now active!`);
    if (res.activePersona?.greeting) speakBritish(res.activePersona.greeting);
    setTimeout(() => (ui.personaFeedback.textContent = ''), 3500);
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
  if (eventSource) {
    try {
      eventSource.close();
    } catch {
      // ignore
    }
  }
  const qs = new URLSearchParams({ device: deviceRole, name: `${deviceRole}-browser` });
  eventSource = new EventSource(`/api/events?${qs.toString()}`);
  eventSource.addEventListener('state', (ev) => {
    try {
      applyState(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });
  eventSource.addEventListener('device_command', (ev) => {
    try {
      handleIncomingDeviceCommand(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });
  eventSource.addEventListener('timers_completed', (ev) => {
    try {
      const done = JSON.parse(ev.data);
      playChime(2);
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
