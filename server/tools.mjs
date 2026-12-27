import { sendWakeOnLan } from './home-assistant.mjs';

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
    name: 'control_smart_home',
    description:
      'Controls smart home entities (lights, thermostat, front door lock, Echo DND). Unlocking doors requires Owner Authorization first.',
    parameters: {
      type: 'OBJECT',
      properties: {
        entity_id: {
          type: 'STRING',
          description:
            'Entity ID such as light.living_room, light.office_desk, light.bedroom, climate.home, lock.front_door, switch.echo_jarvis_do_not_disturb.',
        },
        action: {
          type: 'STRING',
          description: 'Action: turn_on, turn_off, set_brightness, set_temperature, lock, unlock.',
        },
        value: {
          type: 'NUMBER',
          description: 'Optional numeric value (brightness 0-100 or temperature in Celsius).',
        },
      },
      required: ['entity_id', 'action'],
    },
  },
  {
    name: 'control_pc',
    description:
      'Controls the owner PC via Wake-on-LAN, Home Assistant HASS.Agent, or the J.A.R.V.I.S. PC Companion Agent. Sleep and shutdown require Owner Authorization.',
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
      'Controls the owner tablet via Home Assistant Companion App or connected HUD session.',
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
      'Controls or queries the owner smartphone: notify, send_url, find_phone (loud ring), or status (battery/connection).',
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
    description: 'Saves a note or reminder to J.A.R.V.I.S. memory and optionally pushes it to the phone.',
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
    name: 'set_timer',
    description: 'Starts a countdown timer in J.A.R.V.I.S. and alerts on completion.',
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
    name: 'daily_briefing',
    description: 'Gathers current time, active lights, thermostat, notes, timers, phone battery, and device status for a spoken briefing.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'set_focus_mode',
    description: 'Turns Focus / Do Not Disturb mode on or off across Echo and devices.',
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
    // Restricted arithmetic evaluation after strict whitelist regex validation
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

export async function executeJarvisTool(name, args = {}, { store, haBridge }) {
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
        } else if (action === 'lock') {
          entity.state = 'locked';
        } else if (action === 'unlock') {
          entity.state = 'unlocked';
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
      if (cmd === 'wake') {
        try {
          wolResult = await sendWakeOnLan(store.state.settings.pcMacAddress);
        } catch (err) {
          wolResult = { ok: false, error: err.message };
        }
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

      store.recordAudit('pc', `pc_${cmd}`, `Dispatched PC command "${cmd}"${payload ? ` (${payload})` : ''}`);
      store.scheduleSave();
      store.emit('state', store.getPublicSnapshot());
      return {
        ok: true,
        command: cmd,
        payload,
        queued_command_id: queued?.id || null,
        wake_on_lan: wolResult,
        home_assistant_live: Boolean(haResult?.ok),
      };
    }

    case 'control_tablet': {
      const cmd = String(args.command || '').toLowerCase().trim();
      const payload = String(args.payload || '').trim();
      let haResult = null;
      if (haBridge.isConfigured()) {
        haResult = await haBridge.callService('script', 'jarvis_control_tablet', {
          command: cmd,
          payload,
        });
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
      };
    }

    case 'phone_action': {
      const cmd = String(args.command || '').toLowerCase().trim();
      const payload = String(args.payload || '').trim();
      let haResult = null;
      if (haBridge.isConfigured()) {
        haResult = await haBridge.callService('script', 'jarvis_phone_action', {
          command: cmd,
          payload,
        });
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
