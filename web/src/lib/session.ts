// The device's session: server credentials and the circle keys. It lives in
// this browser (or the app's WebView) only, never on the server.
import { b64u, exportDeviceKey, importDeviceKey, Keyring, unb64u, type DeviceKey } from '../crypto';

export interface Session {
  server: string; // '' means same origin
  circleId: string;
  memberId: string;
  deviceId: string;
  token: string;
  role: 'admin' | 'member' | 'viewer';
  keys: Record<string, string>; // epoch -> b64u key
  epoch: number;
  device: JsonWebKey;
}

const KEY = 'eh.session';

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(s: Session) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export function clearSession() {
  localStorage.removeItem(KEY);
}

export function keyringOf(s: Session): Keyring {
  const kr = new Keyring(s.circleId);
  for (const [e, k] of Object.entries(s.keys)) kr.add(Number(e), unb64u(k));
  kr.epoch = s.epoch;
  return kr;
}

export function withKey(s: Session, epoch: number, key: Uint8Array): Session {
  return { ...s, keys: { ...s.keys, [epoch]: b64u(key) }, epoch: Math.max(epoch, s.epoch) };
}

export async function deviceOf(s: Session): Promise<DeviceKey> {
  return importDeviceKey(s.device);
}

export async function newSession(base: Omit<Session, 'device'>, device: DeviceKey): Promise<Session> {
  return { ...base, device: await exportDeviceKey(device) };
}

// Local preferences (not secret, not shared).
export interface Prefs {
  simple: boolean;
  map: 'auto' | 'light' | 'dark';
  shareFromBrowser: boolean;
  /** Skip the small comings and goings; help requests and answers still come through. */
  calm: boolean;
  /** "HH:MM" for a short evening summary, or "" for none. */
  summaryAt: string;
}

const defaults: Prefs = { simple: false, map: 'auto', shareFromBrowser: false, calm: false, summaryAt: '' };

export function loadPrefs(): Prefs {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('eh.prefs') ?? '{}') };
  } catch {
    return { ...defaults };
  }
}

export function savePrefs(p: Prefs) {
  localStorage.setItem('eh.prefs', JSON.stringify(p));
}
