import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const KNOWN_SITES = {
  youtube: 'https://www.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  calendar: 'https://calendar.google.com',
  maps: 'https://maps.google.com',
  github: 'https://github.com',
  netflix: 'https://www.netflix.com',
  spotify: 'https://open.spotify.com',
  reddit: 'https://www.reddit.com',
  amazon: 'https://www.amazon.com',
  chatgpt: 'https://chatgpt.com',
  gemini: 'https://gemini.google.com',
  news: 'https://news.google.com',
  wikipedia: 'https://www.wikipedia.org',
};

const SAFE_APP_NAME_RE = /^[a-zA-Z0-9 ._\-+]{1,48}$/;

export function getLanUrls(httpPort, httpsPort = null) {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return {
    hostname: os.hostname(),
    platform: process.platform,
    ips,
    httpUrls: ips.map((ip) => `http://${ip}:${httpPort}`),
    httpsUrls: httpsPort ? ips.map((ip) => `https://${ip}:${httpsPort}`) : [],
  };
}

export function resolveWebsiteUrl(target) {
  const raw = String(target || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/^the\s+/, '').trim();
  if (KNOWN_SITES[lower]) return KNOWN_SITES[lower];
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(raw)) {
    return `https://${raw}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
}

async function safeExec(cmd, args = []) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 6000 });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function executeHostAction(action, payload = '', { dryRun = false } = {}) {
  const platform = process.platform;
  const act = String(action || '').toLowerCase().trim();
  const val = String(payload || '').trim();

  if (dryRun) {
    return { ok: true, dryRun: true, platform, action: act, payload: val };
  }

  if (act === 'open_url') {
    const url = resolveWebsiteUrl(val);
    if (!url || !/^https?:\/\//i.test(url)) {
      return { ok: false, error: 'Invalid URL' };
    }
    if (platform === 'darwin') return { ...(await safeExec('open', [url])), url };
    if (platform === 'win32') return { ...(await safeExec('cmd', ['/c', 'start', '', url])), url };
    return { ...(await safeExec('xdg-open', [url])), url };
  }

  if (act === 'open_app') {
    if (!SAFE_APP_NAME_RE.test(val)) {
      return { ok: false, error: 'Unsupported application name.' };
    }
    if (platform === 'darwin') return safeExec('open', ['-a', val]);
    if (platform === 'win32') return safeExec('cmd', ['/c', 'start', '', val]);
    return safeExec('xdg-open', [val]);
  }

  if (act === 'volume_set') {
    const level = Math.max(0, Math.min(100, Math.round(Number(val))));
    if (!Number.isFinite(level)) return { ok: false, error: 'Invalid volume level' };
    if (platform === 'darwin') {
      return { ...(await safeExec('osascript', ['-e', `set volume output volume ${level}`])), level };
    }
    if (platform === 'linux') {
      return { ...(await safeExec('pactl', ['set-sink-volume', '@DEFAULT_SINK@', `${level}%`])), level };
    }
    return { ok: true, note: 'Volume queued for PC agent', level };
  }

  if (act === 'volume_up' || act === 'volume_down') {
    const delta = act === 'volume_up' ? 15 : -15;
    if (platform === 'darwin') {
      const script = `set v to output volume of (get volume settings)\nset volume output volume (v + ${delta})`;
      return safeExec('osascript', ['-e', script]);
    }
    if (platform === 'linux') {
      return safeExec('pactl', ['set-sink-volume', '@DEFAULT_SINK@', delta > 0 ? '+15%' : '-15%']);
    }
    return { ok: true, note: 'Volume step queued for PC agent' };
  }

  if (act === 'mute') {
    if (platform === 'darwin') {
      return safeExec('osascript', ['-e', 'set volume output muted (not (output muted of (get volume settings)))']);
    }
    if (platform === 'linux') {
      return safeExec('pactl', ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']);
    }
    if (platform === 'win32') {
      return safeExec('powershell', ['-NoProfile', '-Command', '$w=New-Object -ComObject WScript.Shell;$w.SendKeys([char]173)']);
    }
    return { ok: false, error: 'Unsupported platform' };
  }

  if (act === 'play_pause' || act === 'next_track' || act === 'prev_track') {
    if (platform === 'darwin') {
      const cmdMap = {
        play_pause: 'playpause',
        next_track: 'next track',
        prev_track: 'previous track',
      };
      const script = `if application "Spotify" is running then\ntell application "Spotify" to ${cmdMap[act]}\nelse if application "Music" is running then\ntell application "Music" to ${cmdMap[act]}\nend if`;
      return safeExec('osascript', ['-e', script]);
    }
    if (platform === 'linux') {
      const map = { play_pause: 'play-pause', next_track: 'next', prev_track: 'previous' };
      return safeExec('playerctl', [map[act]]);
    }
    if (platform === 'win32') {
      const keyMap = { play_pause: 179, next_track: 176, prev_track: 177 };
      return safeExec('powershell', [
        '-NoProfile',
        '-Command',
        `$w=New-Object -ComObject WScript.Shell;$w.SendKeys([char]${keyMap[act]})`,
      ]);
    }
    return { ok: false, error: 'Unsupported platform' };
  }

  if (act === 'lock') {
    if (platform === 'darwin') return safeExec('pmset', ['displaysleepnow']);
    if (platform === 'win32') return safeExec('rundll32.exe', ['user32.dll,LockWorkStation']);
    return safeExec('loginctl', ['lock-session']);
  }

  if (act === 'sleep') {
    if (platform === 'darwin') return safeExec('pmset', ['sleepnow']);
    if (platform === 'win32') return safeExec('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
    return safeExec('systemctl', ['suspend']);
  }

  if (act === 'shutdown') {
    if (platform === 'darwin') {
      return safeExec('osascript', ['-e', 'tell app "System Events" to shut down']);
    }
    if (platform === 'win32') return safeExec('shutdown', ['/s', '/t', '5']);
    return safeExec('systemctl', ['poweroff']);
  }

  if (act === 'notify') {
    const cleanMsg = (val || 'J.A.R.V.I.S. notification').replace(/["\\]/g, '');
    if (platform === 'darwin') {
      return safeExec('osascript', ['-e', `display notification "${cleanMsg}" with title "J.A.R.V.I.S."`]);
    }
    if (platform === 'linux') return safeExec('notify-send', ['J.A.R.V.I.S.', cleanMsg]);
    return { ok: true, message: cleanMsg };
  }

  return { ok: false, error: `Unsupported host action: ${act}` };
}

const WEATHER_CODES = {
  0: 'clear skies',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'foggy',
  48: 'depositing rime fog',
  51: 'light drizzle',
  53: 'moderate drizzle',
  55: 'dense drizzle',
  61: 'light rain',
  63: 'moderate rain',
  65: 'heavy rain',
  71: 'light snow',
  73: 'moderate snow',
  75: 'heavy snow',
  80: 'rain showers',
  95: 'thunderstorms',
};

export async function fetchLiveWeather(location = '') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    let lat = 37.7749;
    let lon = -122.4194;
    let placeName = location.trim() || 'your area';

    if (location.trim()) {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location.trim())}&count=1&language=en&format=json`;
      const geoRes = await fetch(geoUrl, { signal: controller.signal });
      if (geoRes.ok) {
        const geo = await geoRes.json();
        const hit = geo.results?.[0];
        if (hit) {
          lat = hit.latitude;
          lon = hit.longitude;
          placeName = [hit.name, hit.admin1, hit.country_code].filter(Boolean).join(', ');
        }
      }
    }

    const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph`;
    const wxRes = await fetch(wxUrl, { signal: controller.signal });
    if (!wxRes.ok) throw new Error(`Weather HTTP ${wxRes.status}`);
    const wx = await wxRes.json();
    const cur = wx.current || {};
    const desc = WEATHER_CODES[cur.weather_code] || 'mixed conditions';
    return {
      ok: true,
      location: placeName,
      temperature_f: Math.round(cur.temperature_2m ?? 0),
      feels_like_f: Math.round(cur.apparent_temperature ?? 0),
      wind_mph: Math.round(cur.wind_speed_10m ?? 0),
      condition: desc,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}
