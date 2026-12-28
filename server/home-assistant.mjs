import dgram from 'node:dgram';

const SUPPORTED_DOMAINS = new Set([
  'light',
  'switch',
  'media_player',
  'climate',
  'lock',
  'camera',
  'scene',
  'fan',
  'cover',
]);

export class HomeAssistantBridge {
  constructor(env = process.env) {
    this.baseUrl = (env.HA_URL || '').replace(/\/+$/, '');
    this.token = env.HA_TOKEN || '';
  }

  isConfigured() {
    return Boolean(this.baseUrl && this.token);
  }

  configure(baseUrl, token) {
    this.baseUrl = (baseUrl || '').trim().replace(/\/+$/, '');
    this.token = (token || '').trim();
  }

  async request(endpoint, method = 'GET', body = null) {
    if (!this.isConfigured()) {
      return { ok: false, simulated: true, error: 'Home Assistant not configured' };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(`${this.baseUrl}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let data = text;
      try {
        data = JSON.parse(text);
      } catch {
        // plain text fallback
      }
      if (!res.ok) {
        return { ok: false, status: res.status, error: data };
      }
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      clearTimeout(timeout);
    }
  }

  async checkConnection() {
    if (!this.isConfigured()) {
      return { connected: false, mode: 'local_simulation' };
    }
    const res = await this.request('/api/');
    return {
      connected: res.ok,
      mode: res.ok ? 'live_home_assistant' : 'connection_error',
      detail: res.ok ? res.data?.message || 'API running.' : res.error,
    };
  }

  async callService(domain, service, serviceData = {}) {
    return this.request(`/api/services/${domain}/${service}`, 'POST', serviceData);
  }

  async getStates() {
    return this.request('/api/states', 'GET');
  }

  /**
   * Fetches all real controllable entities from Home Assistant (lights, plugs/switches,
   * TVs/speakers, thermostats, door locks, cameras, scenes, fans, blinds) and maps
   * them into J.A.R.V.I.S.'s normalized smartHome dictionary.
   */
  async syncEntities() {
    if (!this.isConfigured()) {
      return { ok: false, error: 'Home Assistant URL and token are not configured yet.' };
    }
    const res = await this.getStates();
    if (!res.ok || !Array.isArray(res.data)) {
      return { ok: false, error: typeof res.error === 'string' ? res.error : JSON.stringify(res.error) };
    }

    const mapped = {};
    for (const item of res.data) {
      const entityId = String(item.entity_id || '');
      const domain = entityId.split('.')[0];
      if (!SUPPORTED_DOMAINS.has(domain)) continue;
      if (item.state === 'unavailable') continue;

      const attrs = item.attributes || {};
      const entry = {
        name: attrs.friendly_name || entityId,
        domain,
        state: item.state,
        live: true,
      };
      if (domain === 'light') {
        entry.brightness = typeof attrs.brightness === 'number' ? Math.round((attrs.brightness / 255) * 100) : item.state === 'on' ? 100 : 0;
      }
      if (domain === 'climate') {
        entry.temperature = attrs.temperature ?? attrs.current_temperature ?? 21;
        entry.currentTemperature = attrs.current_temperature ?? null;
      }
      if (domain === 'media_player') {
        entry.mediaTitle = attrs.media_title || attrs.app_name || '';
        entry.volumePercent = typeof attrs.volume_level === 'number' ? Math.round(attrs.volume_level * 100) : null;
      }
      mapped[entityId] = entry;
    }

    return { ok: true, count: Object.keys(mapped).length, entities: mapped };
  }

  /**
   * Auto-discovers real Home Assistant Companion App notification services
   * (e.g. mobile_app_estebans_iphone, mobile_app_pixel_9) via /api/services.
   */
  async findMobileNotifyServices(kind = 'any') {
    if (!this.isConfigured()) return [];
    const res = await this.request('/api/services', 'GET');
    if (!res.ok || !Array.isArray(res.data)) return [];
    const notifyDomain = res.data.find((d) => d.domain === 'notify');
    const services = Object.keys(notifyDomain?.services || {}).filter((s) => s.startsWith('mobile_app_'));
    if (kind === 'tablet') {
      const tablets = services.filter((s) => /ipad|tablet|tab/i.test(s));
      return tablets.length > 0 ? tablets : services;
    }
    if (kind === 'phone') {
      const phones = services.filter((s) => !/ipad|tablet|tab/i.test(s));
      return phones.length > 0 ? phones : services;
    }
    return services;
  }

  async sendMobileNotification(kind, cmd, payload = '') {
    const services = await this.findMobileNotifyServices(kind);
    if (services.length === 0) {
      return { ok: false, notified: [], error: 'No Home Assistant Companion App mobile devices found.' };
    }

    let body = { title: 'J.A.R.V.I.S.', message: payload || 'Ping from J.A.R.V.I.S.' };
    if (cmd === 'find_phone') {
      body = {
        title: 'J.A.R.V.I.S. Locate Phone',
        message: 'Your phone is right here, Sir.',
        data: {
          ttl: 0,
          priority: 'high',
          channel: 'alarm_stream',
          push: { sound: { name: 'default', critical: 1, volume: 1.0 } },
        },
      };
    } else if (cmd === 'send_url' || cmd === 'open_url') {
      body = {
        title: 'J.A.R.V.I.S. Link',
        message: `Tap to open: ${payload}`,
        data: { url: payload, clickAction: payload },
      };
    } else if (cmd === 'speak') {
      body = {
        message: 'TTS',
        data: { tts_text: payload || 'J.A.R.V.I.S. check-in.', media_stream: 'alarm_stream_max' },
      };
    }

    const notified = [];
    for (const svc of services) {
      const r = await this.callService('notify', svc, body);
      if (r.ok) notified.push(svc);
    }
    return { ok: notified.length > 0, notified };
  }
}

export function sendWakeOnLan(macAddress, broadcastAddress = '255.255.255.255', port = 9) {
  return new Promise((resolve, reject) => {
    const clean = String(macAddress || '').replace(/[^a-fA-F0-9]/g, '');
    if (clean.length !== 12) {
      reject(new Error(`Invalid MAC address: ${macAddress}`));
      return;
    }
    const macBytes = Buffer.from(clean, 'hex');
    const packet = Buffer.alloc(6 + 16 * 6, 0xff);
    for (let i = 0; i < 16; i += 1) {
      macBytes.copy(packet, 6 + i * 6);
    }

    const socket = dgram.createSocket('udp4');
    socket.once('error', (err) => {
      socket.close();
      reject(err);
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        socket.send(packet, 0, packet.length, port, broadcastAddress, (err) => {
          socket.close();
          if (err) reject(err);
          else resolve({ ok: true, mac: macAddress, port, broadcastAddress });
        });
      } catch (err) {
        socket.close();
        reject(err);
      }
    });
  });
}
