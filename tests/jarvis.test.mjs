import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { createJarvisApp } from '../server/jarvis-server.mjs';
import { wrapPcmAsWav } from '../server/tts.mjs';

const execFileAsync = promisify(execFile);

async function startTestServer() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-test-'));
  const statePath = path.join(tmpDir, 'state.json');
  const app = await createJarvisApp({
    statePath,
    persistEnv: false,
    dryRunHost: true,
    enableHttps: false,
    env: {
      JARVIS_OWNER_NAME: 'Sir',
      JARVIS_PASSPHRASE: 'omega seven',
      JARVIS_DEVICE_TOKEN: 'test-device-secret-99',
      GEMINI_API_KEY: '',
      HA_URL: '',
      HA_TOKEN: '',
    },
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    app,
    baseUrl,
    cleanup: async () => {
      await app.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

test('health, state, and static web UI load cleanly', async () => {
  const ctx = await startTestServer();
  try {
    const health = await fetch(`${ctx.baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.service, 'jarvis-core');

    const htmlRes = await fetch(`${ctx.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /J\.A\.R\.V\.I\.S\./);

    const state = await fetch(`${ctx.baseUrl}/api/state`).then((r) => r.json());
    assert.equal(state.owner.authorized, false);
    assert.equal(state.owner.name, 'Sir');
  } finally {
    await ctx.cleanup();
  }
});

test('owner authorization blocks sensitive commands until passphrase is verified', async () => {
  const ctx = await startTestServer();
  try {
    // 1. PC shutdown blocked while locked
    const deniedPc = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Shut down my PC' }),
    }).then((r) => r.json());
    assert.equal(deniedPc.ok, true);
    assert.equal(deniedPc.toolsUsed[0].result.requires_authorization, true);
    assert.equal(deniedPc.state.owner.authorized, false);

    // 2. Outgoing Echo call blocked while locked
    const deniedCall = await fetch(`${ctx.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'echo_phone_call', args: { phone_number: '+15550100' } }),
    }).then((r) => r.json());
    assert.equal(deniedCall.result.ok, false);
    assert.equal(deniedCall.result.requires_authorization, true);

    // 3. Wrong passphrase rejected
    const badAuth = await fetch(`${ctx.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'wrong phrase' }),
    });
    assert.equal(badAuth.status, 403);

    // 4. Correct voice passphrase unlocks owner authorization
    const goodAuth = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Authorize omega seven' }),
    }).then((r) => r.json());
    assert.equal(goodAuth.state.owner.authorized, true);
    assert.ok(goodAuth.state.owner.authRemainingSeconds > 200);

    // 5. Outgoing Echo call now succeeds
    const allowedCall = await fetch(`${ctx.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'echo_phone_call', args: { phone_number: '+15550100' } }),
    }).then((r) => r.json());
    assert.equal(allowedCall.result.ok, true);
    assert.equal(allowedCall.result.dialed, '+15550100');
  } finally {
    await ctx.cleanup();
  }
});

test('smart home lights, notes, timers, briefing, and math tools work end-to-end', async () => {
  const ctx = await startTestServer();
  try {
    const dim = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Dim living room lights to 35 percent' }),
    }).then((r) => r.json());
    assert.equal(dim.state.smartHome['light.living_room'].brightness, 35);

    const note = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Save a note buy espresso beans' }),
    }).then((r) => r.json());
    assert.equal(note.state.notes[0].text, 'buy espresso beans');

    const timer = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Set a 90 second timer for tea' }),
    }).then((r) => r.json());
    assert.equal(timer.state.timers.length, 1);
    assert.equal(timer.state.timers[0].durationSeconds, 90);

    const calc = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Calculate (24 * 7) + 12' }),
    }).then((r) => r.json());
    assert.match(calc.message.text, /180/);

    const briefing = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Give me my daily briefing' }),
    }).then((r) => r.json());
    assert.match(briefing.message.text, /buy espresso beans/i);
  } finally {
    await ctx.cleanup();
  }
});

test('cross-platform Python PC companion agent authenticates, reports telemetry, and pulls queued commands', async () => {
  const ctx = await startTestServer();
  try {
    // Reject bad token
    const badPoll = await fetch(`${ctx.baseUrl}/api/device/poll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Jarvis-Device-Token': 'invalid-token',
      },
      body: JSON.stringify({ deviceId: 'pc' }),
    });
    assert.equal(badPoll.status, 401);

    // Queue a PC lock command via chat
    await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Lock my PC' }),
    });

    // Run the actual Python PC Companion Agent in --dry-run --once mode
    const { stdout } = await execFileAsync('python3', [
      path.resolve('pc-agent/jarvis_pc_agent.py'),
      '--server',
      ctx.baseUrl,
      '--token',
      'test-device-secret-99',
      '--device-id',
      'pc',
      '--name',
      'Test-Workstation',
      '--dry-run',
      '--once',
    ]);
    assert.match(stdout, /\[dry-run\] Would execute 'lock'/);

    const state = await fetch(`${ctx.baseUrl}/api/state`).then((r) => r.json());
    assert.equal(state.devices.pc.status, 'online');
    assert.equal(state.devices.pc.name, 'Test-Workstation');
    assert.equal(state.devices.pc.pendingCommands.length, 0);
  } finally {
    await ctx.cleanup();
  }
});

test('favicon, auth lock, settings update, and note/timer deletion endpoints succeed', async () => {
  const ctx = await startTestServer();
  try {
    const fav = await fetch(`${ctx.baseUrl}/favicon.ico`);
    assert.equal(fav.status, 204);

    // Unlock then re-lock
    await fetch(`${ctx.baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'omega seven' }),
    });
    const lockRes = await fetch(`${ctx.baseUrl}/api/auth/lock`, { method: 'POST' }).then((r) => r.json());
    assert.equal(lockRes.ok, true);
    assert.equal(lockRes.state.owner.authorized, false);

    // Settings update
    const settingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerName: 'Boss', focusMode: true, pcMacAddress: '11:22:33:44:55:66' }),
    }).then((r) => r.json());
    assert.equal(settingsRes.state.owner.name, 'Boss');
    assert.equal(settingsRes.state.settings.focusMode, true);
    assert.equal(settingsRes.state.settings.pcMacAddress, '11:22:33:44:55:66');

    // Note & timer deletion
    const noteId = settingsRes.state.notes[0].id;
    const afterDelNote = await fetch(`${ctx.baseUrl}/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(afterDelNote.state.notes.length, 0);

    const timerRes = await fetch(`${ctx.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'set_timer', args: { label: 'Temp', duration_seconds: 30 } }),
    }).then((r) => r.json());
    const timerId = timerRes.result.timer.id;
    const afterDelTimer = await fetch(`${ctx.baseUrl}/api/timers/${encodeURIComponent(timerId)}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(afterDelTimer.state.timers.length, 0);
  } finally {
    await ctx.cleanup();
  }
});

test('v2 voice commands (websites, apps, volume, media, reminders, phone routing) and PWA manifest work', async () => {
  const ctx = await startTestServer();
  try {
    const manifestRes = await fetch(`${ctx.baseUrl}/manifest.json`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.short_name, 'J.A.R.V.I.S.');

    const yt = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hey Jarvis open YouTube' }),
    }).then((r) => r.json());
    assert.equal(yt.toolsUsed[0].name, 'open_website');
    assert.equal(yt.toolsUsed[0].result.url, 'https://www.youtube.com');

    const appOpen = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Open Safari' }),
    }).then((r) => r.json());
    assert.equal(appOpen.toolsUsed[0].name, 'open_app');
    assert.equal(appOpen.toolsUsed[0].result.app_name, 'Safari');

    const vol = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Set volume to 45 percent' }),
    }).then((r) => r.json());
    assert.equal(vol.toolsUsed[0].name, 'control_volume');
    assert.equal(vol.toolsUsed[0].result.level, 45);

    const media = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Next song' }),
    }).then((r) => r.json());
    assert.equal(media.toolsUsed[0].name, 'control_media');

    const phoneLink = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Open Spotify on my phone' }),
    }).then((r) => r.json());
    assert.equal(phoneLink.toolsUsed[0].result.device, 'phone');

    const remind = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Remind me in 2 minutes to check the oven' }),
    }).then((r) => r.json());
    assert.equal(remind.state.timers.length, 1);
    assert.equal(remind.state.timers[0].durationSeconds, 120);

    const cancel = await fetch(`${ctx.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Cancel all timers' }),
    }).then((r) => r.json());
    assert.equal(cancel.state.timers.length, 0);
  } finally {
    await ctx.cleanup();
  }
});

test('auto-HTTPS local TLS certificate generator starts HTTPS listener cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-tls-'));
  const app = await createJarvisApp({
    statePath: path.join(tmpDir, 'state.json'),
    persistEnv: false,
    dryRunHost: true,
    enableHttps: true,
    httpsPort: 0,
  });
  try {
    const tlsPort = await app.startHttpsIfEnabled('127.0.0.1');
    assert.ok(typeof tlsPort === 'number' && tlsPort > 0, 'Expected ephemeral HTTPS port');
  } finally {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('studio TTS wraps raw PCM into a valid RIFF/WAVE header and validates /api/tts', async () => {
  const wav = wrapPcmAsWav(Buffer.alloc(480), 24000, 1, 16);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.length, 44 + 480);

  const ctx = await startTestServer();
  try {
    const res = await fetch(`${ctx.baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Good evening, Sir.' }),
    });
    assert.equal(res.status, 400);
  } finally {
    await ctx.cleanup();
  }
});

test('live Home Assistant bridge auto-syncs real lights, TVs, scenes, and dispatches real service calls', async () => {
  const http = await import('node:http');
  const calledServices = [];

  const mockHa = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer test-ha-token');
    if (req.url === '/api/states' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify([
          { entity_id: 'light.kitchen', state: 'on', attributes: { friendly_name: 'Kitchen Lights', brightness: 128 } },
          { entity_id: 'media_player.living_room_tv', state: 'playing', attributes: { friendly_name: 'Living Room TV', volume_level: 0.4 } },
          { entity_id: 'scene.movie_night', state: 'scening', attributes: { friendly_name: 'Movie Night' } },
          { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front Door' } },
        ]),
      );
    }
    if (req.url === '/api/services' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify([
          { domain: 'notify', services: { mobile_app_owners_iphone: {}, mobile_app_owners_ipad: {} } },
        ]),
      );
    }
    if (req.url.startsWith('/api/services/') && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      calledServices.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('[]');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'API running.' }));
  });

  await new Promise((r) => mockHa.listen(0, '127.0.0.1', r));
  const haUrl = `http://127.0.0.1:${mockHa.address().port}`;
  const ctx = await startTestServer();

  try {
    const saveRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ homeAssistantUrl: haUrl, homeAssistantToken: 'test-ha-token', ttsVoice: 'Orus' }),
    }).then((r) => r.json());

    assert.equal(saveRes.haSync.ok, true);
    assert.equal(saveRes.haSync.count, 4);
    assert.equal(saveRes.state.runtime.ttsVoice, 'Orus');
    assert.ok(saveRes.state.smartHome['media_player.living_room_tv']);
    assert.equal(saveRes.state.smartHome['light.kitchen'].brightness, 50);

    // Trigger real TV volume, scene activation, and Find My Phone critical alert
    await fetch(`${ctx.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'control_smart_home', args: { entity_id: 'media_player.living_room_tv', action: 'set_volume', value: 25 } }),
    });
    await fetch(`${ctx.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'control_smart_home', args: { entity_id: 'scene.movie_night', action: 'turn_on' } }),
    });
    const findRes = await fetch(`${ctx.baseUrl}/api/tool`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'phone_action', args: { command: 'find_phone' } }),
    }).then((r) => r.json());

    assert.deepEqual(findRes.result.notified_devices, ['mobile_app_owners_iphone']);
    assert.equal(calledServices.length, 3);
    assert.equal(calledServices[0].url, '/api/services/media_player/volume_set');
    assert.equal(calledServices[0].body.volume_level, 0.25);
    assert.equal(calledServices[1].url, '/api/services/scene/turn_on');
    assert.equal(calledServices[2].url, '/api/services/notify/mobile_app_owners_iphone');
    assert.equal(calledServices[2].body.data.push.sound.critical, 1);
  } finally {
    await ctx.cleanup();
    await new Promise((r) => mockHa.close(r));
  }
});

test('multi-persona switching and custom persona builder work end-to-end', async () => {
  const ctx = await startTestServer();
  try {
    const initial = await fetch(`${ctx.baseUrl}/api/state`).then((r) => r.json());
    assert.equal(initial.runtime.activePersona.id, 'jarvis');
    assert.equal(initial.runtime.personas.length, 5);

    const friday = await fetch(`${ctx.baseUrl}/api/persona`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activePersona: 'friday' }),
    }).then((r) => r.json());
    assert.equal(friday.ok, true);
    assert.equal(friday.activePersona.name, 'F.R.I.D.A.Y.');
    assert.equal(friday.activePersona.voice, 'Kore');

    const custom = await fetch(`${ctx.baseUrl}/api/persona`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        activePersona: 'custom',
        customPersona: {
          name: 'Alfred',
          voice: 'Fenrir',
          ttsStyle: 'warm British butler voice',
          greeting: 'Welcome home, {owner}. Alfred at your service.',
          prompt: 'You are Alfred, a devoted home assistant.',
        },
      }),
    }).then((r) => r.json());
    assert.equal(custom.activePersona.name, 'Alfred');
    assert.equal(custom.activePersona.voice, 'Fenrir');
    assert.equal(custom.activePersona.greeting, 'Welcome home, Sir. Alfred at your service.');
  } finally {
    await ctx.cleanup();
  }
});




