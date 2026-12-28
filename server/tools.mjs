import { sendWakeOnLan } from './home-assistant.mjs';
import { executeHostAction, fetchLiveWeather, resolveWebsiteUrl } from './host-control.mjs';

/**
 * Gemini function declarations for all J.A.R.V.I.S. tools.
 */
export const JARVIS_TOOL_DECLARATIONS = [
  {
    name: 'authorize_owner',
    description:
      'Verifies the owner secret voice passphrase to unlock sensitive commands (PC sleep/shutdown, outgoing phone calls, unlocking doors) for 5 minutes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        passphrase: { type: 'STRING', description: 'The passphrase spoken by the owner.' },
      },
      required: ['passphrase'],
    },
  },
  {
    name: 'open_website',
    description:
      'Opens a website or web search (e.g. youtube, spotify, gmail, google, or a full URL) immediately on the host Mac/PC, or sends it to the phone or tablet.',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: { type: 'STRING', description: 'Site name (youtube, spotify, netflix, gmail), URL, or search phrase.' },
        device: { type: 'STRING', description: 'Target device: pc (default), phone, or tablet.' },
      },
      required: ['target'],
    },
  },
  {
    name: 'open_app',
    description:
      'Launches an application on the host Mac/PC immediately (e.g., Safari, Google Chrome, Notes, Calculator, Calendar, Music, Spotify, Terminal, Messages, Visual Studio Code).',
    parameters: {
      type: 'OBJECT',
      properties: {
        app_name: { type: 'STRING', description: 'Exact application name to launch.' },
      },
      required: ['app_name'],
    },
  },
  {
    name: 'control_volume',
    description: 'Adjusts system audio volume on the host Mac/PC (set, up, down, mute).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'One of: set, up, down, mute.' },
        level: { type: 'NUMBER', description: 'Volume percentage 0-100 when action is set.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'control_media',
    description: 'Controls music/media playback on the host Mac/PC (play_pause, next_track, prev_track).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'One of: play_pause, next_track, prev_track.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'get_weather',
    description: 'Fetches real-time live weather (temperature, feels like, wind, conditions) for any city.',
    parameters: {
      type: 'OBJECT',
      properties: {
        location: { type: 'STRING', description: 'City name, e.g. Los Angeles, New York, London.' },
      },
    },
  },
  {
    name: 'control_smart_home',
    description:
      'Controls real smart home devices via Home Assistant (lights, smart plugs/switches, Smart TVs/Apple TV/Roku/speakers, thermostats, door locks, scenes, fans, blinds). Use exact entity_id from LIVE CONTEXT. Unlocking doors requires Owner Authorization first.',
    parameters: {
      type: 'OBJECT',
      properties: {
        entity_id: {
          type: 'STRING',
          description: 'Exact Home Assistant entity_id (e.g. light.kitchen, media_player.living_room_tv, switch.desk_plug, climate.home, lock.front_door, scene.movie_night).',
        },
        action: {
          type: 'STRING',
          description: 'Action: turn_on, turn_off, set_brightness, set_temperature, set_volume, play_pause, lock, unlock, open_cover, close_cover.',
        },
        value: {
          type: 'NUMBER',
          description: 'Optional numeric value (brightness 0-100, volume 0-100, or temperature).',
        },
      },
      required: ['entity_id', 'action'],
    },
  },
  {
    name: 'control_pc',
    description:
      'Controls the owner Mac/PC directly and via Wake-on-LAN / PC Companion Agent. Supports: wake, lock, sleep, shutdown, mute, play_pause, open_url, notify. Sleep and shutdown require Owner Authorization.',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: {
          type: 'STRING',
          description: 'One of: wake, lock, sleep, shutdown, mute, play_pause, open_url, notify.',
        },
        payload: {
          type: 'STRING',
          description: 'Optional URL (for open_url) or notification message (for notify).',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'control_tablet',
    description:
      'Controls the owner tablet via live SSE browser link and Home Assistant Companion App (wake_screen, open_dashboard, open_url, notify, speak).',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: {
          type: 'STRING',
          description: 'One of: wake_screen, open_dashboard, open_url, notify, speak.',
        },
        payload: { type: 'STRING', description: 'Optional URL, dashboard path, or text.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'phone_action',
    description:
      'Controls or queries the owner smartphone via live SSE browser link and Home Assistant Companion App: notify, send_url, find_phone (loud alarm), or status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: { type: 'STRING', description: 'One of: notify, send_url, find_phone, status.' },
        payload: { type: 'STRING', description: 'Optional message text or URL.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'echo_phone_call',
    description:
      'Places a hands-free phone call on the Bluetooth-paired phone through echo-dot-assist (HFP). Requires Owner Authorization first.',
    parameters: {
      type: 'OBJECT',
      properties: {
        phone_number: { type: 'STRING', description: 'Phone number to dial, e.g. +15550100.' },
      },
      required: ['phone_number'],
    },
  },
  {
    name: 'save_note',
    description: 'Saves a note or reminder to J.A.R.V.I.S. memory and forwards it to the phone.',
    parameters: {
      type: 'OBJECT',
      properties: {
        text: { type: 'STRING', description: 'Note or reminder text to save.' },
        send_to_phone: { type: 'BOOLEAN', description: 'Whether to also push a notification to the phone.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'read_notes',
    description: 'Returns the owner saved notes and reminders.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'set_timer',
    description: 'Starts a countdown timer in J.A.R.V.I.S. and announces aloud on all connected devices when finished.',
    parameters: {
      type: 'OBJECT',
      properties: {
        label: { type: 'STRING', description: 'Short label for the timer.' },
        duration_seconds: { type: 'NUMBER', description: 'Countdown duration in seconds.' },
      },
      required: ['duration_seconds'],
    },
  },
  {
    name: 'cancel_timers',
    description: 'Cancels all active countdown timers.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'daily_briefing',
    description: 'Gathers current time, active lights, thermostat, notes, timers, phone battery, and device status for a spoken briefing.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'set_focus_mode',
    description: 'Turns Focus / Do Not Disturb mode on or off across Echo and connected devices.',
    parameters: {
      type: 'OBJECT',
      properties: {
        enabled: { type: 'BOOLEAN', description: 'True to enable Focus Mode, false to disable.' },
      },
      required: ['enabled'],
    },
  },
  {
    name: 'calculate',
    description: 'Evaluates a safe mathematical expression cleanly and accurately.',
    parameters: {
      type: 'OBJECT',
      properties: {
        expression: { type: 'STRING', description: 'Math expression using digits and + - * / ( ) .' },
      },
      required: ['expression'],
    },
  },
];

function safeEvaluateMath(expr) {
  const cleaned = String(expr || '').trim();
  if (!/^[0-9+\-*/().\s%^]+$/.test(cleaned) || cleaned.length > 80) {
    return { ok: false, error: 'Unsupported mathematical expression.' };
  }
  const normalized = cleaned.replace(/\^/g, '**');
  try {
    const fn = new Function(`"use strict"; return (${normalized});`);
    const result = fn();
    if (typeof result !== 'number' || !Number.isFinite(result)) {
      return { ok: false, error: 'Result is not a finite number.' };
    }
    return { ok: true, expression: cleaned, result: Number(result.toFixed(6)) };
  } catch {
    return { ok: false, error: 'Could not evaluate expression.' };
  }
}

export async function executeJarvisTool(name, args = {}, { store, haBridge, dryRunHost = false }) {
  switch (name) {
    case 'authorize_owner': {
      const ok = store.verifyPassphrase(args.passphrase || '');
      return ok
        ? {
            ok: true,
            authorized: true,
            remaining_seconds: store.getAuthRemainingSeconds(),
            message: 'Owner authorization confirmed for five minutes.',
          }
        : {
            ok: false,
            authorized: false,
            message: 'Passphrase rejected. Sensitive commands remain locked.',
          };
    }

    case 'open_website': {
      const url = resolveWebsiteUrl(args.target || '');
      if (!url) return { ok: false, message: 'No website specified.' };
      const targetDevice = String(args.device || 'pc').toLowerCase().trim();
      if (targetDevice === 'phone') {
        store.queueDeviceCommand('phone', 'send_url', url);
        if (haBridge.isConfigured()) {
          await haBridge.callService('script', 'jarvis_phone_action', { command: 'send_url', payload: url });
        }
        store.recordAudit('phone', 'open_website', `Sent URL to phone: ${url}`);
        return { ok: true, device: 'phone', url };
      }
      if (targetDevice === 'tablet') {
        store.queueDeviceCommand('tablet', 'open_url', url);
        if (haBridge.isConfigured()) {
          await haBridge.callService('script', 'jarvis_control_tablet', { command: 'open_url', payload: url });
        }
        store.recordAudit('tablet', 'open_website', `Sent URL to tablet: ${url}`);
        return { ok: true, device: 'tablet', url };
      }
      const hostRes = await executeHostAction('open_url', url, { dryRun: dryRunHost });
      store.queueDeviceCommand('pc', 'open_url', url);
      store.recordAudit('pc', 'open_website', `Opened ${url} on host computer`);
      return { ok: hostRes.ok, device: 'pc', url, host_execution: hostRes };
    }

    case 'open_app': {
      const appName = String(args.app_name || '').trim();
      if (!appName) return { ok: false, message: 'No application name specified.' };
      const hostRes = await executeHostAction('open_app', appName, { dryRun: dryRunHost });
      store.recordAudit('pc', 'open_app', `Launched application "${appName}"`, hostRes.ok ? 'ok' : 'warn');
      return { ok: hostRes.ok, app_name: appName, host_execution: hostRes };
    }

    case 'control_volume': {
      const act = String(args.action || 'mute').toLowerCase().trim();
      const map = { set: 'volume_set', up: 'volume_up', down: 'volume_down', mute: 'mute' };
      const hostCmd = map[act] || 'mute';
      const hostRes = await executeHostAction(hostCmd, args.level ?? '', { dryRun: dryRunHost });
      store.recordAudit('pc', `volume_${act}`, `Audio volume ${act}${args.level !== undefined ? ` (${args.level}%)` : ''}`);
      return { ok: hostRes.ok, action: act, level: args.level ?? null, host_execution: hostRes };
    }

    case 'control_media': {
      const act = String(args.action || 'play_pause').toLowerCase().trim();
      const hostRes = await executeHostAction(act, '', { dryRun: dryRunHost });
      store.queueDeviceCommand('pc', act, '');
      store.recordAudit('pc', `media_${act}`, `Media control: ${act}`);
      return { ok: hostRes.ok, action: act, host_execution: hostRes };
    }

    case 'get_weather': {
      const loc = String(args.location || '').trim();
      const wx = await fetchLiveWeather(loc);
      store.recordAudit('weather', 'get_weather', wx.ok ? `${wx.location}: ${wx.temperature_f}F, ${wx.condition}` : `Weather lookup failed: ${wx.error}`);
      return wx;
    }

    case 'control_smart_home': {
      const entityId = String(args.entity_id || '').trim();
      const action = String(args.action || '').toLowerCase().trim();
      const entity = store.state.smartHome[entityId];

      if (entityId.startsWith('lock.') && action === 'unlock' && !store.isOwnerAuthorized()) {
        store.recordAudit('tool', 'unlock_denied', `Blocked unlock on ${entityId} (owner not authorized).`, 'denied');
        store.emit('state', store.getPublicSnapshot());
        return {
          ok: false,
          requires_authorization: true,
          message: 'Owner authorization is required before unlocking doors.',
        };
      }

      let haResult = null;
      if (haBridge.isConfigured()) {
        const domain = entityId.split('.')[0];
        if (action === 'set_brightness') {
          haResult = await haBridge.callService('light', 'turn_on', {
            entity_id: entityId,
            brightness_pct: Math.max(0, Math.min(100, Number(args.value ?? 80))),
          });
        } else if (action === 'set_temperature') {
          haResult = await haBridge.callService('climate', 'set_temperature', {
            entity_id: entityId,
            temperature: Number(args.value ?? 21),
          });
        } else if (domain === 'media_player' && action === 'set_volume') {
          haResult = await haBridge.callService('media_player', 'volume_set', {
            entity_id: entityId,
            volume_level: Math.max(0, Math.min(1, Number(args.value ?? 50) / 100)),
          });
        } else if (domain === 'media_player' && action === 'play_pause') {
          haResult = await haBridge.callService('media_player', 'media_play_pause', { entity_id: entityId });
        } else if (domain === 'scene') {
          haResult = await haBridge.callService('scene', 'turn_on', { entity_id: entityId });
        } else if (domain === 'cover' && (action === 'open' || action === 'open_cover')) {
          haResult = await haBridge.callService('cover', 'open_cover', { entity_id: entityId });
        } else if (domain === 'cover' && (action === 'close' || action === 'close_cover')) {
          haResult = await haBridge.callService('cover', 'close_cover', { entity_id: entityId });
        } else {
          haResult = await haBridge.callService(domain, action, { entity_id: entityId });
        }
      }

      if (entity) {
        if (action === 'turn_on') {
          entity.state = 'on';
          if (entity.domain === 'light' && (!entity.brightness || entity.brightness === 0)) {
            entity.brightness = 80;
          }
        } else if (action === 'turn_off') {
          entity.state = 'off';
          if (entity.domain === 'light') entity.brightness = 0;
        } else if (action === 'set_brightness') {
          const pct = Math.max(0, Math.min(100, Math.round(Number(args.value ?? 50))));
          entity.brightness = pct;
          entity.state = pct > 0 ? 'on' : 'off';
        } else if (action === 'set_temperature') {
          entity.temperature = Math.round(Number(args.value ?? 21) * 10) / 10;
        } else if (action === 'set_volume' && entity.domain === 'media_player') {
          entity.volumePercent = Math.max(0, Math.min(100, Math.round(Number(args.value ?? 50))));
        } else if (action === 'lock') {
          entity.state = 'locked';
        } else if (action === 'unlock') {
          entity.state = 'unlocked';
        } else if (action === 'open' || action === 'open_cover') {
          entity.state = 'open';
        } else if (action === 'close' || action === 'close_cover') {
          entity.state = 'closed';
        }
      }

      store.recordAudit(
        'smart_home',
        `${action}:${entityId}`,
        `Smart home ${entityId} -> ${action}${args.value !== undefined ? ` (${args.value})` : ''}`,
      );
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        entity_id: entityId,
        action,
        entity_state: entity || null,
        home_assistant_live: Boolean(haResult?.ok),
      };
    }

    case 'control_pc': {
      const cmd = String(args.command || '').toLowerCase().trim();
      const payload = String(args.payload || '').trim();
      const sensitive = ['sleep', 'shutdown'].includes(cmd);

      if (sensitive && !store.isOwnerAuthorized()) {
        store.recordAudit('pc', `${cmd}_denied`, `Blocked PC ${cmd} (owner authorization locked).`, 'denied');
        store.emit('state', store.getPublicSnapshot());
        return {
          ok: false,
          requires_authorization: true,
          message: `Owner authorization is required before putting the PC to ${cmd}.`,
        };
      }

      let wolResult = null;
      let hostRes = null;
      if (cmd === 'wake') {
        try {
          wolResult = await sendWakeOnLan(store.state.settings.pcMacAddress);
        } catch (err) {
          wolResult = { ok: false, error: err.message };
        }
      } else {
        hostRes = await executeHostAction(cmd, payload, { dryRun: dryRunHost });
      }

      let haResult = null;
      if (haBridge.isConfigured()) {
        haResult = await haBridge.callService('script', 'jarvis_control_pc', {
          command: cmd,
          payload,
        });
      }

      const queued = store.queueDeviceCommand('pc', cmd, payload);
      if (cmd === 'wake') store.state.devices.pc.status = 'waking';
      if (cmd === 'lock') store.state.devices.pc.status = 'locked';
      if (cmd === 'sleep' || cmd === 'shutdown') store.state.devices.pc.status = 'standby';

      store.recordAudit('pc', `pc_${cmd}`, `Executed PC command "${cmd}"${payload ? ` (${payload})` : ''}`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        command: cmd,
        payload,
        queued_command_id: queued?.id || null,
        host_execution: hostRes,
        wake_on_lan: wolResult,
        home_assistant_live: Boolean(haResult?.ok),
      };
    }

    case 'control_tablet': {
      const cmd = String(args.command || '').toLowerCase().trim();
      const payload = String(args.payload || '').trim();
      let haResult = null;
      if (haBridge.isConfigured()) {
        haResult = await haBridge.sendMobileNotification('tablet', cmd, payload);
      }
      const queued = store.queueDeviceCommand('tablet', cmd, payload);
      if (cmd === 'wake_screen') store.state.devices.tablet.screenOn = true;
      store.recordAudit('tablet', `tablet_${cmd}`, `Dispatched tablet command "${cmd}"${payload ? ` (${payload})` : ''}`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        command: cmd,
        payload,
        queued_command_id: queued?.id || null,
        home_assistant_live: Boolean(haResult?.ok),
        notified_devices: haResult?.notified || [],
      };
    }

    case 'phone_action': {
      const cmd = String(args.command || '').toLowerCase().trim();
      const payload = String(args.payload || '').trim();
      let haResult = null;
      if (haBridge.isConfigured() && cmd !== 'status') {
        haResult = await haBridge.sendMobileNotification('phone', cmd, payload);
      }
      if (cmd !== 'status') {
        store.queueDeviceCommand('phone', cmd, payload);
      }
      store.recordAudit('phone', `phone_${cmd}`, `Phone action "${cmd}"${payload ? `: ${payload}` : ''}`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        command: cmd,
        battery_percent: store.state.devices.phone.batteryPercent,
        status: store.state.devices.phone.status,
        home_assistant_live: Boolean(haResult?.ok),
        notified_devices: haResult?.notified || [],
      };
    }

    case 'echo_phone_call': {
      const phoneNumber = String(args.phone_number || '').trim();
      if (!store.isOwnerAuthorized()) {
        store.recordAudit('echo', 'call_denied', `Blocked outgoing call to ${phoneNumber} (owner locked).`, 'denied');
        store.emit('state', store.getPublicSnapshot());
        return {
          ok: false,
          requires_authorization: true,
          message: 'Owner authorization is locked. Please confirm with your secret passphrase before placing a call.',
        };
      }
      let haResult = null;
      if (haBridge.isConfigured()) {
        haResult = await haBridge.callService('script', 'jarvis_echo_phone_call', {
          phone_number: phoneNumber,
        });
      }
      store.queueDeviceCommand('echo', 'phone_call', phoneNumber);
      store.recordAudit('echo', 'echo_call', `Initiated hands-free Echo HFP call to ${phoneNumber}`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        dialed: phoneNumber,
        home_assistant_live: Boolean(haResult?.ok),
      };
    }

    case 'save_note': {
      const text = String(args.text || '').trim();
      if (!text) return { ok: false, message: 'Note text cannot be empty.' };
      const note = store.addNote(text);
      if (args.send_to_phone !== false) {
        store.queueDeviceCommand('phone', 'notify', `J.A.R.V.I.S. Note: ${text}`);
        if (haBridge.isConfigured()) {
          await haBridge.callService('script', 'jarvis_save_note', {
            note: text,
            send_to_phone: true,
          });
        }
      }
      store.recordAudit('notes', 'save_note', `Saved note: ${text}`);
      store.emit('state', store.getPublicSnapshot());
      return { ok: true, note };
    }

    case 'read_notes': {
      return {
        ok: true,
        count: store.state.notes.length,
        notes: store.state.notes.slice(0, 6).map((n) => n.text),
      };
    }

    case 'set_timer': {
      const seconds = Number(args.duration_seconds || 0);
      if (!Number.isFinite(seconds) || seconds <= 0) {
        return { ok: false, message: 'Timer duration must be a positive number of seconds.' };
      }
      const timer = store.addTimer(args.label || 'Timer', seconds);
      store.recordAudit('timers', 'set_timer', `Started timer "${timer.label}" for ${timer.durationSeconds}s`);
      store.emit('state', store.getPublicSnapshot());
      return { ok: true, timer };
    }

    case 'cancel_timers': {
      const count = store.state.timers.length;
      store.state.timers = [];
      store.recordAudit('timers', 'cancel_timers', `Cleared ${count} timer(s).`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return { ok: true, cleared: count };
    }

    case 'daily_briefing': {
      const now = new Date();
      const lightsOn = Object.values(store.state.smartHome).filter(
        (e) => e.domain === 'light' && e.state === 'on',
      ).length;
      const activeTimers = store.state.timers.filter((t) => !t.completed).length;
      store.recordAudit('briefing', 'daily_briefing', 'Generated daily status briefing.');
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        time: now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        date: now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
        lights_on: lightsOn,
        thermostat_c: store.state.smartHome['climate.home']?.temperature ?? 21,
        front_door: store.state.smartHome['lock.front_door']?.state ?? 'locked',
        phone_battery_percent: store.state.devices.phone.batteryPercent,
        pc_status: store.state.devices.pc.status,
        focus_mode: store.state.settings.focusMode,
        owner_authorized: store.isOwnerAuthorized(),
        active_timers: activeTimers,
        latest_note: store.state.notes[0]?.text || 'No saved notes.',
      };
    }

    case 'set_focus_mode': {
      const enabled = Boolean(args.enabled);
      store.state.settings.focusMode = enabled;
      if (store.state.smartHome['switch.echo_jarvis_do_not_disturb']) {
        store.state.smartHome['switch.echo_jarvis_do_not_disturb'].state = enabled ? 'on' : 'off';
      }
      if (haBridge.isConfigured()) {
        await haBridge.callService('input_boolean', enabled ? 'turn_on' : 'turn_off', {
          entity_id: 'input_boolean.jarvis_focus_mode',
        });
      }
      store.recordAudit('settings', 'focus_mode', `Focus mode ${enabled ? 'enabled' : 'disabled'}.`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return { ok: true, focus_mode: enabled };
    }

    case 'calculate': {
      const calc = safeEvaluateMath(args.expression);
      store.recordAudit('tool', 'calculate', `${args.expression} = ${calc.ok ? calc.result : 'error'}`);
      return calc;
    }

    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
