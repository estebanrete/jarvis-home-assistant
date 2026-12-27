import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { processJarvisInput } from './brain.mjs';
import { HomeAssistantBridge } from './home-assistant.mjs';
import { JarvisStore } from './store.mjs';
import { executeJarvisTool } from './tools.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT_DIR, 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 256 * 1024) {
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
  if (shouldPersistEnv) {
    await loadDotEnv(envPath);
  }
  const env = { ...process.env, ...(options.env || {}) };
  const statePath = options.statePath || path.join(ROOT_DIR, 'data', 'jarvis-state.json');

  const store = new JarvisStore(statePath, env);
  await store.load();

  const haBridge = new HomeAssistantBridge(env);
  let geminiApiKey = (env.GEMINI_API_KEY || '').trim();

  const getRuntimeInfo = () => ({
    geminiConfigured: Boolean(geminiApiKey),
    geminiModel: store.state.settings.geminiModel,
    homeAssistantConfigured: haBridge.isConfigured(),
    homeAssistantUrl: haBridge.baseUrl || null,
    version: '1.0.0',
  });

  const sseClients = new Set();
  const broadcastSse = (eventType, data) => {
    const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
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

  // Periodic tick: checks completed timers and authorization expiry
  const tickInterval = setInterval(() => {
    store.tickTimers();
    store.isOwnerAuthorized();
  }, 1000);
  tickInterval.unref();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;

    try {
      if (pathname === '/favicon.ico' && req.method === 'GET') {
        res.writeHead(204);
        return res.end();
      }

      // API routes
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
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        sseClients.add(res);
        res.write(`event: state\ndata: ${JSON.stringify(store.getPublicSnapshot(getRuntimeInfo()))}\n\n`);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      if (pathname === '/api/chat' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { ok: false, error: 'Missing text' });
        const reply = await processJarvisInput(text, { store, haBridge, geminiApiKey });
        return sendJson(res, 200, {
          ok: true,
          ...reply,
          state: store.getPublicSnapshot(getRuntimeInfo()),
        });
      }

      if (pathname === '/api/tool' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const toolName = String(body.name || '').trim();
        if (!toolName) return sendJson(res, 400, { ok: false, error: 'Missing tool name' });
        const result = await executeJarvisTool(toolName, body.args || {}, { store, haBridge });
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
          await executeJarvisTool('set_focus_mode', { enabled: body.focusMode }, { store, haBridge });
        }
        if (typeof body.geminiModel === 'string' && body.geminiModel.trim()) {
          store.state.settings.geminiModel = body.geminiModel.trim().slice(0, 64);
          envUpdates.GEMINI_MODEL = store.state.settings.geminiModel;
        }
        if (typeof body.geminiApiKey === 'string') {
          geminiApiKey = body.geminiApiKey.trim();
          envUpdates.GEMINI_API_KEY = geminiApiKey;
        }
        if (typeof body.homeAssistantUrl === 'string' || typeof body.homeAssistantToken === 'string') {
          haBridge.configure(
            body.homeAssistantUrl ?? haBridge.baseUrl,
            body.homeAssistantToken ?? haBridge.token,
          );
          if (typeof body.homeAssistantUrl === 'string') envUpdates.HA_URL = haBridge.baseUrl;
          if (typeof body.homeAssistantToken === 'string') envUpdates.HA_TOKEN = haBridge.token;
        }
        if (shouldPersistEnv) {
          await persistDotEnvUpdates(envPath, envUpdates);
        }
        store.recordAudit('settings', 'update_settings', 'Updated J.A.R.V.I.S. configuration.');
        store.scheduleSave();
        const snapshot = store.getPublicSnapshot(getRuntimeInfo());
        store.emit('state', snapshot);
        return sendJson(res, 200, { ok: true, state: snapshot });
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

      // Scoped Device Agent API (for PC Companion Agent / Tablet / Phone)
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
        } catch {
          return sendJson(res, 404, { ok: false, error: 'Not found' });
        }
      }

      return sendJson(res, 404, { ok: false, error: 'Route not found' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  return {
    server,
    store,
    haBridge,
    close: () =>
      new Promise((resolve) => {
        clearInterval(tickInterval);
        for (const client of sseClients) {
          try {
            client.end();
          } catch {
            // ignore
          }
        }
        sseClients.clear();
        server.close(() => resolve());
      }),
  };
}

// Direct CLI entrypoint
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.JARVIS_PORT || 8787);
  const host = process.env.JARVIS_HOST || '0.0.0.0';
  const app = await createJarvisApp();
  app.server.listen(port, host, () => {
    console.log(`[J.A.R.V.I.S.] Core online at http://${host}:${port}`);
  });
}
