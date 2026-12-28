import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { processJarvisInput, testGeminiConnection, transcribeAudioWithGemini } from './brain.mjs';
import { HomeAssistantBridge } from './home-assistant.mjs';
import { getLanUrls } from './host-control.mjs';
import { listPersonas, resolveActivePersona } from './personas.mjs';
import { JarvisStore } from './store.mjs';
import { ensureLocalTlsCert } from './tls.mjs';
import { executeJarvisTool } from './tools.mjs';
import { synthesizeGeminiSpeech } from './tts.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT_DIR, 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function loadDotEnv(envPath) {
  try {
    const content = await fs.readFile(envPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env is optional
  }
}

async function persistDotEnvUpdates(envPath, updates) {
  const entries = Object.entries(updates).filter(([, v]) => typeof v === 'string');
  if (entries.length === 0) return;
  let lines = [];
  try {
    lines = (await fs.readFile(envPath, 'utf8')).split(/\r?\n/);
  } catch {
    lines = ['# J.A.R.V.I.S. Local Configuration'];
  }
  const map = new Map(entries);
  const seen = new Set();
  const nextLines = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && map.has(m[1])) {
      seen.add(m[1]);
      return `${m[1]}=${map.get(m[1])}`;
    }
    return line;
  });
  for (const [k, v] of map.entries()) {
    if (!seen.has(k)) nextLines.push(`${k}=${v}`);
  }
  await fs.writeFile(envPath, `${nextLines.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 512 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

export async function createJarvisApp(options = {}) {
  const envPath = options.envPath || path.join(ROOT_DIR, '.env');
  const shouldPersistEnv = options.persistEnv !== false;
  const dryRunHost = options.dryRunHost === true;
  if (shouldPersistEnv) {
    await loadDotEnv(envPath);
  }
  const env = { ...process.env, ...(options.env || {}) };
  const statePath = options.statePath || path.join(ROOT_DIR, 'data', 'jarvis-state.json');
  const httpPort = Number(options.port ?? env.JARVIS_PORT ?? 8787);
  const httpsPort = Number(options.httpsPort ?? env.JARVIS_HTTPS_PORT ?? 8443);

  const store = new JarvisStore(statePath, env);
  await store.load();

  const haBridge = new HomeAssistantBridge(env);
  let geminiApiKey = (env.GEMINI_API_KEY || '').trim();
  let httpsActivePort = null;
  let liveHaSyncedCount = 0;

  if (!store.state.settings.ttsVoice) {
    store.state.settings.ttsVoice = env.JARVIS_TTS_VOICE || 'Charon';
  }

  const syncRealHomeAssistantDevices = async () => {
    if (!haBridge.isConfigured()) {
      return { ok: false, error: 'Home Assistant not configured yet.' };
    }
    const sync = await haBridge.syncEntities();
    if (sync.ok) {
      store.state.smartHome = sync.entities;
      liveHaSyncedCount = sync.count;
      store.recordAudit('home_assistant', 'ha_sync', `Synced ${sync.count} real device(s) from Home Assistant.`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot(getRuntimeInfo()));
    }
    return sync;
  };

  // Track live browser SSE clients by device role (pc / phone / tablet)
  const sseClients = new Map(); // res -> { device, name, connectedAt }

  const getConnectedDevicesSummary = () => {
    const counts = { pc: 0, phone: 0, tablet: 0 };
    const list = [];
    for (const meta of sseClients.values()) {
      if (counts[meta.device] !== undefined) counts[meta.device] += 1;
      list.push(meta);
    }
    return { counts, total: list.length, clients: list };
  };

  const getRuntimeInfo = () => {
    const activePersona = resolveActivePersona(store.state.settings, store.state.owner.name);
    return {
      geminiConfigured: Boolean(geminiApiKey),
      geminiModel: store.state.settings.geminiModel,
      ttsVoice: activePersona.voice || store.state.settings.ttsVoice || 'Charon',
      activePersona,
      personas: listPersonas(store.state.settings, store.state.owner.name),
      homeAssistantConfigured: haBridge.isConfigured(),
      homeAssistantUrl: haBridge.baseUrl || null,
      liveHomeAssistantDevices: liveHaSyncedCount,
      lan: getLanUrls(httpPort, httpsActivePort),
      httpsEnabled: Boolean(httpsActivePort),
      httpsPort: httpsActivePort,
      connectedBrowsers: getConnectedDevicesSummary(),
      hostControlEnabled: !dryRunHost,
      version: '2.2.0',
    };
  };

  if (haBridge.isConfigured()) {
    syncRealHomeAssistantDevices().catch(() => {});
  }

  const broadcastSse = (eventType, data) => {
    const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients.keys()) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  store.subscribe((eventType, payload) => {
    if (eventType === 'state') {
      broadcastSse('state', store.getPublicSnapshot(getRuntimeInfo()));
    } else {
      broadcastSse(eventType, payload);
    }
  });

  const tickInterval = setInterval(() => {
    store.tickTimers();
    store.isOwnerAuthorized();
  }, 1000);
  tickInterval.unref();

  const requestHandler = async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    try {
      if (pathname === '/favicon.ico' && req.method === 'GET') {
        res.writeHead(204);
        return res.end();
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        const haStatus = await haBridge.checkConnection();
        return sendJson(res, 200, {
          ok: true,
          service: 'jarvis-core',
          runtime: getRuntimeInfo(),
          homeAssistant: haStatus,
        });
      }

      if (pathname === '/api/state' && req.method === 'GET') {
        return sendJson(res, 200, store.getPublicSnapshot(getRuntimeInfo()));
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        const rawDevice = (url.searchParams.get('device') || 'pc').toLowerCase();
        const device = ['pc', 'phone', 'tablet'].includes(rawDevice) ? rawDevice : 'pc';
        const name = (url.searchParams.get('name') || device).slice(0, 48);

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        sseClients.set(res, { device, name, connectedAt: new Date().toISOString() });
        if (store.state.devices[device]) {
          store.state.devices[device].status = 'online';
          store.state.devices[device].lastSeen = Date.now();
        }
        const snap = store.getPublicSnapshot(getRuntimeInfo());
        res.write(`event: state\ndata: ${JSON.stringify(snap)}\n\n`);
        broadcastSse('state', snap);

        // Keep-alive heartbeat every 25s so mobile browsers never drop SSE silently
        const hb = setInterval(() => {
          try {
            res.write(': heartbeat\n\n');
          } catch {
            clearInterval(hb);
          }
        }, 25000);
        hb.unref();

        req.on('close', () => {
          clearInterval(hb);
          sseClients.delete(res);
          broadcastSse('state', store.getPublicSnapshot(getRuntimeInfo()));
        });
        return;
      }

      if (pathname === '/api/chat' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, error: 'Missing text' });
        const reply = await processJarvisInput(text, { store, haBridge, geminiApiKey, dryRunHost });
        return sendJson(res, 200, {
          ok: true,
          ...reply,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/voice' && req.method === 'POST') {
        const body = await readJsonBody(req, 5 * 1024 * 1024);
        const audioBase64 = String(body.audioBase64 || '').trim();
        const mimeType = String(body.mimeType || 'audio/webm').trim();
        if (!audioBase64) return sendJson(res, 400, { ok: false, error: 'Missing audioBase64' });
        if (!geminiApiKey) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Add your Google Gemini API key in Security & Setup to use recorded voice transcription.',
          });
        }
        const transcript = await transcribeAudioWithGemini(
          audioBase64,
          mimeType,
          geminiApiKey,
          store.state.settings.geminiModel,
        );
        if (!transcript) {
          return sendJson(res, 200, {
            ok: true,
            transcript: '',
            message: null,
            state: store.getPublicSnapshot(getRuntimeInfo()),
          });
        }
        const reply = await processJarvisInput(transcript, { store, haBridge, geminiApiKey, dryRunHost });
        return sendJson(res, 200, {
          ok: true,
          transcript,
          ...reply,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/tts' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, error: 'Missing text' });
        if (!geminiApiKey) {
          return sendJson(res, 400, { ok: false, error: 'Gemini API key required for studio TTS.' });
        }
        const activePersona = resolveActivePersona(store.state.settings, store.state.owner.name);
        const tts = await synthesizeGeminiSpeech(text, {
          geminiApiKey,
          voiceName: body.voiceName || activePersona.voice || 'Charon',
          ttsStyle: body.ttsStyle || activePersona.ttsStyle,
        });
        if (!tts.ok) {
          return sendJson(res, 502, { ok: false, error: tts.error });
        }
        res.writeHead(200, {
          'Content-Type': tts.mimeType,
          'Content-Length': tts.audioBuffer.length,
          'Cache-Control': 'no-store',
        });
        return res.end(tts.audioBuffer);
      }

      if (pathname === '/api/persona' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (typeof body.activePersona === 'string' && body.activePersona.trim()) {
          store.state.settings.activePersona = body.activePersona.trim().slice(0, 32);
          delete store.state.settings.ttsVoiceOverride;
        }
        if (body.customPersona && typeof body.customPersona === 'object') {
          const prev = store.state.settings.customPersona || {};
          store.state.settings.customPersona = {
            ...prev,
            name: String(body.customPersona.name ?? prev.name ?? 'My Assistant').trim().slice(0, 32),
            voice: String(body.customPersona.voice ?? prev.voice ?? 'Charon').trim().slice(0, 32),
            ttsStyle: String(body.customPersona.ttsStyle ?? prev.ttsStyle ?? 'warm, clear personal assistant voice').trim().slice(0, 140),
            greeting: String(body.customPersona.greeting ?? prev.greeting ?? 'Hello {owner}, I am ready to help.').trim().slice(0, 200),
            prompt: String(body.customPersona.prompt ?? prev.prompt ?? '').trim().slice(0, 800),
          };
        }
        const active = resolveActivePersona(store.state.settings, store.state.owner.name);
        store.state.settings.ttsVoice = active.voice;
        store.recordAudit('persona', 'switch_persona', `Switched persona to ${active.name} (${active.id}, voice: ${active.voice}).`);
        const greetingMsg = store.addMessage('assistant', active.greeting, []);
        store.scheduleSave();
        const snapshot = store.getPublicSnapshot(getRuntimeInfo());
        store.emit('state', snapshot);
        return sendJson(res, 200, { ok: true, activePersona: active, message: greetingMsg, state: snapshot });
      }

      if (pathname === '/api/ha/sync' && req.method === 'POST') {
        const sync = await syncRealHomeAssistantDevices();
        return sendJson(res, sync.ok ? 200 : 400, {
          ...sync,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/gemini/test' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const keyToTest = (body.geminiApiKey || geminiApiKey || '').trim();
        const modelToTest = (body.geminiModel || store.state.settings.geminiModel || 'gemini-2.5-flash').trim();
        const result = await testGeminiConnection(keyToTest, modelToTest);
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (pathname === '/api/tool' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const toolName = String(body.name || '').trim();
        if (!toolName) return sendJson(res, 400, { ok: false, error: 'Missing tool name' });
        const result = await executeJarvisTool(toolName, body.args || {}, { store, haBridge, dryRunHost });
        return sendJson(res, 200, {
          ok: true,
          result,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/auth/verify' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ok = store.verifyPassphrase(body.passphrase || '');
        return sendJson(res, ok ? 200 : 403, {
          ok,
          authorized: store.isOwnerAuthorized(),
          authRemainingSeconds: store.getAuthRemainingSeconds(),
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/auth/lock' && req.method === 'POST') {
        store.lockOwner('hud');
        return sendJson(res, 200, {
          ok: true,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/auth/passphrase' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (!store.verifyPassphrase(body.currentPassphrase || '')) {
          return sendJson(res, 403, { ok: false, error: 'Current passphrase is incorrect.' });
        }
        store.updatePassphrase(body.newPassphrase || '');
        if (shouldPersistEnv) {
          await persistDotEnvUpdates(envPath, { JARVIS_PASSPHRASE: String(body.newPassphrase).trim() });
        }
        return sendJson(res, 200, {
          ok: true,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/settings' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const envUpdates = {};
        if (typeof body.ownerName === 'string' && body.ownerName.trim()) {
          store.state.owner.name = body.ownerName.trim().slice(0, 32);
          envUpdates.JARVIS_OWNER_NAME = store.state.owner.name;
        }
        if (typeof body.pcMacAddress === 'string' && body.pcMacAddress.trim()) {
          store.state.settings.pcMacAddress = body.pcMacAddress.trim().slice(0, 32);
          envUpdates.JARVIS_PC_MAC = store.state.settings.pcMacAddress;
        }
        if (typeof body.briefingTime === 'string' && /^\d{2}:\d{2}$/.test(body.briefingTime)) {
          store.state.settings.briefingTime = body.briefingTime;
        }
        if (typeof body.morningBriefingEnabled === 'boolean') {
          store.state.settings.morningBriefingEnabled = body.morningBriefingEnabled;
        }
        if (typeof body.focusMode === 'boolean') {
          await executeJarvisTool('set_focus_mode', { enabled: body.focusMode }, { store, haBridge, dryRunHost });
        }
        if (typeof body.geminiModel === 'string' && body.geminiModel.trim()) {
          store.state.settings.geminiModel = body.geminiModel.trim().slice(0, 64);
          envUpdates.GEMINI_MODEL = store.state.settings.geminiModel;
        }
        if (typeof body.ttsVoice === 'string' && body.ttsVoice.trim()) {
          store.state.settings.ttsVoice = body.ttsVoice.trim().slice(0, 32);
          store.state.settings.ttsVoiceOverride = store.state.settings.ttsVoice;
          envUpdates.JARVIS_TTS_VOICE = store.state.settings.ttsVoice;
        }
        if (typeof body.geminiApiKey === 'string') {
          geminiApiKey = body.geminiApiKey.trim();
          envUpdates.GEMINI_API_KEY = geminiApiKey;
        }
        let haChanged = false;
        if (typeof body.homeAssistantUrl === 'string' || typeof body.homeAssistantToken === 'string') {
          haBridge.configure(
            body.homeAssistantUrl ?? haBridge.baseUrl,
            body.homeAssistantToken ?? haBridge.token,
          );
          if (typeof body.homeAssistantUrl === 'string') envUpdates.HA_URL = haBridge.baseUrl;
          if (typeof body.homeAssistantToken === 'string') envUpdates.HA_TOKEN = haBridge.token;
          haChanged = true;
        }
        if (shouldPersistEnv) {
          await persistDotEnvUpdates(envPath, envUpdates);
        }
        let haSync = null;
        if (haChanged && haBridge.isConfigured()) {
          haSync = await syncRealHomeAssistantDevices();
        }
        store.recordAudit('settings', 'update_settings', 'Updated J.A.R.V.I.S. configuration.');
        store.scheduleSave();
        const snapshot = store.getPublicSnapshot(getRuntimeInfo());
        store.emit('state', snapshot);
        return sendJson(res, 200, { ok: true, haSync, state: snapshot });
      }

      if (pathname.startsWith('/api/notes/') && req.method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/notes/'.length));
        store.deleteNote(id);
        return sendJson(res, 200, { ok: true, state: store.getPublicSnapshot(getRuntimeInfo()) });
      }

      if (pathname.startsWith('/api/timers/') && req.method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/timers/'.length));
        store.cancelTimer(id);
        return sendJson(res, 200, { ok: true, state: store.getPublicSnapshot(getRuntimeInfo()) });
      }

      if ((pathname === '/api/device/heartbeat' || pathname === '/api/device/poll') && req.method === 'POST') {
        const token = req.headers['x-jarvis-device-token'] || '';
        if (!store.verifyDeviceToken(token)) {
          store.recordAudit('device_api', 'auth_denied', 'Rejected device agent with invalid token.', 'denied');
          return sendJson(res, 401, { ok: false, error: 'Invalid device token.' });
        }
        const body = await readJsonBody(req);
        const deviceId = String(body.deviceId || 'pc').trim();
        if (!store.state.devices[deviceId]) {
          store.state.devices[deviceId] = {
            id: deviceId,
            name: body.name || deviceId,
            type: body.type || 'pc',
            status: 'online',
            pendingCommands: [],
          };
        }
        const dev = store.state.devices[deviceId];
        dev.status = body.status || 'online';
        dev.lastSeen = Date.now();
        if (body.name) dev.name = String(body.name).slice(0, 64);
        if (body.os) dev.os = String(body.os).slice(0, 64);
        if (typeof body.cpuPercent === 'number') dev.cpuPercent = Math.round(body.cpuPercent);
        if (typeof body.memoryPercent === 'number') dev.memoryPercent = Math.round(body.memoryPercent);
        if (typeof body.batteryPercent === 'number') dev.batteryPercent = Math.round(body.batteryPercent);

        const commands = pathname === '/api/device/poll' ? store.pullDeviceCommands(deviceId) : [];
        store.scheduleSave();
        store.emit('state', store.getPublicSnapshot(getRuntimeInfo()));
        return sendJson(res, 200, { ok: true, deviceId, commands });
      }

      // Static web UI files
      if (req.method === 'GET') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(WEB_DIR, relPath);
        if (!resolved.startsWith(WEB_DIR)) {
          return sendJson(res, 403, { ok: false, error: 'Forbidden' });
        }
        try {
          const fileData = await fs.readFile(resolved);
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
          });
          return res.end(fileData);
        } catch (err) {
          if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
            return sendJson(res, 500, {
              ok: false,
              error: `Permission denied reading ${relPath} (${err.code}). Re-run ./scripts/install_always_on_mac.sh to run from ~/.jarvis-home-assistant outside ~/Desktop.`,
            });
          }
          return sendJson(res, 404, { ok: false, error: 'Not found' });
        }
      }

      return sendJson(res, 404, { ok: false, error: 'Route not found' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  };

  const server = http.createServer(requestHandler);
  let httpsServer = null;

  const startHttpsIfEnabled = async (host = '0.0.0.0') => {
    if (options.enableHttps === false || env.JARVIS_DISABLE_HTTPS === '1') return null;
    const lan = getLanUrls(httpPort);
    const tlsDir = path.join(path.dirname(statePath), 'tls');
    const certInfo = await ensureLocalTlsCert(tlsDir, lan.ips);
    if (!certInfo.ok) {
      return null;
    }
    httpsServer = https.createServer({ key: certInfo.key, cert: certInfo.cert }, requestHandler);
    await new Promise((resolve, reject) => {
      httpsServer.once('error', reject);
      httpsServer.listen(httpsPort, host, () => {
        httpsActivePort = httpsServer.address().port;
        resolve();
      });
    }).catch(() => {
      httpsServer = null;
      httpsActivePort = null;
    });
    return httpsActivePort;
  };

  return {
    server,
    startHttpsIfEnabled,
    getHttpsPort: () => httpsActivePort,
    store,
    haBridge,
    close: () =>
      new Promise((resolve) => {
        clearInterval(tickInterval);
        for (const client of sseClients.keys()) {
          try {
            client.end();
          } catch {
            // ignore
          }
        }
        sseClients.clear();
        const closeHttps = httpsServer ? new Promise((r) => httpsServer.close(() => r())) : Promise.resolve();
        closeHttps.then(() => server.close(() => resolve()));
      }),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.JARVIS_PORT || 8787);
  const host = process.env.JARVIS_HOST || '0.0.0.0';
  const app = await createJarvisApp({ port });
  app.server.listen(port, host, async () => {
    const tlsPort = await app.startHttpsIfEnabled(host);
    const lan = getLanUrls(port, tlsPort);
    console.log(`[J.A.R.V.I.S.] Core v2.0 online`);
    console.log(`  - This Mac/PC:       http://127.0.0.1:${port}`);
    for (const u of lan.httpUrls) {
      console.log(`  - LAN (HTTP):        ${u}`);
    }
    for (const u of lan.httpsUrls) {
      console.log(`  - Phone/Tablet Mic:  ${u}  (accept local cert once for voice mic)`);
    }
  });
}
