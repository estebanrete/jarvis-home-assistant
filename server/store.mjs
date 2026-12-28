import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_AUTH_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export function hashSecret(secret) {
  return crypto.createHash('sha256').update(String(secret).trim().toLowerCase()).digest('hex');
}

export function timingSafeCompareHash(candidatePlain, expectedHashHex) {
  const candidateHash = Buffer.from(hashSecret(candidatePlain), 'hex');
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (candidateHash.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(candidateHash, expectedBuf);
}

export function createInitialState(env = process.env) {
  const defaultPassphrase = env.JARVIS_PASSPHRASE || 'protocol alpha';
  const defaultDeviceToken = env.JARVIS_DEVICE_TOKEN || 'jarvis-local-device-token';
  return {
    owner: {
      name: env.JARVIS_OWNER_NAME || 'Sir',
      passphraseHash: hashSecret(defaultPassphrase),
      authorizedUntil: 0,
      deviceTokenHash: hashSecret(defaultDeviceToken),
    },
    settings: {
      focusMode: false,
      morningBriefingEnabled: true,
      briefingTime: '07:30',
      pcMacAddress: env.JARVIS_PC_MAC || 'AA:BB:CC:DD:EE:FF',
      wakeWord: 'Hey Jarvis',
      voiceLocale: 'en-GB',
      geminiModel: env.GEMINI_MODEL || 'gemini-2.5-flash',
      activePersona: 'jarvis',
      ttsVoice: env.JARVIS_TTS_VOICE || 'Charon',
      customPersona: {
        name: 'My Assistant',
        voice: 'Charon',
        ttsStyle: 'warm, clear, natural personal assistant voice',
        greeting: 'Hello {owner}, I am ready whenever you need me.',
        prompt: 'You are a loyal, intelligent personal home assistant tailored to the owner. Be clear, helpful, and natural.',
      },
    },
    smartHome: {
      'light.living_room': { name: 'Living Room Lights', domain: 'light', state: 'on', brightness: 75 },
      'light.office_desk': { name: 'Office Desk Lamp', domain: 'light', state: 'on', brightness: 100 },
      'light.bedroom': { name: 'Bedroom Lights', domain: 'light', state: 'off', brightness: 0 },
      'climate.home': { name: 'Home Thermostat', domain: 'climate', state: 'heat', temperature: 21 },
      'lock.front_door': { name: 'Front Door Lock', domain: 'lock', state: 'locked' },
      'switch.echo_jarvis_do_not_disturb': { name: 'Echo Do Not Disturb', domain: 'switch', state: 'off' },
    },
    devices: {
      echo: {
        id: 'echo',
        name: 'Echo J.A.R.V.I.S.',
        type: 'echo',
        status: 'ready',
        bluetoothPhone: 'Owner Phone (HFP + A2DP)',
        lastSeen: Date.now(),
      },
      pc: {
        id: 'pc',
        name: 'Primary Workstation',
        type: 'pc',
        status: 'standby',
        os: 'Windows / Linux / macOS',
        cpuPercent: null,
        memoryPercent: null,
        lastSeen: null,
        pendingCommands: [],
      },
      tablet: {
        id: 'tablet',
        name: 'Desk HUD Tablet',
        type: 'tablet',
        status: 'ready',
        screenOn: true,
        lastSeen: Date.now(),
        pendingCommands: [],
      },
      phone: {
        id: 'phone',
        name: 'Owner Phone',
        type: 'phone',
        status: 'connected',
        batteryPercent: 86,
        lastSeen: Date.now(),
        pendingCommands: [],
      },
    },
    notes: [
      {
        id: 'note-welcome',
        text: 'J.A.R.V.I.S. core initialized. Update your secret passphrase in Security & Setup.',
        createdAt: new Date().toISOString(),
      },
    ],
    timers: [],
    conversation: [
      {
        id: 'msg-boot',
        role: 'assistant',
        text: 'Good day, Sir. J.A.R.V.I.S. is online and standing by for your instructions.',
        timestamp: new Date().toISOString(),
        toolsUsed: [],
      },
    ],
    auditLog: [
      {
        id: 'audit-boot',
        timestamp: new Date().toISOString(),
        actor: 'system',
        action: 'boot',
        detail: 'J.A.R.V.I.S. core initialized in safe owner-locked mode.',
        status: 'ok',
      },
    ],
  };
}

export class JarvisStore {
  constructor(filePath, env = process.env) {
    this.filePath = filePath;
    this.env = env;
    this.state = createInitialState(env);
    this.listeners = new Set();
    this.saveTimer = null;
  }

  async load() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const base = createInitialState(this.env);
      this.state = {
        ...base,
        ...parsed,
        owner: { ...base.owner, ...(parsed.owner || {}) },
        settings: { ...base.settings, ...(parsed.settings || {}) },
        smartHome: { ...base.smartHome, ...(parsed.smartHome || {}) },
        devices: { ...base.devices, ...(parsed.devices || {}) },
      };
      // If env explicitly sets a passphrase or device token, keep them honored
      if (this.env.JARVIS_PASSPHRASE) {
        this.state.owner.passphraseHash = hashSecret(this.env.JARVIS_PASSPHRASE);
      }
      if (this.env.JARVIS_DEVICE_TOKEN) {
        this.state.owner.deviceTokenHash = hashSecret(this.env.JARVIS_DEVICE_TOKEN);
      }
    } catch {
      await this.saveNow();
    }
    return this.state;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(eventType, payload) {
    for (const fn of this.listeners) {
      try {
        fn(eventType, payload);
      } catch {
        // Ignore broken SSE client streams
      }
    }
  }

  scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveNow().catch(() => {});
    }, 150);
  }

  async saveNow() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    await fs.rename(tmp, this.filePath);
  }

  isOwnerAuthorized() {
    if (this.state.owner.authorizedUntil > Date.now()) {
      return true;
    }
    if (this.state.owner.authorizedUntil !== 0) {
      this.state.owner.authorizedUntil = 0;
      this.recordAudit('system', 'auth_relock', 'Owner authorization automatically re-locked after timeout.');
      this.scheduleSave();
      this.emit('state', this.getPublicSnapshot());
    }
    return false;
  }

  getAuthRemainingSeconds() {
    const remaining = this.state.owner.authorizedUntil - Date.now();
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  }

  authorizeOwner(durationMs = DEFAULT_AUTH_DURATION_MS, actor = 'owner') {
    this.state.owner.authorizedUntil = Date.now() + durationMs;
    this.recordAudit(actor, 'auth_unlock', `Owner authorization unlocked for ${Math.round(durationMs / 1000)}s.`);
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
    return this.getAuthRemainingSeconds();
  }

  lockOwner(actor = 'owner') {
    this.state.owner.authorizedUntil = 0;
    this.recordAudit(actor, 'auth_lock', 'Owner authorization locked.');
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
  }

  verifyPassphrase(passphrase) {
    if (!passphrase || typeof passphrase !== 'string') return false;
    const valid = timingSafeCompareHash(passphrase, this.state.owner.passphraseHash);
    if (valid) {
      this.authorizeOwner(DEFAULT_AUTH_DURATION_MS, 'voice_passphrase');
      return true;
    }
    this.recordAudit('voice_passphrase', 'auth_failed', 'Rejected invalid voice passphrase attempt.', 'denied');
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
    return false;
  }

  updatePassphrase(newPassphrase) {
    if (!newPassphrase || newPassphrase.trim().length < 4) {
      throw new Error('Passphrase must be at least 4 characters.');
    }
    this.state.owner.passphraseHash = hashSecret(newPassphrase);
    this.recordAudit('owner', 'passphrase_changed', 'Owner voice passphrase updated.');
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
  }

  verifyDeviceToken(token) {
    if (!token || typeof token !== 'string') return false;
    return timingSafeCompareHash(token, this.state.owner.deviceTokenHash);
  }

  recordAudit(actor, action, detail, status = 'ok') {
    const entry = {
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      actor,
      action,
      detail: String(detail).slice(0, 280),
      status,
    };
    this.state.auditLog.unshift(entry);
    if (this.state.auditLog.length > 80) {
      this.state.auditLog.length = 80;
    }
    return entry;
  }

  addMessage(role, text, toolsUsed = []) {
    const msg = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role,
      text,
      timestamp: new Date().toISOString(),
      toolsUsed,
    };
    this.state.conversation.push(msg);
    if (this.state.conversation.length > 60) {
      this.state.conversation = this.state.conversation.slice(-60);
    }
    this.scheduleSave();
    this.emit('message', msg);
    return msg;
  }

  addNote(text) {
    const note = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: String(text).trim().slice(0, 255),
      createdAt: new Date().toISOString(),
    };
    this.state.notes.unshift(note);
    if (this.state.notes.length > 40) this.state.notes.length = 40;
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
    return note;
  }

  deleteNote(id) {
    this.state.notes = this.state.notes.filter((n) => n.id !== id);
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
  }

  addTimer(label, durationSeconds) {
    const now = Date.now();
    const timer = {
      id: `timer-${now}-${Math.random().toString(36).slice(2, 6)}`,
      label: (label || 'Timer').trim().slice(0, 60),
      durationSeconds: Math.max(1, Math.round(durationSeconds)),
      startedAt: now,
      endsAt: now + Math.max(1, Math.round(durationSeconds)) * 1000,
      completed: false,
    };
    this.state.timers.push(timer);
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
    return timer;
  }

  cancelTimer(id) {
    this.state.timers = this.state.timers.filter((t) => t.id !== id);
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
  }

  tickTimers() {
    const now = Date.now();
    let changed = false;
    const completedNow = [];
    for (const timer of this.state.timers) {
      if (!timer.completed && now >= timer.endsAt) {
        timer.completed = true;
        changed = true;
        completedNow.push(timer);
        this.recordAudit('timer', 'timer_complete', `Timer completed: ${timer.label}`);
      }
    }
    if (changed) {
      this.scheduleSave();
      this.emit('timers_completed', completedNow);
      this.emit('state', this.getPublicSnapshot());
    }
    return completedNow;
  }

  queueDeviceCommand(deviceId, command, payload = '') {
    const device = this.state.devices[deviceId];
    if (!device) return null;
    if (!Array.isArray(device.pendingCommands)) device.pendingCommands = [];
    const cmdObj = {
      id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      command,
      payload,
      createdAt: new Date().toISOString(),
    };
    device.pendingCommands.push(cmdObj);
    if (device.pendingCommands.length > 20) {
      device.pendingCommands = device.pendingCommands.slice(-20);
    }
    this.scheduleSave();
    this.emit('device_command', { deviceId, ...cmdObj });
    this.emit('state', this.getPublicSnapshot());
    return cmdObj;
  }

  pullDeviceCommands(deviceId) {
    const device = this.state.devices[deviceId];
    if (!device || !Array.isArray(device.pendingCommands)) return [];
    const pulled = [...device.pendingCommands];
    device.pendingCommands = [];
    this.scheduleSave();
    this.emit('state', this.getPublicSnapshot());
    return pulled;
  }

  getPublicSnapshot(runtimeInfo = {}) {
    const authorized = this.isOwnerAuthorized();
    return {
      owner: {
        name: this.state.owner.name,
        authorized,
        authRemainingSeconds: this.getAuthRemainingSeconds(),
      },
      settings: this.state.settings,
      smartHome: this.state.smartHome,
      devices: this.state.devices,
      notes: this.state.notes,
      timers: this.state.timers,
      conversation: this.state.conversation,
      auditLog: this.state.auditLog,
      runtime: runtimeInfo,
    };
  }
}
