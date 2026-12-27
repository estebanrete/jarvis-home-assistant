import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Ensures a local self-signed TLS certificate exists so phones and tablets on
 * the same Wi-Fi can connect over HTTPS (required by iOS Safari & Chrome for
 * microphone access on non-localhost LAN IP addresses).
 */
export async function ensureLocalTlsCert(tlsDir, lanIps = []) {
  const certPath = path.join(tlsDir, 'cert.pem');
  const keyPath = path.join(tlsDir, 'key.pem');

  try {
    const [cert, key] = await Promise.all([fs.readFile(certPath), fs.readFile(keyPath)]);
    return { ok: true, cert, key, certPath, keyPath };
  } catch {
    // Generate new certificate below
  }

  await fs.mkdir(tlsDir, { recursive: true });
  const sanEntries = ['DNS:localhost', 'IP:127.0.0.1', ...lanIps.map((ip) => `IP:${ip}`)];
  const san = sanEntries.join(',');

  try {
    await execFileAsync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '825',
        '-nodes',
        '-subj',
        '/CN=JARVIS Local Command Center',
        '-addext',
        `subjectAltName=${san}`,
      ],
      { timeout: 10000 },
    );
    const [cert, key] = await Promise.all([fs.readFile(certPath), fs.readFile(keyPath)]);
    return { ok: true, cert, key, certPath, keyPath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
